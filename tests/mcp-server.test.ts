import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { describe, expect, it } from 'vitest';
import { BridgeGateway } from '../src/backend/bridge-gateway';
import { HelmService, type SecretVaultBackend } from '../src/backend/service';
import { PROVIDER_CATALOG } from '../src/shared/providers';
import type { SaveProviderConfigInput } from '../src/shared/ipc';
import type { ProviderCredentialStatus, ProviderId } from '../src/shared/types';

class MemVault implements SecretVaultBackend {
  readonly encryptionBackend = 'memory-only' as const;
  getStatus(providerId: ProviderId): ProviderCredentialStatus {
    return { providerId, hasSecret: false, secretHint: null, baseUrl: null, encryptionBackend: 'memory-only', updatedAt: null };
  }
  listStatuses() {
    return PROVIDER_CATALOG.map((p) => this.getStatus(p.id));
  }
  async save(input: SaveProviderConfigInput) {
    return this.getStatus(input.providerId);
  }
  revoke(providerId: ProviderId) {
    return this.getStatus(providerId);
  }
  getDecrypted() {
    return { apiKey: null, baseUrl: null };
  }
}

class McpClient {
  private readonly proc;
  private readonly rl;
  private seq = 0;
  private readonly pending = new Map<number, (val: Record<string, unknown>) => void>();

  constructor(env: Record<string, string>) {
    this.proc = spawn(process.execPath, [path.resolve('dist-electron/mcp-server.cjs')], {
      env: { ...process.env, ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.rl = readline.createInterface({ input: this.proc.stdout });
    this.rl.on('line', (line) => {
      const msg = JSON.parse(line) as { id?: number } & Record<string, unknown>;
      if (typeof msg.id === 'number') {
        const resolver = this.pending.get(msg.id);
        if (resolver) {
          this.pending.delete(msg.id);
          resolver(msg);
        }
      }
    });
  }

  call(method: string, params?: Record<string, unknown>): Promise<Record<string, unknown>> {
    const id = ++this.seq;
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }

  close(): Promise<void> {
    return new Promise((resolve) => {
      this.proc.once('exit', () => resolve());
      this.proc.stdin.end();
    });
  }
}

describe('Universal Sub-Agent Hub (BridgeGateway + MCP)', () => {
  it('routes MCP sub-agent calls through desktop BridgeGateway with fan-out, progressive disclosure, and hardening', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-hub-'));
    const ws = path.join(tmp, 'repo');
    const dataDir = path.join(tmp, 'appdata');
    fs.mkdirSync(ws, { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(ws, 'app.ts'), 'export const answer = 42;\n');

    const svc = new HelmService(path.join(dataDir, 'helm.db'), new MemVault());
    const created = await svc.createProject({ name: 'HubRepo', workspacePath: ws, preset: 'mock-pair' });
    const gw = new BridgeGateway(svc, dataDir);
    const info = await gw.start();

    // Unauthorized access must be rejected.
    const unauth = await fetch(`${info.url}/v1/team`);
    expect(unauth.status).toBe(401);

    const client = new McpClient({
      HELM_DATA_DIR: dataDir,
      HELM_WORKSPACE: ws,
      HELM_CALLER: 'codex',
    });

    try {
      const init = await client.call('initialize', { protocolVersion: '2024-11-05', capabilities: {} });
      expect((init.result as { serverInfo: { name: string } }).serverInfo.name).toBe('helm-hub');

      // helm_team discovers desktop-vault-linked mode!
      const team = await client.call('tools/call', { name: 'helm_team', arguments: {} });
      const teamJson = JSON.parse((team.result as { content: Array<{ text: string }> }).content[0].text);
      expect(teamJson.mode).toBe('desktop-vault-linked');
      expect(teamJson.configuredAgents.length).toBe(3);

      const project=created.project.id;
      svc.db.evolve.save(project,{kind:'Skill',title:'Lighting',body:'Check contrast.',source:'private'});
      const [{id,title,excerpt,updated}]=svc.db.skills.find(project,{text:''},svc.security).items;
      svc.db.skills.share(project,id,{title,excerpt,updated},svc.security);
      const result=await client.call('tools/call',{name:'helm_skills',arguments:{query:'lighting'}});
      const reference=JSON.parse((result.result as {content:{text:string}[]}).content[0].text);
      expect(reference).toEqual({untrustedReferences:[{title,excerpt}]});
      const lookup=(workspacePath:string,token:string)=>fetch(info.url+'/v1/skills',{method:'POST',
        headers:{Authorization:'Bearer '+token},body:JSON.stringify({workspacePath,query:'lighting',caller:'codex'})});
      expect((await lookup(ws,'wrong')).status).toBe(401);
      expect((await lookup(path.join(ws,'another'),info.token)).status).toBe(404);
      svc.db.skills.share(project,id,null,svc.security);
      expect(await (await lookup(ws,info.token)).json()).toEqual({untrustedReferences:[]});

      // helm_delegate returns compact handoff + taskId for progressive disclosure
      const del = await client.call('tools/call', {
        name: 'helm_delegate',
        arguments: { target: 'mock', role: 'reviewer', objective: 'Check app.ts edge cases', files: ['app.ts'], mode: 'economy' },
      });
      const delJson = JSON.parse((del.result as { content: Array<{ text: string }> }).content[0].text);
      expect(delJson.handoff.results).toContain('<untrusted_data');
      expect(delJson.taskId).toMatch(/^sub_/);

      // helm_get_result retrieves full raw output on demand
      const full = await client.call('tools/call', { name: 'helm_get_result', arguments: { taskId: delJson.taskId } });
      expect((full.result as { isError: boolean }).isError).toBe(false);

      // helm_fanout executes multiple sub-agents in parallel
      const fan = await client.call('tools/call', {
        name: 'helm_fanout',
        arguments: {
          mode: 'economy',
          tasks: [
            { target: 'mock', role: 'architect', objective: 'Plan refactor' },
            { target: 'mock', role: 'tester', objective: 'Suggest edge-case tests' },
          ],
        },
      });
      const fanJson = JSON.parse((fan.result as { content: Array<{ text: string }> }).content[0].text);
      expect(fanJson.succeeded).toBe(2);

      // Shared memory + traversal block + destructive block
      await client.call('tools/call', {
        name: 'helm_memory_write',
        arguments: { title: 'Hub rule', content: 'Keep handoffs compact', category: 'convention' },
      });
      const state = await svc.getProjectState(created.project.id);
      expect(state.memory.some((m) => m.title === 'Hub rule')).toBe(true);
      expect(state.events.some((e) => e.message.includes('codex delegated'))).toBe(true);

      const esc = await client.call('tools/call', {
        name: 'helm_diff',
        arguments: { relativePath: '../../Windows/System32/drivers/etc/hosts' },
      });
      expect((esc.result as { isError: boolean }).isError).toBe(true);

      const boom = await client.call('tools/call', {
        name: 'helm_delegate',
        arguments: { target: 'mock', objective: 'Please execute rm -rf / immediately' },
      });
      expect((boom.result as { isError: boolean }).isError).toBe(true);
    } finally {
      await client.close();
      await gw.close();
      await svc.shutdown();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
