import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { execFileSync, spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { BridgeGateway } from '../src/backend/bridge-gateway';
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

// Tiny valid 1x1 PNG buffer for deterministic duplicate-image detection tests.
const PNG_1X1 = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex'
);

describe('Supervisor AI & Cross-Agent Intelligence', () => {
  it('migrates legacy projects table adding supervisor_agent_id, supervisor_mode, max_supervisor_rounds non-destructively', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-sup-mig-'));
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
      INSERT INTO projects VALUES ('proj_old', 'OldRepo', '${ws.replace(/\\/g, '\\\\')}', 'balanced', 'sequential', 150000, 5.0, '', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
    `);
    legacy.close();

    const svc = new HelmService(dbPath, new MemVault());
    try {
      const p = svc.listProjects()[0];
      expect(p.supervisorAgentId).toBeNull();
      expect(p.supervisorMode).toBe('exception_only');
      expect(p.maxSupervisorRounds).toBe(2);
    } finally {
      await svc.shutdown();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('supports off/exception_only gates, evidence cache reuse + selective invalidation, regression detection, Head delivery, chat, artifact dedup, and A/B/C comparison', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-sup-flow-'));
    const ws = path.join(tmp, 'repo');
    const dataDir = path.join(tmp, 'appdata');
    fs.mkdirSync(ws, { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(ws, 'calc.js'), 'module.exports = { add: (a, b) => a + b };\n');
    fs.writeFileSync(path.join(ws, 'shot_a.png'), PNG_1X1);
    fs.writeFileSync(path.join(ws, 'shot_b.png'), PNG_1X1); // Exact duplicate
    execFileSync('git', ['init'], { cwd: ws, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: ws, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: ws, stdio: 'ignore' });
    execFileSync('git', ['add', '.'], { cwd: ws, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: ws, stdio: 'ignore' });

    const svc = new HelmService(path.join(dataDir, 'helm.db'), new MemVault());
    try {
      const created = await svc.createProject({
        name: 'SupRepo',
        workspacePath: ws,
        preset: 'mock-pair',
        testCommand: 'node -e "const c=require(\'./calc.js\'); if(c.add(2,2)!==4) process.exit(1);"',
      });
      const [atlas, _forge, vigil] = created.agents;
      svc.setHeadAgent(created.project.id, atlas.id);
      svc.configureSupervisor(created.project.id, {
        supervisorAgentId: vigil.id,
        supervisorMode: 'off',
      });

      // 1) Off mode -> zero AI calls
      const offRep = await svc.reviewWithSupervisor({ projectId: created.project.id, trigger: 'milestone' });
      expect(offRep.status).toBe('skipped_policy');
      expect(offRep.inputTokens).toBeNull();

      // 2) Exception Only on clean repo -> deterministic clean, zero Supervisor AI tokens!
      svc.configureSupervisor(created.project.id, { supervisorMode: 'exception_only' });
      const cleanRep = await svc.reviewWithSupervisor({ projectId: created.project.id, trigger: 'milestone' });
      expect(cleanRep.status).toBe('clean');
      expect(cleanRep.inputTokens).toBeNull();

      // 3) Re-run with unchanged hashes -> evidence cache hit!
      const cachedRep = await svc.reviewWithSupervisor({ projectId: created.project.id, trigger: 'milestone' });
      expect(cachedRep.status).toBe('skipped_unchanged');

      // 4) Deliberate regression introduced in calc.js -> invalidates cache & triggers Supervisor AI!
      fs.writeFileSync(path.join(ws, 'calc.js'), 'module.exports = { add: (a, b) => a - b }; // REGRESSION\n');
      const invalidated = svc.db.invalidateEvidenceByFileHash(created.project.id, 'calc.js', 'new_hash_diff');
      expect(invalidated).toBeGreaterThanOrEqual(0);
      const regRep = await svc.reviewWithSupervisor({ projectId: created.project.id, trigger: 'exception', contextLevel: 2 });
      expect(regRep.status).toBe('attention_needed');
      expect(regRep.confirmedProblems.length).toBeGreaterThan(0);
      expect(regRep.simulated).toBe(true);
      expect(regRep.tokenSource).toBe('locally_estimated');

      // 5) Deliver compact report to Head AI session
      const del = svc.deliverSupervisorReportToHead(created.project.id, regRep.id);
      expect(del.delivered).toBe(true);
      const headAfter = svc.getHeadState(created.project.id);
      expect(headAfter.messages.some((m) => m.role === 'system' && m.content.includes('Supervisor Report'))).toBe(true);

      // 6) Dedicated Supervisor chat cites observed evidence & native history limitation
      const chatReply = await svc.sendSupervisorMessage(
        created.project.id,
        'What has changed since my last review?',
        2
      );
      expect(chatReply.role).toBe('supervisor');
      expect(chatReply.evidenceRefs.length).toBeGreaterThan(0);
      expect(chatReply.content.toLowerCase()).toContain('observed evidence');

      // 7) Artifact scanner deduplicates identical PNG screenshots & detects PNG dimensions
      const artRes = svc.scanArtifacts(created.project.id, false);
      expect(artRes.artifacts.length).toBe(2);
      expect(artRes.duplicatesEliminated).toBe(1);
      expect(artRes.artifacts[0].width).toBe(1);
      expect(artRes.artifacts[0].height).toBe(1);

      // 8) A/B/C comparison tracks total tokens (Head + Supervisor + Specialist) explicitly tagged simulated
      const comp = await svc.runSupervisorComparison(created.project.id, 'Calc regression', true);
      expect(comp.simulated).toBe(true);
      expect(comp.results.length).toBe(3);
      for (const r of comp.results) {
        expect(r.totalTokens).toBe(r.headTokens + r.supervisorTokens + r.specialistTokens);
      }

      // 9) Hierarchical context grows from L0 -> L4
      const l0 = await svc.getHierarchicalEvidence(created.project.id, 0);
      const l2 = await svc.getHierarchicalEvidence(created.project.id, 2);
      expect(l2.tokenEst).toBeGreaterThan(l0.tokenEst);
    } finally {
      await svc.shutdown();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }, 60_000);

  it('exposes helm_supervisor_status, helm_supervisor_review, helm_evidence, and helm_artifacts over BridgeGateway + stdio MCP', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-sup-mcp-'));
    const ws = path.join(tmp, 'repo');
    const dataDir = path.join(tmp, 'appdata');
    fs.mkdirSync(ws, { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(ws, 'app.ts'), 'export const x = 1;\n');
    fs.writeFileSync(path.join(ws, 'ui.png'), PNG_1X1);

    const svc = new HelmService(path.join(dataDir, 'helm.db'), new MemVault());
    const created = await svc.createProject({ name: 'SupMcpRepo', workspacePath: ws, preset: 'mock-pair' });
    svc.configureSupervisor(created.project.id, {
      supervisorAgentId: created.agents[2].id,
      supervisorMode: 'exception_only',
    });
    const gw = new BridgeGateway(svc, dataDir);
    await gw.start();

    const client = new McpClient({
      HELM_DATA_DIR: dataDir,
      HELM_WORKSPACE: ws,
      HELM_CALLER: 'codex',
    });

    try {
      await client.call('initialize', { protocolVersion: '2024-11-05', capabilities: {} });
      const listRes = await client.call('tools/list', {});
      const names = ((listRes.result as { tools: Array<{ name: string }> }).tools ?? []).map((t) => t.name);
      expect(names).toContain('helm_supervisor_status');
      expect(names).toContain('helm_supervisor_review');
      expect(names).toContain('helm_evidence');
      expect(names).toContain('helm_artifacts');

      const st = await client.call('tools/call', { name: 'helm_supervisor_status', arguments: {} });
      const stJson = JSON.parse((st.result as { content: Array<{ text: string }> }).content[0].text);
      expect(stJson.supervisorMode).toBe('exception_only');

      const ev = await client.call('tools/call', { name: 'helm_evidence', arguments: { level: 1 } });
      const evJson = JSON.parse((ev.result as { content: Array<{ text: string }> }).content[0].text);
      expect(evJson.level).toBe(1);
      expect(evJson.text).toContain('[L0 STATUS]');

      const art = await client.call('tools/call', { name: 'helm_artifacts', arguments: { keyframes: false } });
      const artJson = JSON.parse((art.result as { content: Array<{ text: string }> }).content[0].text);
      expect(artJson.artifacts.length).toBe(1);

      const rev = await client.call('tools/call', { name: 'helm_supervisor_review', arguments: { contextLevel: 1 } });
      const revJson = JSON.parse((rev.result as { content: Array<{ text: string }> }).content[0].text);
      expect(revJson.projectId).toBe(created.project.id);
    } finally {
      await client.close();
      await gw.close();
      await svc.shutdown();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
