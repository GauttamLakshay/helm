import type {
  AgentConfig,
  CollaborationMode,
  MemoryEntry,
  MemoryHealthInfo,
  ProviderId,
  RoutingStatRecord,
  TaskCategory,
  WorkspaceFileInfo,
} from '../shared/types';
import { ROLE_BY_ID } from '../shared/roles';

export interface RoutingStore {
  availability?: { blocked(project:string, target:string):boolean };
  getRoutingStat(providerId: ProviderId, model: string, category: TaskCategory): RoutingStatRecord | null;
  upsertRoutingStat(stat: RoutingStatRecord): void;
  listRoutingStats(): RoutingStatRecord[];
}

const CATEGORY_TO_CAP: Record<TaskCategory, keyof (typeof ROLE_BY_ID)['architect']['capabilityWeights']> = {
  architecture: 'planning',
  implementation: 'coding',
  debugging: 'debugging',
  code_review: 'review',
  ui_design: 'design',
  research: 'research',
  testing: 'testing',
  documentation: 'research',
};

/**
 * Adaptive Model Router backed by measured historical performance in SQLite.
 * Blends empirical task outcomes (Laplace-smoothed success, test pass rate, user acceptance,
 * rework penalty, latency, cost) with role capability fit — never relies solely on hardcoded lists.
 */
export class AdaptiveModelRouter {
  constructor(private readonly store: RoutingStore) {}

  rankCandidates(
    agents: AgentConfig[],
    category: TaskCategory,
    mode: Exclude<CollaborationMode, 'auto'>
  ): Array<{ agent: AgentConfig; score: number; empiricalSamples: number; reason: string }> {
    const capKey = CATEGORY_TO_CAP[category];
    return agents
      .filter((a) => a.enabled && !this.store.availability?.blocked(a.projectId,a.providerId))
      .map((agent) => {
        const capScore = (ROLE_BY_ID[agent.role]?.capabilityWeights[capKey] ?? 5) * 6; // 0..60
        const stat = this.store.getRoutingStat(agent.providerId, agent.model, category);
        const samples = stat?.attempts ?? 0;

        let empiricalScore = 0;
        let reason = `Role fit (${agent.role})`;

        if (stat && samples > 0) {
          // Laplace smoothing prevents a single lucky/unlucky run from dominating.
          const successRate = (stat.successes + 1) / (stat.attempts + 2);
          const testRate = stat.testRuns > 0 ? (stat.testPasses + 1) / (stat.testRuns + 2) : 0.6;
          const userFeedbackTotal = stat.userAccepted + stat.userRejected;
          const userRate = userFeedbackTotal > 0 ? (stat.userAccepted + 1) / (userFeedbackTotal + 2) : 0.6;
          const reworkPenalty = Math.min(18, (stat.reworks / Math.max(1, stat.attempts)) * 18);
          empiricalScore = successRate * 22 + testRate * 14 + userRate * 12 - reworkPenalty;
          reason = `Historical ${Math.round(successRate * 100)}% ok over ${samples} run(s)`;
        } else {
          empiricalScore = 18; // Neutral cold-start prior
        }

        // Economy bonus for local/fast/compact tiers; Max Quality favors stronger models.
        const isEconomyModel =
          agent.providerId === 'local-openai' || /mini|flash|haiku|fast/i.test(agent.model);
        const isStrongModel = /opus|gpt-5|o3|gemini-2\.5-pro/i.test(agent.model);
        const modeBonus =
          mode === 'economy' || mode === 'solo_smart'
            ? isEconomyModel ? 12 : 0
            : mode === 'maximum_quality' || mode === 'expert_review'
              ? isStrongModel ? 12 : 0
              : 0;

        const score = Number((capScore + empiricalScore + modeBonus).toFixed(2));
        return { agent, score, empiricalSamples: samples, reason };
      })
      .sort((a, b) => b.score - a.score);
  }

