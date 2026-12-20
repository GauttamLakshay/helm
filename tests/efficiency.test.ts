import { describe, expect, it } from 'vitest';
import { TokenEfficiencyEngine } from '../src/backend/efficiency';
import { SecurityGuard } from '../src/backend/security';
import type { AgentConfig, WorkspaceFileInfo } from '../src/shared/types';
import { ROLE_BY_ID } from '../src/shared/roles';

const files: WorkspaceFileInfo[] = [
  { path: 'src/auth/login.ts', sizeBytes: 4200, modifiedAt: '', hash: 'a1', sensitive: false },
  { path: 'src/auth/login.test.ts', sizeBytes: 2100, modifiedAt: '', hash: 'a2', sensitive: false },
  { path: 'src/billing/invoice.ts', sizeBytes: 12000, modifiedAt: '', hash: 'b1', sensitive: false },
  { path: '.env', sizeBytes: 200, modifiedAt: '', hash: 'sensitive', sensitive: true },
  { path: 'README.md', sizeBytes: 900, modifiedAt: '', hash: 'r1', sensitive: false },
  { path: 'src/utils/date.ts', sizeBytes: 800, modifiedAt: '', hash: 'd1', sensitive: false },
];

const agents: AgentConfig[] = [
  {
    id: 'a1',
    projectId: 'p1',
    name: 'Arch',
    providerId: 'mock',
    model: 'mock-architect-v1',
    role: 'architect',
    instructions: '',
    reasoningLevel: 'high',
    tokenBudget: 50000,
    maxOutputTokens: 2048,
    permissions: ROLE_BY_ID.architect.defaultPermissions,
    tools: [],
    enabled: true,
    sortOrder: 0,
    accentColor: '#38bdf8',
    createdAt: '',
    updatedAt: '',
  },
  {
    id: 'a2',
    projectId: 'p1',
    name: 'FastDev',
    providerId: 'local-openai',
    model: 'qwen2.5-coder:7b',
    role: 'developer',
    instructions: '',
    reasoningLevel: 'none',
    tokenBudget: 50000,
    maxOutputTokens: 1024,
    permissions: ROLE_BY_ID.developer.defaultPermissions,
    tools: [],
    enabled: true,
    sortOrder: 1,
    accentColor: '#2dd4bf',
    createdAt: '',
    updatedAt: '',
  },
];

describe('TokenEfficiencyEngine', () => {
  const engine = new TokenEfficiencyEngine(new SecurityGuard());

  it('excludes sensitive files and prioritizes objective-matching files', () => {
    const selected = engine.selectRelevantFiles(files, 'Fix login auth test failure', [], 'economy');
    expect(selected.some((f) => f.path === '.env')).toBe(false);
    expect(selected[0].path).toContain('login');
    expect(selected.length).toBeLessThanOrEqual(4);
  });

  it('routes tasks by role capability and economy preference', () => {
    expect(engine.selectBestAgent(agents, 'architect and plan the refactor', 'balanced')?.id).toBe('a1');
    expect(engine.selectBestAgent(agents, 'implement code change', 'economy')?.id).toBe('a2');
  });

  it('produces identical fingerprints only when file hashes match', () => {
    const h1 = engine.fingerprintTask('T', 'desc', ['a.ts'], { 'a.ts': '111' });
    const h2 = engine.fingerprintTask('T', 'desc', ['a.ts'], { 'a.ts': '111' });
    const h3 = engine.fingerprintTask('T', 'desc', ['a.ts'], { 'a.ts': '222' });
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
  });

  it('estimates preflight cost as null when a local/unpriced model is included', () => {
    const est = engine.estimatePreflight({
      objective: 'Update login flow',
      workflowMode: 'sequential',
      operationMode: 'balanced',
      agents,
      files,
      memory: [],
    });
    expect(est.estimatedCostUsd).toBeNull();
    expect(est.warnings.some((w) => w.includes('unavailable'))).toBe(true);
  });
});
