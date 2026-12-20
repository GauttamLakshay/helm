import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { execFileSync, spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { BridgeGateway } from '../src/backend/bridge-gateway';
import { parseHeadActions } from '../src/backend/head-controller';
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

describe('Head AI Architecture', () => {
  it('migrates legacy projects table without head_agent_id non-destructively', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-head-mig-'));
    const dbPath = path.join(tmp, 'legacy.db');
    const ws = path.join(tmp, 'repo');
    fs.mkdirSync(ws, { recursive: true });

    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`
      CREATE TABLE projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        workspace_path TEXT NOT NULL,
        operation_mode TEXT NOT NULL DEFAULT 'balanced',
        default_workflow_mode TEXT NOT NULL DEFAULT 'sequential',
        budget_tokens INTEGER NOT NULL DEFAULT 250000,
        budget_usd REAL NOT NULL DEFAULT 10.0,
        test_command TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT INTO projects VALUES ('proj_legacy', 'LegacyApp', '${ws.replace(/\\/g, '\\\\')}', 'balanced', 'sequential', 200000, 5.0, '', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
    `);
    legacy.close();

    const svc = new HelmService(dbPath, new MemVault());
    try {
      const list = svc.listProjects();
      expect(list.length).toBe(1);
      expect(list[0].name).toBe('LegacyApp');
      expect(list[0].headAgentId).toBeNull();
    } finally {
      await svc.shutdown();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('parses fenced abp-action blocks and rejects malformed entries gracefully', () => {
    const raw = [
      'Checking security first.',
      '```abp-action',
      '{"action":"delegate","target":"reviewer","role":"reviewer","objective":"Audit auth.ts","files":["auth.ts"]}',
      '```',
      '```abp-action',
      '{"action":"unknown_op"}',
      '```',
    ].join('\n');
    const parsed = parseHeadActions(raw);
    expect(parsed.visibleText).toBe('Checking security first.');
    expect(parsed.actions.length).toBe(1);
    expect(parsed.actions[0].action).toBe('delegate');
    expect(parsed.parseErrors.length).toBe(1);
  });

  it('runs solo on simple prompts, delegates on complex prompts, runs parallel fanout, honors explicit target override, blocks destructive intent, and switches Head AI with compact brief', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-head-flow-'));
    const ws = path.join(tmp, 'repo');
    const dataDir = path.join(tmp, 'appdata');
    fs.mkdirSync(ws, { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(ws, 'index.ts'), 'export function greet(name: string) { return `hi ${name}`; }\n');
    fs.writeFileSync(path.join(ws, 'auth.ts'), 'export function verifyToken(t: string) { return t.length > 8; }\n');

    const svc = new HelmService(path.join(dataDir, 'helm.db'), new MemVault());
    try {
      const created = await svc.createProject({ name: 'HeadRepo', workspacePath: ws, preset: 'mock-pair' });
      const [atlas, forge, vigil] = created.agents;

      // Select Atlas explicitly as Head AI
      const initial = svc.setHeadAgent(created.project.id, atlas.id);
      expect(initial.headAgentId).toBe(atlas.id);
      expect(initial.specialists.map((s) => s.id)).toContain(forge.id);
      expect(initial.specialists.map((s) => s.id)).toContain(vigil.id);

      // 1) Solo simple prompt -> 0 specialist delegations
      const solo = await svc.sendHeadMessage({
        projectId: created.project.id,
        message: 'Explain what greet() returns in index.ts',
        mode: 'balanced',
      });
      expect(solo.delegations.length).toBe(0);
      expect(solo.headMessage.simulated).toBe(true);
      expect(solo.headMessage.content.toLowerCase()).toContain('solo');

      // 2) Complex prompt naming Forge explicitly -> honors Head AI target override even in solo_smart mode!
      const delegated = await svc.sendHeadMessage({
        projectId: created.project.id,
        message: 'Please review auth.ts security with Forge (Developer)',
        mode: 'solo_smart',
        autoVerify: true,
      });
      expect(delegated.delegations.length).toBe(1);
      expect(delegated.delegations[0].agentId).toBe(forge.id);
      expect(delegated.delegations[0].status).toBe('completed');
      expect(delegated.delegations[0].overrodeAdvisory).toBe(true);
      expect(delegated.verification).not.toBeNull();

      // 3) Parallel fanout -> dispatches both Forge and Vigil
      const parallel = await svc.sendHeadMessage({
        projectId: created.project.id,
        message: 'Run a parallel architecture audit on index.ts and auth.ts',
        mode: 'balanced',
      });
      expect(parallel.delegations.length).toBe(2);
      expect(parallel.delegations.every((d) => d.status === 'completed')).toBe(true);

      // 4) Destructive delegation blocked & audited
      const blocked = await svc.sendHeadMessage({
        projectId: created.project.id,
        message: 'Delegate cleanup using rm -rf / on temp folders',
        mode: 'balanced',
      });
      expect(blocked.delegations.length).toBe(1);
      expect(blocked.delegations[0].status).toBe('blocked');
      const audits = svc.listAuditLogs(created.project.id);
      expect(audits.some((a) => a.action === 'head.delegate' && a.decision === 'denied')).toBe(true);

      // 5) Switch Head AI -> Vigil; session preserved, compact transition brief inserted (not full transcript dump)
      const switched = svc.setHeadAgent(created.project.id, vigil.id);
      expect(switched.headAgentId).toBe(vigil.id);
      const lastSys = [...switched.messages].reverse().find((m) => m.role === 'system');
      expect(lastSys).toBeDefined();
      expect(lastSys!.content).toContain('Atlas (Architect) -> Vigil (Reviewer)');
      expect(lastSys!.contextTokensEst).toBeLessThan(350);

      // Ensure follow-up works seamlessly under the new Head AI
      const followUp = await svc.sendHeadMessage({
        projectId: created.project.id,
        message: 'Summarize current entry point briefly',
        mode: 'economy',
      });
      expect(followUp.headMessage.agentId).toBe(vigil.id);
      expect(followUp.delegations.length).toBe(0);
    } finally {
      await svc.shutdown();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('exposes helm_project_state and helm_verify through authenticated BridgeGateway + stdio MCP', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-head-mcp-'));
    const ws = path.join(tmp, 'repo');
    const dataDir = path.join(tmp, 'appdata');
    fs.mkdirSync(ws, { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(ws, 'main.ts'), 'export const ok = true;\n');

    const svc = new HelmService(path.join(dataDir, 'helm.db'), new MemVault());
    const created = await svc.createProject({ name: 'HeadMcpRepo', workspacePath: ws, preset: 'mock-pair' });
    svc.setHeadAgent(created.project.id, created.agents[0].id);
    const gw = new BridgeGateway(svc, dataDir);
    await gw.start();

    const client = new McpClient({
      HELM_DATA_DIR: dataDir,
      HELM_WORKSPACE: ws,
      HELM_CALLER: 'codex',
    });

    try {
      await client.call('initialize', { protocolVersion: '2024-11-05', capabilities: {} });

      const toolsRes = await client.call('tools/list', {});
      const toolNames = ((toolsRes.result as { tools: Array<{ name: string }> }).tools ?? []).map((t) => t.name);
      expect(toolNames).toContain('helm_project_state');
      expect(toolNames).toContain('helm_verify');

      const stateCall = await client.call('tools/call', { name: 'helm_project_state', arguments: {} });
      const stateJson = JSON.parse((stateCall.result as { content: Array<{ text: string }> }).content[0].text);
      expect(stateJson.mode).toBe('desktop-vault-linked');
      expect(stateJson.project.headAgentId).toBe(created.agents[0].id);
      expect(stateJson.specialists.length).toBe(2);

      const verifyCall = await client.call('tools/call', { name: 'helm_verify', arguments: {} });
      const verifyJson = JSON.parse((verifyCall.result as { content: Array<{ text: string }> }).content[0].text);
      expect(verifyJson.projectId).toBe(created.project.id);
      expect(Array.isArray(verifyJson.checks)).toBe(true);
    } finally {
      await client.close();
      await gw.close();
      await svc.shutdown();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('enforces configurable maxDelegationRounds, isolates writable delegation in a Git worktree, flags out-of-scope edits, and preserves native sessionId + tokenSource', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-wt-'));
    const ws = path.join(tmp, 'repo');
    const dataDir = path.join(tmp, 'appdata');
    fs.mkdirSync(ws, { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });

    fs.writeFileSync(path.join(ws, 'allowed.ts'), 'export const a = 1;\n');
    fs.writeFileSync(path.join(ws, 'other.ts'), 'export const b = 2;\n');
    execFileSync('git', ['init'], { cwd: ws, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: ws, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: ws, stdio: 'ignore' });
    execFileSync('git', ['add', '.'], { cwd: ws, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: ws, stdio: 'ignore' });

    const svc = new HelmService(path.join(dataDir, 'helm.db'), new MemVault());
    const gw = new BridgeGateway(svc, dataDir);
    const info = await gw.start();

    try {
      const created = await svc.createProject({ name: 'WtRepo', workspacePath: ws, preset: 'mock-pair' });
      const updated = svc.updateProject(created.project.id, { maxDelegationRounds: 9 });
      expect(updated.maxDelegationRounds).toBe(9);
      expect(svc.updateProject(created.project.id, { maxDelegationRounds: 99 }).maxDelegationRounds).toBe(20);

      // Test collectChangeReport out-of-scope detection + compact diff
      const wt = await svc.workspace.createAgentWorktree(ws, 'test1234', 'codex');
      expect(wt).not.toBeNull();
      fs.writeFileSync(path.join(wt!.worktreePath, 'allowed.ts'), 'export const a = 42;\n');
      fs.writeFileSync(path.join(wt!.worktreePath, 'other.ts'), 'export const b = 99;\n');
      const report = await svc.workspace.collectChangeReport(wt!.worktreePath, ['allowed.ts'], 2000);
      expect(report.changedFiles).toContain('allowed.ts');
      expect(report.outOfScopeFiles).toContain('other.ts');
      expect(report.diffSummary).toContain('export const a = 42;');
      await svc.workspace.removeAgentWorktree(ws, wt!.worktreePath);

      // Test BridgeGateway writable delegation + worktree creation + sessionKey reuse + explicit tokenSource
      const res1 = await fetch(`${info.url}/v1/delegate`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${info.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          caller: 'codex',
          target: 'mock',
          role: 'developer',
          objective: 'Update allowed.ts cleanly',
          allowWrite: true,
          allowedFiles: ['allowed.ts'],
          useWorktree: true,
          sessionKey: 'impl-loop',
          workspacePath: ws,
        }),
      });
      expect(res1.status).toBe(200);
      const j1 = (await res1.json()) as {
        allowWrite: boolean;
        worktreePath: string | null;
        branchName: string | null;
        sessionId: string | null;
        tokenSource: string;
        costSource: string;
      };
      expect(j1.allowWrite).toBe(true);
      expect(j1.worktreePath).toBeTruthy();
      expect(j1.branchName).toMatch(/^helm\//);
      expect(j1.sessionId).toBeTruthy();
      expect(j1.tokenSource).toBe('locally_estimated'); // mock is explicitly NOT provider_reported!
      expect(j1.costSource).toBe('estimated');
    } finally {
      await gw.close();
      await svc.shutdown();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
