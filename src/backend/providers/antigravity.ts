import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import type { ProviderConnectionResult } from '../../shared/types';
import type { ProviderAdapter, ProviderCredentials, ProviderRunRequest, ProviderRunResult } from './types';

export const AGY_DEFAULT_MODELS = [
  'gemini-helium-medium',
  'gemini-helium-low',
  'gemini-helium-high',
  'gemini-helium-xhigh',
  'gemini-4-hydrogen-medium',
  'gemini-4-hydrogen-low',
  'gemini-4-hydrogen-high',
  'gemini-4-hydrogen-xhigh',
];

export function resolveAgyBinary(): string | null {
  const candidates: string[] = [];
  if (process.env.HELM_AGY_BIN) candidates.push(process.env.HELM_AGY_BIN);
  try {
    const found = execFileSync(process.platform === 'win32' ? 'where.exe' : 'which', ['agy'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
      windowsHide: true,
    })
      .split(/\r?\n/)[0]
      ?.trim();
    if (found) candidates.push(found);
  } catch {
    // Not on PATH yet.
  }
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  candidates.push(path.join(localAppData, 'agy', 'bin', process.platform === 'win32' ? 'agy.exe' : 'agy'));
  candidates.push(path.join(os.homedir(), '.local', 'bin', 'agy'));
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return null;
}

let agyProbeCache: {
  at: number;
  value: { installed: boolean; binPath: string | null; version: string | null; authenticated: boolean; quotaSummary: string | null };
} | null = null;

export function probeAgyCli(forceRefresh = false): { installed: boolean; binPath: string | null; version: string | null; authenticated: boolean; quotaSummary: string | null } {
  if (!forceRefresh && agyProbeCache && Date.now() - agyProbeCache.at < 60_000) {
    return agyProbeCache.value;
  }
  const binPath = resolveAgyBinary();
  if (!binPath) {
    const res = { installed: false, binPath: null, version: null, authenticated: false, quotaSummary: null };
    agyProbeCache = { at: Date.now(), value: res };
    return res;
  }
  let version: string | null = null;
  try {
    version = execFileSync(binPath, ['--version'], {
      encoding: 'utf8',
      timeout: 4000,
      windowsHide: true,
    }).trim();
  } catch {
    const res = { installed: true, binPath, version: null, authenticated: false, quotaSummary: null };
    agyProbeCache = { at: Date.now(), value: res };
    return res;
  }
  try {
    const usageOut = execFileSync(binPath, ['usage'], {
      encoding: 'utf8',
      timeout: 8000,
      windowsHide: true,
    }).trim();
    const ok = usageOut.length > 0 && !/not logged in|login required|unauthenticated/i.test(usageOut);
    const res = {
      installed: true,
      binPath,
      version,
      authenticated: ok,
      quotaSummary: ok ? usageOut.split(/\r?\n/).slice(0, 3).join(' · ') : null,
    };
    agyProbeCache = { at: Date.now(), value: res };
    return res;
  } catch {
    const res = { installed: true, binPath, version, authenticated: false, quotaSummary: null };
    agyProbeCache = { at: Date.now(), value: res };
    return res;
  }
}

function mapModelForAgy(model: string | undefined, reasoningLevel: string): string {
  const clean = (model ?? '').trim();
  if (clean && AGY_DEFAULT_MODELS.includes(clean)) return clean;
  if (clean.startsWith('gemini-helium-') || clean.startsWith('gemini-4-hydrogen-')) return clean;
  if (reasoningLevel === 'low' || reasoningLevel === 'none') return 'gemini-helium-low';
  if (reasoningLevel === 'high') return 'gemini-helium-high';
  return 'gemini-helium-medium';
}

function parseAgyJsonOutput(stdout: string): {
  conversationId: string | null;
  status: string;
  response: string;
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens: number | null;
  reasoningTokens: number | null;
  usageAvailable: boolean;
} {
  const lines = stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i];
    if (!line.startsWith('{')) continue;
    try {
      const obj = JSON.parse(line) as {
        conversation_id?: unknown;
        status?: unknown;
        response?: unknown;
        usage?: {
          input_tokens?: unknown;
          output_tokens?: unknown;
          thinking_tokens?: unknown;
          cache_read_tokens?: unknown;
        };
      };
      if (typeof obj.response === 'string' || typeof obj.status === 'string') {
        const u = obj.usage;
        const inTok = typeof u?.input_tokens === 'number' ? u.input_tokens : null;
        const outTok = typeof u?.output_tokens === 'number' ? u.output_tokens : null;
        const cacheTok = typeof u?.cache_read_tokens === 'number' ? u.cache_read_tokens : null;
        const thinkTok = typeof u?.thinking_tokens === 'number' ? u.thinking_tokens : null;
        return {
          conversationId: typeof obj.conversation_id === 'string' && obj.conversation_id ? obj.conversation_id : null,
          status: typeof obj.status === 'string' ? obj.status : 'UNKNOWN',
          response: typeof obj.response === 'string' ? obj.response.trimEnd() : '',
          inputTokens: inTok,
          outputTokens: outTok,
          cachedInputTokens: cacheTok,
          reasoningTokens: thinkTok,
          usageAvailable: inTok !== null && outTok !== null,
        };
      }
    } catch {
      // Keep scanning backwards.
    }
  }
  return {
    conversationId: null,
    status: 'RAW',
    response: stdout.trim(),
    inputTokens: null,
    outputTokens: null,
    cachedInputTokens: null,
    reasoningTokens: null,
    usageAvailable: false,
  };
}

