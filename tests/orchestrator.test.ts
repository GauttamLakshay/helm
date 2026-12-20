import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { HelmService, type SecretVaultBackend } from '../src/backend/service';
import type { SaveProviderConfigInput } from '../src/shared/ipc';
import { PROVIDER_CATALOG } from '../src/shared/providers';
import type { ProviderCredentialStatus, ProviderId } from '../src/shared/types';

class TestVault implements SecretVaultBackend {
  readonly encryptionBackend = 'memory-only' as const;
  private readonly map = new Map<ProviderId, { apiKey: string | null; baseUrl: string | null }>();

  getStatus(providerId: ProviderId): ProviderCredentialStatus {
    const v = this.map.get(providerId);
    return {
      providerId,
      hasSecret: Boolean(v?.apiKey),
      secretHint: v?.apiKey ? '••••test' : null,
      baseUrl: v?.baseUrl ?? null,
      encryptionBackend: 'memory-only',
      updatedAt: null,
    };
  }
  listStatuses() {
    return PROVIDER_CATALOG.map((p) => this.getStatus(p.id));
  }
  async save(input: SaveProviderConfigInput) {
    this.map.set(input.providerId, { apiKey: input.apiKey ?? null, baseUrl: input.baseUrl ?? null });
    return this.getStatus(input.providerId);
  }
  revoke(providerId: ProviderId) {
    this.map.delete(providerId);
    return this.getStatus(providerId);
  }
  getDecrypted(providerId: ProviderId) {
    return this.map.get(providerId) ?? { apiKey: null, baseUrl: null };
  }
}

describe('OrchestrationEngine End-to-End', () => {
  it('completes sequential multi-agent workflow, persists state across restart, and reuses cached task', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-orch-'));
    const wsDir = path.join(tmp, 'repo');
    const dbPath = path.join(tmp, 'ab.db');
    fs.mkdirSync(wsDir, { recursive: true });
    fs.writeFileSync(path.join(wsDir, 'README.md'), '# Sample Repo\n');
    fs.writeFileSync(path.join(wsDir, 'app.ts'), 'export const value = 42;\n');

    try {
      const svc = new HelmService(dbPath, new TestVault());
      const created = await svc.createProject({ name: 'Demo', workspacePath: wsDir, preset: 'mock-pair' });
      expect(created.agents.length).toBe(3);

      const run1 = await svc.startWorkflow({
        projectId: created.project.id,
        objective: 'Review app.ts structure and propose minimal improvements',
        mode: 'sequential',
      });
      const settled1 = await svc.orchestrator.waitForRunIdle(run1.id, 10_000);
      expect(settled1.status).toBe('completed');

      const state1 = await svc.getProjectState(created.project.id);
      expect(state1.tasks.every((t) => t.status === 'completed')).toBe(true);
      expect(state1.handoffs.length).toBeGreaterThanOrEqual(2);
      expect(state1.usage.hasSimulatedUsage).toBe(true);
      expect(state1.usage.reportedCostUsd).toBeNull();
      expect(state1.usage.estimatedCostUsd).not.toBeNull();
      expect(state1.memory.length).toBeGreaterThan(0);

      // Re-open database to prove history persistence across app restarts.
      await svc.shutdown();
      const svc2 = new HelmService(dbPath, new TestVault());
      const state2 = await svc2.getProjectState(created.project.id);
      expect(state2.runs.length).toBe(1);
      expect(state2.tasks.length).toBe(3);

      // Run identical workflow in balanced mode -> reusable task cache should trigger!
      const run2 = await svc2.startWorkflow({
        projectId: created.project.id,
        objective: 'Review app.ts structure and propose minimal improvements',
        mode: 'sequential',
      });
      await svc2.orchestrator.waitForRunIdle(run2.id, 10_000);
      const state3 = await svc2.getProjectState(created.project.id);
      expect(state3.tasks.some((t) => t.reusedFromTaskId !== null)).toBe(true);
      await svc2.shutdown();
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('handles human approval gate and honest provider connection probes', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-appr-'));
    const wsDir = path.join(tmp, 'repo');
    fs.mkdirSync(wsDir, { recursive: true });
    fs.writeFileSync(path.join(wsDir, 'index.ts'), 'export {};\n');
    const svc = new HelmService(path.join(tmp, 'ab.db'), new TestVault());

    try {
      const created = await svc.createProject({ name: 'Appr', workspacePath: wsDir, preset: 'mock-pair' });
      const run = await svc.startWorkflow({
        projectId: created.project.id,
        objective: '[require-approval] Clean up temporary cache',
        mode: 'review',
      });

      // Approve every pending approval request until the run settles.
      let approvalsSeen = 0;
      let done = await svc.getProjectState(created.project.id);
      for (let i = 0; i < 80; i++) {
        done = await svc.getProjectState(created.project.id);
        for (const pending of done.approvals.filter((a) => a.status === 'pending')) {
          svc.resolveApproval(pending.id, 'approved');
          approvalsSeen += 1;
        }
        if (done.activeRun?.status === 'completed' || done.activeRun?.status === 'failed' || done.activeRun?.status === 'cancelled') {
          break;
        }
        await new Promise((r) => setTimeout(r, 40));
      }
      expect(approvalsSeen).toBeGreaterThanOrEqual(1);
      const settled = await svc.orchestrator.waitForRunIdle(run.id, 10_000);
      expect(settled.status).toBe('completed');

      // Verify honest mock & antigravity probes.
      const mockProbe = await svc.testProviderConnection('mock');
      expect(mockProbe.connected).toBe(true);
      const agyProbe = await svc.testProviderConnection('antigravity');
      expect(['connected', 'unconfigured', 'unavailable']).toContain(agyProbe.status);
      if (agyProbe.status === 'unavailable') {
        expect(agyProbe.supportsUsage).toBe(false);
      } else {
        expect(agyProbe.supportsUsage).toBe(true);
      }
    } finally {
      await svc.shutdown();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
