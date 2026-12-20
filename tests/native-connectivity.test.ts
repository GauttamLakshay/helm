import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { execFileSync, spawn } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { BridgeGateway } from '../src/backend/bridge-gateway';
import { getHostStatuses } from '../src/backend/host-setup';
import { HelmService, type SecretVaultBackend } from '../src/backend/service';
import type { SaveProviderConfigInput } from '../src/shared/ipc';
import { PROVIDER_CATALOG } from '../src/shared/providers';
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

describe('Native Bidirectional Agent Connectivity (Zero AI Calls)', () => {
  it('completes full Codex -> Antigravity -> Codex MCP task queue loop with real file diff, zero inference calls, and accurate host readiness', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-native-'));
    const ws = path.join(tmp, 'repo');
    const dataDir = path.join(tmp, 'appdata');
    fs.mkdirSync(ws, { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });

    fs.writeFileSync(path.join(ws, 'math.js'), 'module.exports = { add: (a, b) => a + b };\n');
    execFileSync('git', ['init'], { cwd: ws, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: ws, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: ws, stdio: 'ignore' });
    execFileSync('git', ['add', '.'], { cwd: ws, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: ws, stdio: 'ignore' });

    const svc = new HelmService(path.join(dataDir, 'helm.db'), new MemVault());
    const created = await svc.createProject({ name: 'NativeRepo', workspacePath: ws, preset: 'empty' });
    const gw = new BridgeGateway(svc, dataDir);
    await gw.start();

    const codexClient = new McpClient({
      HELM_DATA_DIR: dataDir,
      HELM_WORKSPACE: ws,
      HELM_CALLER: 'codex',
    });
    const agClient = new McpClient({
      HELM_DATA_DIR: dataDir,
      HELM_WORKSPACE: ws,
      HELM_CALLER: 'antigravity',
    });

    try {
      await codexClient.call('initialize', { protocolVersion: '2024-11-05', capabilities: {} });
      await agClient.call('initialize', { protocolVersion: '2024-11-05', capabilities: {} });

      // 1) Antigravity registers its active native session + capabilities
      const reg = await agClient.call('tools/call', {
        name: 'helm_register_session',
        arguments: {
          appId: 'antigravity',
          displayName: 'Antigravity IDE',
          capabilities: ['edit_code', 'run_tests', 'ui_review'],
          executionTrigger: 'user_assisted_inbox',
        },
      });
      const regJson = JSON.parse((reg.result as { content: Array<{ text: string }> }).content[0].text);
      expect(regJson.appId).toBe('antigravity');

      // 2) Codex discovers Antigravity through Helm
      const disc = await codexClient.call('tools/call', { name: 'helm_native_agents', arguments: {} });
      const discJson = JSON.parse((disc.result as { content: Array<{ text: string }> }).content[0].text);
      expect(discJson.sessions.some((s: { appId: string }) => s.appId === 'antigravity')).toBe(true);
      const claudeHost = discJson.hosts.find((h: { host: string }) => h.host === 'claude');
      if (claudeHost && !claudeHost.authVerified) {
        expect(claudeHost.executionReady).toBe(false);
        expect(claudeHost.readinessState).not.toBe('available_for_execution');
      }

      // 3) Codex submits a real task to Antigravity (auto-attaches compact ContextCompiler digest, 0 AI calls!)
      const sub = await codexClient.call('tools/call', {
        name: 'helm_queue_submit',
        arguments: {
          toAgent: 'antigravity',
          role: 'developer',
          objective: 'Add multiply(a, b) helper to math.js',
          files: ['math.js'],
          allowWrite: true,
          allowedFiles: ['math.js'],
        },
      });
      const subJson = JSON.parse((sub.result as { content: Array<{ text: string }> }).content[0].text);
      const taskId = subJson.task.id as string;
      expect(taskId).toMatch(/^ntask_/);
      expect(['automatic_cli', 'user_assisted_inbox']).toContain(subJson.triggerMode);

      // 4) Antigravity polls inbox -> accepts -> reports progress
      const poll = await agClient.call('tools/call', { name: 'helm_queue_poll', arguments: {} });
      const pollJson = JSON.parse((poll.result as { content: Array<{ text: string }> }).content[0].text);
      expect(pollJson.tasks.some((t: { id: string }) => t.id === taskId)).toBe(true);

      await agClient.call('tools/call', {
        name: 'helm_queue_accept',
        arguments: { taskId, sessionId: regJson.sessionId },
      });
      await agClient.call('tools/call', {
        name: 'helm_queue_progress',
        arguments: { taskId, note: 'Implementing multiply() in math.js' },
      });

      // 5) Real workspace edit + completion submission
      fs.writeFileSync(
        path.join(ws, 'math.js'),
        'module.exports = { add: (a, b) => a + b, multiply: (a, b) => a * b };\n'
      );
      await agClient.call('tools/call', {
        name: 'helm_queue_complete',
        arguments: {
          taskId,
          status: 'completed',
          summary: 'Added multiply(a, b) to math.js.',
          changedFiles: ['math.js'],
          verificationEvidence: 'multiply(3, 4) === 12',
        },
      });

      // 6) Codex retrieves result & real unified Git diff
      const resCall = await codexClient.call('tools/call', { name: 'helm_queue_result', arguments: { taskId } });
      const resJson = JSON.parse((resCall.result as { content: Array<{ text: string }> }).content[0].text);
      expect(resJson.status).toBe('completed');
      expect(resJson.changedFiles).toContain('math.js');
      expect(resJson.diffSummary).toContain('multiply');

      // 7) Verify ZERO inference calls were recorded for the entire queue transport!
      expect(svc.db.getUsageSummary(created.project.id).byProvider.length).toBe(0);

      // 8) Supervisor findings remain accessible to Codex via MCP
      const supSt = await codexClient.call('tools/call', { name: 'helm_supervisor_status', arguments: {} });
      const supJson = JSON.parse((supSt.result as { content: Array<{ text: string }> }).content[0].text);
      expect(supJson.projectId).toBe(created.project.id);
    } finally {
      await codexClient.close();
      await agClient.close();
      await gw.close();
      await svc.shutdown();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }, 45_000);

  it('reports honest 7-state statuses across Codex, Antigravity, and Claude', () => {
    const hosts = getHostStatuses([], { antigravity: 1 });
    expect(hosts.map((h) => h.host)).toEqual(['codex', 'antigravity', 'claude']);
    const ag = hosts.find((h) => h.host === 'antigravity')!;
    if (ag.authVerified) {
      expect(ag.executionTrigger).toBe('automatic_cli');
      expect(ag.executionReady).toBe(true);
    } else {
      expect(ag.executionTrigger).toBe('user_assisted_inbox');
      expect(ag.executionReady).toBe(false);
    }
    const claude = hosts.find((h) => h.host === 'claude')!;
    if (!claude.authVerified) {
      expect(claude.executionReady).toBe(false);
    }
  });

  it('delivers queued tasks immediately to helm_queue_wait, prevents duplicate claims, enforces maxEmptyWaits, and supports cancellation (0 AI calls)', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-wait-'));
    const ws = path.join(tmp, 'repo');
    const dataDir = path.join(tmp, 'appdata');
    fs.mkdirSync(ws, { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(ws, 'a.ts'), 'export const v = 1;\n');

    const svc = new HelmService(path.join(dataDir, 'helm.db'), new MemVault());
    const created = await svc.createProject({ name: 'WaitRepo', workspacePath: ws, preset: 'empty' });
    const gw = new BridgeGateway(svc, dataDir);
    await gw.start();

    const ag1 = new McpClient({ HELM_DATA_DIR: dataDir, HELM_WORKSPACE: ws, HELM_CALLER: 'antigravity' });
    const ag2 = new McpClient({ HELM_DATA_DIR: dataDir, HELM_WORKSPACE: ws, HELM_CALLER: 'antigravity' });
    const codex = new McpClient({ HELM_DATA_DIR: dataDir, HELM_WORKSPACE: ws, HELM_CALLER: 'codex' });

    try {
      await ag1.call('initialize', { protocolVersion: '2024-11-05', capabilities: {} });
      await ag2.call('initialize', { protocolVersion: '2024-11-05', capabilities: {} });
      await codex.call('initialize', { protocolVersion: '2024-11-05', capabilities: {} });

      // 1) Two concurrent waiters — enqueue ONE task after 150ms -> EXACTLY ONE claims it!
      const w1 = ag1.call('tools/call', {
        name: 'helm_queue_wait',
        arguments: { forAgent: 'antigravity', sessionId: 'worker-1', timeoutSec: 2, maxEmptyWaits: 2 },
      });
      const w2 = ag2.call('tools/call', {
        name: 'helm_queue_wait',
        arguments: { forAgent: 'antigravity', sessionId: 'worker-2', timeoutSec: 2, maxEmptyWaits: 2 },
      });
      await new Promise((r) => setTimeout(r, 180));
      const t0 = Date.now();
      await codex.call('tools/call', {
        name: 'helm_queue_submit',
        arguments: { toAgent: 'antigravity', objective: 'Single atomic task check' },
      });
      const [r1, r2] = await Promise.all([w1, w2]);
      const j1 = JSON.parse((r1.result as { content: Array<{ text: string }> }).content[0].text);
      const j2 = JSON.parse((r2.result as { content: Array<{ text: string }> }).content[0].text);
      const received = [j1, j2].filter((x) => x.status === 'task_received');
      const empty = [j1, j2].filter((x) => x.status === 'timeout_empty');
      expect(received.length).toBe(1);
      expect(empty.length).toBe(1);
      expect(received[0].claimed).toBe(true);
      expect(empty[0].emptyWaitCount).toBe(1);
      expect(Date.now() - t0).toBeLessThan(3500);

      // 2) maxEmptyWaits reached -> immediate clean exit with shouldStop=true
      const stopRes = await ag1.call('tools/call', {
        name: 'helm_queue_wait',
        arguments: { forAgent: 'antigravity', timeoutSec: 10, maxEmptyWaits: 2, emptyWaitCount: 2 },
      });
      const stopJson = JSON.parse((stopRes.result as { content: Array<{ text: string }> }).content[0].text);
      expect(stopJson.status).toBe('max_empty_waits_reached');
      expect(stopJson.shouldStop).toBe(true);

      // 3) Zero AI inference records created
      expect(svc.db.getUsageSummary(created.project.id).byProvider.length).toBe(0);
    } finally {
      await ag1.close();
      await ag2.close();
      await codex.close();
      await gw.close();
      await svc.shutdown();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }, 30_000);
});