function resolveSidecarScript(): string {
  const candidates = [
    path.resolve(process.cwd(), 'python-sidecar', 'antigravity_bridge.py'),
    path.resolve(__dirname, '..', 'python-sidecar', 'antigravity_bridge.py'),
    path.resolve(process.resourcesPath ?? '', 'python-sidecar', 'antigravity_bridge.py'),
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return candidates[0];
}

function getPythonCommand(): string {
  return process.env.HELM_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
}

interface PendingMessage {
  resolve: (value: Record<string, unknown>) => void;
  reject: (err: Error) => void;
}

/**
 * Adapter for the official `google-antigravity` Python SDK via a stdio NDJSON sidecar.
 * Never invents endpoints or claims connectivity unless `python` imports `google.antigravity` cleanly.
 */
export class AntigravitySidecarAdapter implements ProviderAdapter {
  readonly id = 'antigravity' as const;
  private proc: ChildProcessWithoutNullStreams | null = null;
  private pending = new Map<string, PendingMessage>();
  private streamListeners = new Map<string, (msg: Record<string, unknown>) => void>();
  private seq = 0;

  private ensureSidecar(): ChildProcessWithoutNullStreams {
    if (this.proc && !this.proc.killed) return this.proc;
    const script = resolveSidecarScript();
    if (!fs.existsSync(script)) {
      throw new Error(`Python sidecar script not found at ${script}`);
    }
    const child = spawn(getPythonCommand(), [script], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: { ...process.env, PYTHONUNBUFFERED: '1' },
    });

    const rl = readline.createInterface({ input: child.stdout });
    rl.on('line', (line) => {
      try {
        const msg = JSON.parse(line) as Record<string, unknown>;
        const id = String(msg.id ?? '');
        const streamHandler = this.streamListeners.get(id);
        if (streamHandler) {
          streamHandler(msg);
          return;
        }
        const pending = this.pending.get(id);
        if (pending) {
          this.pending.delete(id);
          pending.resolve(msg);
        }
      } catch {
        // Ignore non-JSON stderr/banner lines.
      }
    });

    child.on('exit', () => {
      this.proc = null;
      for (const p of this.pending.values()) {
        p.reject(new Error('Antigravity Python sidecar exited unexpectedly.'));
      }
      this.pending.clear();
      this.streamListeners.clear();
    });

    this.proc = child;
    return child;
  }

  private sendRpc(payload: Record<string, unknown>, timeoutMs = 8000): Promise<Record<string, unknown>> {
    const id = String(++this.seq);
    const child = this.ensureSidecar();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Antigravity sidecar request timed out.'));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (val) => {
          clearTimeout(timer);
          resolve(val);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      child.stdin.write(JSON.stringify({ ...payload, id }) + '\n');
    });
  }

  async discoverModels(credentials: ProviderCredentials): Promise<string[]> {
    if (!credentials.apiKey) {
      const agy = resolveAgyBinary();
      if (agy) {
        try {
          const out = execFileSync(agy, ['models'], { encoding: 'utf8', timeout: 8000, windowsHide: true });
          const models = out
            .split(/\r?\n/)
            .map((l) => l.split('\t')[0]?.trim())
            .filter((m) => m && !m.includes(' '));
          if (models.length > 0) return models;
        } catch {
          // Fall back to known defaults.
        }
      }
      return AGY_DEFAULT_MODELS;
    }
    return ['gemini-2.5-pro', 'gemini-2.5-flash'];
  }

  async testConnection(credentials: ProviderCredentials): Promise<ProviderConnectionResult> {
    const started = Date.now();
    // Prefer official Antigravity CLI (`agy`) when installed & authenticated and no explicit API key override is set.
    if (!credentials.apiKey) {
      const agy = probeAgyCli(true);
      if (agy.installed && agy.authenticated) {
        const models = await this.discoverModels(credentials);
        return {
          providerId: 'antigravity',
          connected: true,
          status: 'connected',
          authMethod: `Antigravity CLI (agy ${agy.version ?? 'installed'} · subscription login, no API key)`,
          message: `Official agy CLI authenticated and ready for zero-click headless execution.${agy.quotaSummary ? ` Quota: ${agy.quotaSummary}` : ''}`,
          discoveredModels: models,
          supportsUsage: true,
          supportsCost: false,
          supportsResume: true,
          supportsCaching: true,
          latencyMs: Date.now() - started,
        };
      }
      if (agy.installed && !agy.authenticated) {
        return {
          providerId: 'antigravity',
          connected: false,
          status: 'unconfigured',
          authMethod: `Antigravity CLI (agy ${agy.version ?? 'installed'}) not logged in`,
          message: 'Run `agy login` in a terminal to sign in with your Antigravity subscription (no API key needed), or set GEMINI_API_KEY for the Python SDK.',
          discoveredModels: AGY_DEFAULT_MODELS,
          supportsUsage: true,
          supportsCost: false,
          supportsResume: true,
          supportsCaching: true,
          latencyMs: Date.now() - started,
        };
      }
    }
    try {
      const res = await this.sendRpc({ cmd: 'probe' }, 10000);
      const available = Boolean(res.available);
      const hasKey = Boolean(credentials.apiKey || res.hasEnvKey);
      if (!available) {
        return {
          providerId: 'antigravity',
          connected: false,
          status: 'unavailable',
          authMethod: `Python sidecar (Python ${String(res.pythonVersion ?? 'unknown')})`,
          message: String(res.message ?? 'google-antigravity Python SDK is not installed.'),
          discoveredModels: [],
          supportsUsage: false,
          supportsCost: false,
          supportsResume: false,
          supportsCaching: false,
          latencyMs: Date.now() - started,
        };
      }
      return {
        providerId: 'antigravity',
        connected: hasKey,
        status: hasKey ? 'connected' : 'unconfigured',
        authMethod: `google-antigravity ${String(res.sdkVersion ?? '')} (GEMINI_API_KEY / Vertex AI)`,
        message: hasKey
          ? `Python sidecar ready with google-antigravity ${String(res.sdkVersion ?? '')}. Supports workspace policies, conversation resume, and SDK usage metadata.`
          : `google-antigravity ${String(res.sdkVersion ?? '')} is installed, but requires GEMINI_API_KEY or Vertex AI (ADC). It does NOT support reusing the Antigravity IDE consumer subscription.`,
        discoveredModels: ['gemini-2.5-pro', 'gemini-2.5-flash'],
        supportsUsage: true,
        supportsCost: false,
        supportsResume: true,
        supportsCaching: true,
        latencyMs: Date.now() - started,
      };
    } catch (err) {
      return {
        providerId: 'antigravity',
        connected: false,
        status: 'unavailable',
        authMethod: 'Python sidecar',
        message: `Could not launch Python sidecar (${getPythonCommand()}): ${err instanceof Error ? err.message : String(err)}`,
        discoveredModels: [],
        supportsUsage: false,
        supportsCost: false,
        supportsResume: false,
        supportsCaching: false,
        latencyMs: Date.now() - started,
      };
    }
  }

  async run(request: ProviderRunRequest): Promise<ProviderRunResult> {
    const agyBin = !request.credentials.apiKey ? resolveAgyBinary() : null;
    if (agyBin) {
      return this.runViaAgyCli(agyBin, request);
    }
    const id = `run_${++this.seq}`;
    const child = this.ensureSidecar();

    return new Promise<ProviderRunResult>((resolve, reject) => {
      let fullText = '';

      const onAbort = () => {
        try {
          child.stdin.write(JSON.stringify({ id: `cancel_${++this.seq}`, cmd: 'cancel', targetId: id }) + '\n');
        } catch {
          // Ignore write errors during shutdown.
        }
      };
      request.signal.addEventListener('abort', onAbort, { once: true });

      const cleanup = () => {
        request.signal.removeEventListener('abort', onAbort);
        this.streamListeners.delete(id);
      };

      this.streamListeners.set(id, (msg) => {
        if (msg.type === 'delta') {
          const text = String(msg.text ?? '');
          fullText += text;
          request.onDelta(text);
        } else if (msg.type === 'done') {
          cleanup();
          resolve({
            text: String(msg.text ?? fullText),
            sessionId: typeof msg.sessionId === 'string' && msg.sessionId ? msg.sessionId : request.sessionId ?? null,
            inputTokens: typeof msg.inputTokens === 'number' ? msg.inputTokens : null,
            outputTokens: typeof msg.outputTokens === 'number' ? msg.outputTokens : null,
            cachedInputTokens: typeof msg.cachedInputTokens === 'number' ? msg.cachedInputTokens : null,
            cacheWriteTokens: null,
            reasoningTokens: typeof msg.reasoningTokens === 'number' ? msg.reasoningTokens : null,
            reportedCostUsd: null,
            usageAvailable: Boolean(msg.usageAvailable),
            simulated: false,
          });
        } else if (msg.type === 'cancelled') {
          cleanup();
          reject(new DOMException('Cancelled', 'AbortError'));
        } else if (msg.type === 'error') {
          cleanup();
          reject(new Error(String(msg.message ?? 'Antigravity sidecar error')));
        }
      });

      child.stdin.write(
        JSON.stringify({
          id,
          cmd: 'run',
          prompt: request.userPrompt,
          instructions: request.systemPrompt,
          model: request.agent.model || undefined,
          workspacePath: request.workspacePath || undefined,
          allowWrite: Boolean(request.agent.permissions.writeWorkspace),
          allowCommands: Boolean(request.agent.permissions.runCommands || request.agent.permissions.runTests),
          conversationId: request.sessionId || undefined,
          saveDir: request.workspacePath ? path.join(request.workspacePath, '.helm', 'antigravity-sessions') : undefined,
          apiKey: request.credentials.apiKey || undefined,
        }) + '\n'
      );
    });
  }

  private runViaAgyCli(agyBin: string, request: ProviderRunRequest): Promise<ProviderRunResult> {
    const model = mapModelForAgy(request.agent.model, request.agent.reasoningLevel);
    const allowWrite = Boolean(request.agent.permissions.writeWorkspace);
    const fullPrompt = [request.systemPrompt, request.userPrompt].filter(Boolean).join('\n\n');
    const args: string[] = [
      '-p',
      fullPrompt,
      '--model',
      model,
      '--output-format',
      'json',
      '--sandbox',
      '--mode',
      allowWrite ? 'accept-edits' : 'plan',
      '--print-timeout',
      '120s',
    ];
    if (request.workspacePath) {
      args.push('--add-dir', request.workspacePath);
    }
    if (request.sessionId) {
      args.push('--conversation', request.sessionId);
    }

    request.onToolCall('agy_cli', `${model} (${allowWrite ? 'accept-edits' : 'plan'} · sandbox)`);

    return new Promise<ProviderRunResult>((resolve, reject) => {
      const child = spawn(agyBin, args, {
        cwd: request.workspacePath || process.cwd(),
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        env: { ...process.env },
      });

      let stdout = '';
      let stderr = '';
      let aborted = false;

      child.stdout.on('data', (d) => {
        stdout += d.toString('utf8');
      });
      child.stderr.on('data', (d) => {
        stderr += d.toString('utf8');
      });

      const onAbort = () => {
        aborted = true;
        try {
          child.kill('SIGTERM');
        } catch {
          // Ignore.
        }
      };
      request.signal.addEventListener('abort', onAbort, { once: true });

      child.on('error', (err) => {
        request.signal.removeEventListener('abort', onAbort);
        reject(new Error(`Failed to launch agy CLI (${agyBin}): ${err.message}`));
      });

      child.on('close', (code) => {
        request.signal.removeEventListener('abort', onAbort);
        if (aborted) {
          reject(new DOMException('Cancelled', 'AbortError'));
          return;
        }
        const parsed = parseAgyJsonOutput(stdout);
        if (code !== 0 && !parsed.response) {
          const detail = (stderr || stdout).trim().slice(0, 400);
          reject(new Error(`agy CLI exited with code ${code}: ${detail}`));
          return;
        }
        if (parsed.status !== 'SUCCESS' && parsed.status !== 'RAW' && !parsed.response) {
          reject(new Error(`agy CLI failed (${parsed.status}): ${(stderr || stdout).trim().slice(0, 400)}`));
          return;
        }
        if (parsed.response) {
          request.onDelta(parsed.response);
        }
        resolve({
          text: parsed.response,
          sessionId: parsed.conversationId ?? request.sessionId ?? null,
          inputTokens: parsed.inputTokens,
          outputTokens: parsed.outputTokens,
          cachedInputTokens: parsed.cachedInputTokens,
          cacheWriteTokens: null,
          reasoningTokens: parsed.reasoningTokens,
          reportedCostUsd: null, // Subscription quota — monetary API cost unavailable.
          usageAvailable: parsed.usageAvailable,
          simulated: false,
          rawMetadata: { backend: 'agy-cli', model, status: parsed.status },
        });
      });
    });
  }

  async shutdown(): Promise<void> {
    if (!this.proc) return;
    try {
      this.proc.stdin.write(JSON.stringify({ id: 'shutdown', cmd: 'shutdown' }) + '\n');
    } catch {
      // Ignore.
    }
    this.proc.kill();
    this.proc = null;
  }
}
