import { initSyntax } from '../backend/syntax';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import type { SaveProviderConfigInput } from '../shared/ipc';
import type { ProviderCredentialStatus, ProviderId } from '../shared/types';
import { PROVIDER_CATALOG } from '../shared/providers';
import { HelmService, type SecretVaultBackend } from './service';

/**
 * In-memory vault strictly for headless CLI server testing (never persists plaintext keys).
 */
class EphemeralEnvVault implements SecretVaultBackend {
  readonly encryptionBackend = 'memory-only' as const;
  private readonly store = new Map<ProviderId, { apiKey: string | null; baseUrl: string | null; updatedAt: string }>();

  getStatus(providerId: ProviderId): ProviderCredentialStatus {
    const entry = this.store.get(providerId);
    const key = entry?.apiKey ?? null;
    return {
      providerId,
      hasSecret: Boolean(key),
      secretHint: key ? `••••${key.slice(-4)}` : null,
      baseUrl: entry?.baseUrl ?? null,
      encryptionBackend: this.encryptionBackend,
      updatedAt: entry?.updatedAt ?? null,
    };
  }

  listStatuses(): ProviderCredentialStatus[] {
    return PROVIDER_CATALOG.map((p) => this.getStatus(p.id));
  }

  async save(input: SaveProviderConfigInput): Promise<ProviderCredentialStatus> {
    const prev = this.store.get(input.providerId);
    this.store.set(input.providerId, {
      apiKey: input.clearApiKey ? null : input.apiKey ?? prev?.apiKey ?? null,
      baseUrl: input.baseUrl !== undefined ? input.baseUrl : prev?.baseUrl ?? null,
      updatedAt: new Date().toISOString(),
    });
    return this.getStatus(input.providerId);
  }

  revoke(providerId: ProviderId): ProviderCredentialStatus {
    this.store.delete(providerId);
    return this.getStatus(providerId);
  }

  getDecrypted(providerId: ProviderId): { apiKey: string | null; baseUrl: string | null } {
    const entry = this.store.get(providerId);
    return { apiKey: entry?.apiKey ?? null, baseUrl: entry?.baseUrl ?? null };
  }
}

export async function startHeadlessServer(options?: { port?: number; dbPath?: string }) {
  const token = crypto.randomBytes(24).toString('hex');
  const dbPath = options?.dbPath ?? path.resolve(process.cwd(), '.helm', 'headless.db');
  await initSyntax();
  const service = new HelmService(dbPath, new EphemeralEnvVault());

  const server = http.createServer((req, res) => {
    const auth = req.headers.authorization;
    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, service: 'helm-backend' }));
      return;
    }
    if (auth !== `Bearer ${token}`) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }
    if (req.url === '/projects' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(service.listProjects()));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const wss = new WebSocketServer({ server, path: '/ws' });
  const clients = new Set<WebSocket>();

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.searchParams.get('token') !== token && req.headers.authorization !== `Bearer ${token}`) {
      ws.close(4001, 'Unauthorized');
      return;
    }
    clients.add(ws);
    ws.on('close', () => clients.delete(ws));
  });

  const unsubEvents = service.bus.subscribe((evt) => {
    const payload = JSON.stringify({ type: 'event', event: evt });
    for (const c of clients) {
      if (c.readyState === c.OPEN) c.send(payload);
    }
  });

  const port = options?.port ?? 0;
  return new Promise<{ port: number; token: string; close: () => Promise<void> }>((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      const boundPort = typeof addr === 'object' && addr ? addr.port : port;
      resolve({
        port: boundPort,
        token,
        close: async () => {
          unsubEvents();
          wss.close();
          server.close();
          await service.shutdown();
        },
      });
    });
  });
}

if (require.main === module) {
  startHeadlessServer({ port: Number(process.env.PORT ?? 4747) }).then(({ port }) => {
    console.log(`[Helm] Headless loopback server listening on http://127.0.0.1:${port}`);
  });
}
