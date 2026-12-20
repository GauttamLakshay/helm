import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AdaptiveCollaborationEngine } from '../src/backend/adaptive-engine';
import { measureLineDuplicationPct } from '../src/backend/benchmark';
import { ContextCompiler } from '../src/backend/context-compiler';
import { HelmDB } from '../src/backend/db';
import { AdaptiveModelRouter, analyzeMemoryHealth } from '../src/backend/router';
import { SecurityGuard } from '../src/backend/security';
import { HelmService, type SecretVaultBackend } from '../src/backend/service';
import { WorkspaceManager } from '../src/backend/workspace';
import { parseTaskResultV2, formatTaskHandoffV2 } from '../src/shared/protocol';
import { PROVIDER_CATALOG } from '../src/shared/providers';
import { ROLE_BY_ID } from '../src/shared/roles';
import type { SaveProviderConfigInput } from '../src/shared/ipc';
import type { AgentConfig, ProviderCredentialStatus, ProviderId } from '../src/shared/types';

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

function makeAgent(id: string, providerId: ProviderId, model: string, role: AgentConfig['role']): AgentConfig {
  return {
    id,
    projectId: 'p1',
    name: id,
    providerId,
    model,
    role,
    instructions: '',
    reasoningLevel: 'medium',
    tokenBudget: 80_000,
    maxOutputTokens: 1500,
    permissions: ROLE_BY_ID[role].defaultPermissions,
    tools: [],
    enabled: true,
    sortOrder: 0,
    accentColor: '#a1a1aa',
    createdAt: '',
    updatedAt: '',
  };
}