  recordOutcome(params: {
    providerId: ProviderId;
    model: string;
    category: TaskCategory;
    succeeded: boolean;
    testsPassed?: boolean;
    latencyMs: number;
    tokens?: number | null;
    costUsd?: number | null;
    rework?: boolean;
  }): void {
    const existing = this.store.getRoutingStat(params.providerId, params.model, params.category);
    const n = (existing?.attempts ?? 0) + 1;
    const prevLat = existing?.avgLatencyMs ?? params.latencyMs;
    const avgLatencyMs = Math.round(((prevLat * (n - 1)) + params.latencyMs) / n);
    const avgTokens =
      typeof params.tokens === 'number'
        ? Math.round((((existing?.avgTokens ?? params.tokens) * (n - 1)) + params.tokens) / n)
        : existing?.avgTokens ?? null;
    const avgCostUsd =
      typeof params.costUsd === 'number'
        ? Number(((((existing?.avgCostUsd ?? params.costUsd) * (n - 1)) + params.costUsd) / n).toFixed(6))
        : existing?.avgCostUsd ?? null;

    this.store.upsertRoutingStat({
      providerId: params.providerId,
      model: params.model,
      category: params.category,
      attempts: n,
      successes: (existing?.successes ?? 0) + (params.succeeded ? 1 : 0),
      testPasses: (existing?.testPasses ?? 0) + (params.testsPassed === true ? 1 : 0),
      testRuns: (existing?.testRuns ?? 0) + (params.testsPassed !== undefined ? 1 : 0),
      userAccepted: existing?.userAccepted ?? 0,
      userRejected: existing?.userRejected ?? 0,
      reworks: (existing?.reworks ?? 0) + (params.rework ? 1 : 0),
      avgLatencyMs,
      avgTokens,
      avgCostUsd,
      updatedAt: new Date().toISOString(),
    });
  }

  recordUserFeedback(providerId: ProviderId, model: string, category: TaskCategory, accepted: boolean): void {
    const existing = this.store.getRoutingStat(providerId, model, category) ?? {
      providerId,
      model,
      category,
      attempts: 0,
      successes: 0,
      testPasses: 0,
      testRuns: 0,
      userAccepted: 0,
      userRejected: 0,
      reworks: 0,
      avgLatencyMs: 0,
      avgTokens: null,
      avgCostUsd: null,
      updatedAt: new Date().toISOString(),
    };
    this.store.upsertRoutingStat({
      ...existing,
      userAccepted: existing.userAccepted + (accepted ? 1 : 0),
      userRejected: existing.userRejected + (accepted ? 0 : 1),
      updatedAt: new Date().toISOString(),
    });
  }
}

/**
 * Detects stale memory entries (referenced files changed on disk or missing) and
 * contradictory entries (same category + overlapping topic words with opposing polarity).
 */
export function analyzeMemoryHealth(
  entries: MemoryEntry[],
  files: WorkspaceFileInfo[],
  metaById: Map<string, { source: string; fileRefs: string[]; fileHashes: Record<string, string> }>
): MemoryHealthInfo[] {
  const currentHash = new Map(files.map((f) => [f.path.replace(/\\/g, '/'), f.hash]));
  const health: MemoryHealthInfo[] = [];

  for (const entry of entries) {
    const meta = metaById.get(entry.id) ?? {
      source: entry.sourceTaskId ? `task:${entry.sourceTaskId}` : 'manual',
      fileRefs: extractFileRefs(entry.content),
      fileHashes: {},
    };
    const staleFiles: string[] = [];
    for (const ref of meta.fileRefs) {
      const normalized = ref.replace(/\\/g, '/');
      const liveHash = currentHash.get(normalized);
      const savedHash = meta.fileHashes[normalized];
      if (savedHash && (!liveHash || liveHash !== savedHash)) {
        staleFiles.push(normalized);
      }
    }

    const contradictionIds: string[] = [];
    const tokensA = topicTokens(`${entry.title} ${entry.content}`);
    const negA = /\b(never|do not|don't|avoid|deprecated|remove|disable|reject)\b/i.test(entry.content);
    for (const other of entries) {
      if (other.id === entry.id || other.category !== entry.category) continue;
      const tokensB = topicTokens(`${other.title} ${other.content}`);
      const shared = tokensA.filter((t) => tokensB.includes(t));
      const negB = /\b(never|do not|don't|avoid|deprecated|remove|disable|reject)\b/i.test(other.content);
      if (shared.length >= 2 && negA !== negB) {
        contradictionIds.push(other.id);
      }
    }

    health.push({
      entryId: entry.id,
      stale: staleFiles.length > 0,
      staleFiles,
      contradictionIds,
      source: meta.source,
      fileRefs: meta.fileRefs,
    });
  }

  return health;
}

function extractFileRefs(text: string): string[] {
  const matches = text.match(/[A-Za-z0-9_./\\-]+\.(?:ts|tsx|js|jsx|py|go|rs|json|md|css|yml)/g) ?? [];
  return Array.from(new Set(matches.map((m) => m.replace(/\\/g, '/')))).slice(0, 8);
}

function topicTokens(text: string): string[] {
  return Array.from(
    new Set(
      text
        .toLowerCase()
        .split(/[^a-z0-9_]+/)
        .filter((w) => w.length >= 4 && !['with', 'that', 'this', 'from', 'have', 'never', 'avoid', 'always', 'should'].includes(w))
    )
  );
}