describe('Helm 2.0 Optimizer Suite', () => {
  it('validates and parses ABP/2.0 structured handoffs and strips conversational fluff', () => {
    const wire = formatTaskHandoffV2({
      protocol: 'abp/2.0',
      taskId: 't_1',
      objective: 'Verify auth helper',
      artifacts: [{ path: 'src/auth.ts', symbol: 'verifyToken', lines: [1, 18], kind: 'symbol' }],
      constraints: ['read-only'],
      acceptanceCriteria: ['No token bypass'],
      budget: { maxInputTokens: 2000, maxOutputTokens: 600, maxUsd: 0.05 },
      outputFormat: 'abp2-json',
    });
    expect(wire).toContain('"protocol":"abp/2.0"');

    const res = parseTaskResultV2(
      't_1',
      'Sure! Here you go:\n```abp2\n{"status":"completed","summary":"Verified.","changedArtifacts":["src/auth.ts"],"verificationEvidence":[],"unresolvedIssues":[],"additionalContextNeeded":[],"decisions":["Keep constant-time compare"]}\n```'
    );
    expect(res.status).toBe('completed');
    expect(res.summary).toBe('Verified.');
    expect(res.decisions).toContain('Keep constant-time compare');
  });

  it('indexes TS AST symbols, includes dependency signatures only, deduplicates, and invalidates on change', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-ast-'));
    try {
      fs.writeFileSync(
        path.join(tmp, 'cryptoUtil.ts'),
        'export function hashSecret(v: string): string { return v.split("").reverse().join(""); }\n' +
          'export function unrelatedBigHelper() { ' + 'const x = 1; '.repeat(120) + 'return x; }\n'
      );
      fs.writeFileSync(
        path.join(tmp, 'auth.ts'),
        'import { hashSecret } from "./cryptoUtil";\n' +
          'export function verifyPassword(input: string, expected: string): boolean {\n' +
          '  return hashSecret(input) === expected;\n' +
          '}\n' +
          'export function unrelatedUiFormat(n: number): string { return String(n); }\n'
      );
      const sec = new SecurityGuard();
      const ws = new WorkspaceManager(sec);
      const db = new HelmDB(':memory:');
      const compiler = new ContextCompiler(sec, {
        getIndexedSymbols: (p, h) => db.getIndexedSymbols(p, h),
        saveIndexedSymbols: (p, h, s) => db.saveIndexedSymbols(p, h, s),
        deleteIndexedSymbols: (p) => db.deleteIndexedSymbols(p),
      });

      const files1 = ws.scanFiles(tmp);
      const p1 = compiler.compile({
        workspacePath: tmp,
        objective: 'Review verifyPassword security',
        files: files1,
        mode: 'economy',
      });
      expect(p1.astPowered).toBe(true);
      expect(p1.slices.some((s) => s.symbol === 'verifyPassword' && s.kind === 'symbol_body')).toBe(true);
      expect(p1.slices.some((s) => s.path === 'cryptoUtil.ts' && s.kind === 'symbol_signature')).toBe(true);
      expect(p1.slices.some((s) => s.symbol === 'unrelatedUiFormat')).toBe(false);

      // Second compile hits SQLite symbol cache
      const p2 = compiler.compile({
        workspacePath: tmp,
        objective: 'Review verifyPassword security',
        files: files1,
        mode: 'economy',
      });
      expect(p2.indexCacheHits).toBeGreaterThanOrEqual(2);

      // Modifying auth.ts invalidates its cached symbol hash automatically
      fs.writeFileSync(
        path.join(tmp, 'auth.ts'),
        'import { hashSecret } from "./cryptoUtil";\nexport function verifyPassword(a: string, b: string) { return hashSecret(a) === b; }\n'
      );
      const files2 = ws.scanFiles(tmp);
      const p3 = compiler.compile({
        workspacePath: tmp,
        objective: 'Review verifyPassword security',
        files: files2,
        mode: 'economy',
      });
      expect(p3.invalidatedFiles).toBe(1);
      db.close();
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('decides solo vs delegate vs escalate vs budget-deny and learns via empirical router stats', () => {
    const db = new HelmDB(':memory:');
    try {
      const router = new AdaptiveModelRouter(db);
      const adaptive = new AdaptiveCollaborationEngine(router);
      const agents = [
        makeAgent('fast', 'gemini-api', 'gemini-2.5-flash', 'developer'),
        makeAgent('strong', 'claude-api', 'claude-opus-4-1-20250805', 'reviewer'),
      ];

      const simple = adaptive.evaluate({
        objective: 'Fix typo in README',
        requestedMode: 'auto',
        agents,
        remainingBudgetTokens: 100_000,
        remainingBudgetUsd: 5,
        hasCachedResult: false,
        freshMemoryHits: 2,
      });
      expect(simple.action).toBe('solo');
      expect(simple.shouldCallPeer).toBe(false);

      const complex = adaptive.evaluate({
        objective: 'Security audit of authentication encryption migration across database concurrency boundary',
        requestedMode: 'auto',
        agents,
        remainingBudgetTokens: 100_000,
        remainingBudgetUsd: 5,
        hasCachedResult: false,
        freshMemoryHits: 0,
      });
      expect(complex.action).toBe('delegate');
      expect(complex.shouldCallPeer).toBe(true);

      const escalated = adaptive.evaluate({
        objective: 'Fix failing auth integration test',
        requestedMode: 'economy',
        agents,
        remainingBudgetTokens: 100_000,
        remainingBudgetUsd: 5,
        hasCachedResult: false,
        freshMemoryHits: 0,
        previousVerificationFailed: true,
        currentTier: 'economy',
      });
      expect(escalated.action).toBe('escalate');
      expect(escalated.selectedModel).toContain('opus');

      const denied = adaptive.evaluate({
        objective: 'Refactor architecture across modules',
        requestedMode: 'balanced',
        agents,
        remainingBudgetTokens: 50,
        remainingBudgetUsd: 5,
        hasCachedResult: false,
        freshMemoryHits: 0,
      });
      expect(denied.action).toBe('deny_budget');

      // Empirical routing shifts toward proven model
      for (let i = 0; i < 6; i++) {
        router.recordOutcome({ providerId: 'gemini-api', model: 'gemini-2.5-flash', category: 'implementation', succeeded: true, testsPassed: true, latencyMs: 400, tokens: 800 });
        router.recordOutcome({ providerId: 'claude-api', model: 'claude-opus-4-1-20250805', category: 'implementation', succeeded: false, testsPassed: false, latencyMs: 3200, tokens: 4000, rework: true });
      }
      const ranked = router.rankCandidates(agents, 'implementation', 'balanced');
      expect(ranked[0].agent.id).toBe('fast');
    } finally {
      db.close();
    }
  });

  it('enforces two-phase budget reservation, memory staleness/contradiction detection, and A/B/C benchmarks', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-v2-'));
    const ws = path.join(tmp, 'repo');
    fs.mkdirSync(ws, { recursive: true });
    fs.writeFileSync(path.join(ws, 'engine.ts'), 'export function computeScore(a: number, b: number) { return a + b; }\n' + 'export const pad = "' + 'x'.repeat(1200) + '";\n');
    fs.writeFileSync(path.join(ws, 'notes.ts'), 'export const notes = "' + 'y'.repeat(1800) + '";\n');

    const svc = new HelmService(path.join(tmp, 'ab.db'), new MemVault());
    try {
      const created = await svc.createProject({ name: 'V2', workspacePath: ws, preset: 'mock-pair', budgetTokens: 10_000, budgetUsd: 5 });

      // Two-phase budget reservation + reconciliation
      const r1 = svc.budget.checkAndReserve({
        projectId: created.project.id,
        taskId: 't1',
        providerId: 'codex',
        model: 'gpt-5.3-codex',
        projectBudgetTokens: 10_000,
        projectBudgetUsd: 5,
        estimatedInputTokens: 6000,
        estimatedOutputTokens: 2000,
      });
      expect(r1.allowed).toBe(true);
      const r2 = svc.budget.checkAndReserve({
        projectId: created.project.id,
        taskId: 't2',
        providerId: 'codex',
        model: 'gpt-5.3-codex',
        projectBudgetTokens: 10_000,
        projectBudgetUsd: 5,
        estimatedInputTokens: 4000,
        estimatedOutputTokens: 1000,
      });
      expect(r2.allowed).toBe(false); // Blocked by active reservation!
      const rec = svc.budget.reconcile(r1.reservation, {
        usageAvailable: false,
        inputTokens: null,
        outputTokens: null,
        reportedCostUsd: null,
        estimatedCostUsd: null,
      });
      expect(rec?.tokenSource).toBe('unavailable');
      expect(rec?.costClass).toBe('subscription_unavailable');

      // Memory staleness + contradiction detection
      const m1 = svc.saveMemory({ projectId: created.project.id, category: 'convention', title: 'Engine rule', content: 'Always keep computeScore in engine.ts simple.' });
      svc.saveMemory({ projectId: created.project.id, category: 'convention', title: 'Engine rule updated', content: 'Never keep computeScore in engine.ts unvalidated.' });
      fs.writeFileSync(path.join(ws, 'engine.ts'), 'export function computeScore(a: number, b: number) { return a * b; }\n');
      const health = analyzeMemoryHealth(
        svc.db.listMemory(created.project.id),
        svc.workspace.scanFiles(ws),
        svc.db.listMemoryMeta(created.project.id)
      );
      const h1 = health.find((h) => h.entryId === m1.id);
      expect(h1?.stale).toBe(true);
      expect(h1?.contradictionIds.length).toBeGreaterThanOrEqual(1);

      // Reproducible A/B/C Benchmark Lab
      const bench = await svc.runBenchmark(created.project.id, 'Score audit', 'Review computeScore implementation', true);
      expect(bench.simulated).toBe(true);
      expect(bench.metrics.length).toBe(3);
      expect(bench.metrics[1].contextDuplicationPct).toBeGreaterThan(0);
      expect(bench.deltaVsNaivePct).not.toBeNull();
      expect(measureLineDuplicationPct(['line one long text\nline two long text', 'line one long text\nline three long'])).toBeGreaterThan(0);
    } finally {
      await svc.shutdown();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
