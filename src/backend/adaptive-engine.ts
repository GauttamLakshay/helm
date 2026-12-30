import type {
  AgentConfig,
  CollaborationMode,
  CompiledContextPacket,
  DelegationDecision,
  TaskCategory,
} from '../shared/types';
import { estimateCostUsd } from '../shared/pricing';
import { AdaptiveModelRouter } from './router';

export function classifyTaskCategory(objective: string): TaskCategory {
  const lower = objective.toLowerCase();
  if (/\b(architect|architecture|design system|refactor plan|rfc|blueprint|schema|system design|decompose)\b/.test(lower)) return 'architecture';
  if (/\b(review|audit|inspect diff|security check|code review|vulnerability|hardening)\b/.test(lower)) return 'code_review';
  if (/\b(debug|root cause|crash|stack trace|exception|bug|broken|regression|failing)\b/.test(lower)) return 'debugging';
  if (/\b(test|unit test|integration test|spec|coverage|qa|assert|benchmark)\b/.test(lower)) return 'testing';
  if (/\b(ui|ux|css|layout|responsive|component|styling|theme|design|glass)\b/.test(lower)) return 'ui_design';
  if (/\b(research|investigate|compare|evaluate|explore|survey|docs lookup)\b/.test(lower)) return 'research';
  if (/\b(readme|document|docs|comment|guide|changelog)\b/.test(lower)) return 'documentation';
  if (/\b(plan|planning)\b/.test(lower)) return 'architecture';
  return 'implementation';
}

export function scoreTaskComplexity(objective: string, packet?: CompiledContextPacket): {
  score: number;
  factors: string[];
} {
  let score = 20;
  const factors: string[] = [];
  const lower = objective.toLowerCase();
  const wordCount = objective.trim().split(/\s+/).length;

  if (wordCount > 25) {
    score += 14;
    factors.push('Long multi-clause objective');
  } else if (wordCount <= 8) {
    score -= 8;
    factors.push('Short focused objective');
  }

  if (/\b(security|auth|encrypt|dpapi|payment|migration|database|concurrency|deadlock|worktree)\b/.test(lower)) {
    score += 24;
    factors.push('High-risk domain (security/data/concurrency)');
  }
  if (/\b(refactor|architecture|across|multi-|end-to-end|orchestrat|migrate|all files)\b/.test(lower)) {
    score += 18;
    factors.push('Cross-cutting architectural scope');
  }
  if (/\b(typo|rename|comment|format|one line|simple|minor|tweak|copy)\b/.test(lower)) {
    score -= 18;
    factors.push('Low-risk localized change');
  }

  if (packet) {
    const distinctFiles = new Set(packet.slices.filter((s) => s.kind !== 'memory').map((s) => s.path)).size;
    if (distinctFiles >= 5) {
      score += 16;
      factors.push(`Spans ${distinctFiles} files/slices`);
    } else if (distinctFiles <= 1) {
      score -= 8;
      factors.push('Single-file scope');
    }
    if (packet.compiledTokensEst > 4000) {
      score += 10;
      factors.push('Large context footprint');
    }
  }

  return { score: Math.max(5, Math.min(100, Math.round(score))), factors };
}

export interface EvaluateDelegationInput {
  objective: string;
  requestedMode: CollaborationMode;
  agents: AgentConfig[];
  packet?: CompiledContextPacket;
  remainingBudgetTokens: number;
  remainingBudgetUsd: number | null;
  hasCachedResult: boolean;
  freshMemoryHits: number;
  previousVerificationFailed?: boolean;
  currentTier?: 'economy' | 'standard' | 'strong';
}

/**
 * Deterministic Adaptive Collaboration Engine.
 * Evaluates complexity, benefit vs transfer overhead, cache/memory freshness,
 * budget, and rework risk BEFORE making any extra paid AI call.
 */
export class AdaptiveCollaborationEngine {
  constructor(private readonly router: AdaptiveModelRouter) {}

  evaluate(input: EvaluateDelegationInput): DelegationDecision {
    const category = classifyTaskCategory(input.objective);
    const { score: complexityScore, factors } = scoreTaskComplexity(input.objective, input.packet);

    const enabled = input.agents.filter((a) => a.enabled);
    const transferOverheadScore = Math.min(
      100,
      Math.round(((input.packet?.compiledTokensEst ?? 600) / 8000) * 65 + 12)
    );

    if (input.hasCachedResult && input.requestedMode !== 'maximum_quality' && !input.previousVerificationFailed) {
      return {
        action: 'skip_cached',
        shouldCallPeer: false,
        recommendedMode: 'solo_smart',
        category,
        complexityScore,
        expectedBenefitScore: 0,
        transferOverheadScore,
        reworkRiskScore: 5,
        selectedProviderId: null,
        selectedModel: null,
        reason: 'Identical task fingerprint and file hashes already have a verified cached result.',
        factors: [...factors, 'Exact cached task hit'],
        overridable: true,
      };
    }

    const estNeededTokens = (input.packet?.compiledTokensEst ?? 1200) + 1000;
    if (input.remainingBudgetTokens > 0 && input.remainingBudgetTokens < estNeededTokens) {
      return {
        action: 'deny_budget',
        shouldCallPeer: false,
        recommendedMode: 'economy',
        category,
        complexityScore,
        expectedBenefitScore: 0,
        transferOverheadScore,
        reworkRiskScore: complexityScore,
        selectedProviderId: null,
        selectedModel: null,
        reason: `Remaining project token budget (${input.remainingBudgetTokens.toLocaleString()}) is below the estimated call cost (${estNeededTokens.toLocaleString()}).`,
        factors: [...factors, 'Budget guard triggered'],
        overridable: true,
      };
    }

    const reworkRiskScore = Math.min(
      100,
      Math.max(10, Math.round(complexityScore * 0.85 - input.freshMemoryHits * 5 + (input.previousVerificationFailed ? 30 : 0)))
    );

    // Choose recommended mode when user picked `auto`.
    const recommendedMode: Exclude<CollaborationMode, 'auto'> =
      input.requestedMode !== 'auto'
        ? input.requestedMode
        : complexityScore < 32
          ? 'solo_smart'
          : complexityScore < 52
            ? 'economy'
            : complexityScore < 72
              ? 'balanced'
              : complexityScore < 88
                ? 'expert_review'
                : 'maximum_quality';

    const ranked = this.router.rankCandidates(enabled, category, recommendedMode);
    const chosen = ranked[0]?.agent ?? enabled[0] ?? null;

    // Escalation path after measurable verification failure on a weaker/inexpensive model.
    if (input.previousVerificationFailed) {
      const stronger = this.pickStrongerAgent(enabled, input.currentTier ?? 'economy');
      return {
        action: 'escalate',
        shouldCallPeer: Boolean(stronger),
        recommendedMode: 'expert_review',
        category,
        complexityScore,
        expectedBenefitScore: 86,
        transferOverheadScore,
        reworkRiskScore,
        selectedProviderId: stronger?.providerId ?? chosen?.providerId ?? null,
        selectedModel: stronger?.model ?? chosen?.model ?? null,
        reason: 'Previous verification failed; escalating to a stronger available model with diff and error evidence.',
        factors: [...factors, 'Verification failure triggered escalation'],
        overridable: true,
      };
    }

    // Marginal benefit of a second peer AI call.
    const expectedBenefitScore = Math.max(
      0,
      Math.min(
        100,
        Math.round(
          complexityScore * 0.8 +
            reworkRiskScore * 0.35 -
            transferOverheadScore * 0.3 -
            input.freshMemoryHits * 6
        )
      )
    );

    // Solo Smart mode or low-benefit simple tasks avoid redundant multi-agent calls!
    const soloForced = recommendedMode === 'solo_smart';
    const benefitTooLow =
      enabled.length < 2 ||
      (recommendedMode === 'economy' && complexityScore < 50) ||
      (input.requestedMode === 'auto' && expectedBenefitScore < 38);

    if (soloForced || benefitTooLow) {
      return {
        action: 'solo',
        shouldCallPeer: false,
        recommendedMode,
        category,
        complexityScore,
        expectedBenefitScore,
        transferOverheadScore,
        reworkRiskScore,
        selectedProviderId: chosen?.providerId ?? null,
        selectedModel: chosen?.model ?? null,
        reason: soloForced
          ? 'Solo Smart mode selected — avoiding unnecessary multi-agent delegation.'
          : enabled.length < 2
            ? 'Only one enabled agent is configured; executing directly without delegation.'
            : `Task complexity (${complexityScore}/100) and expected marginal benefit (${expectedBenefitScore}/100) do not justify an extra AI call over transfer overhead (${transferOverheadScore}/100).`,
        factors: [...factors, `Fresh memory hits: ${input.freshMemoryHits}`],
        overridable: true,
      };
    }

    // Extra USD affordability check.
    if (chosen && input.remainingBudgetUsd !== null && input.remainingBudgetUsd >= 0) {
      const estUsd = estimateCostUsd(chosen.providerId, chosen.model, {
        inputTokens: estNeededTokens,
        outputTokens: Math.min(1200, chosen.maxOutputTokens),
      });
      if (estUsd !== null && estUsd > input.remainingBudgetUsd) {
        return {
          action: 'deny_budget',
          shouldCallPeer: false,
          recommendedMode: 'economy',
          category,
          complexityScore,
          expectedBenefitScore,
          transferOverheadScore,
          reworkRiskScore,
          selectedProviderId: null,
          selectedModel: null,
          reason: `Estimated delegation cost ($${estUsd.toFixed(4)}) exceeds remaining USD budget ($${input.remainingBudgetUsd.toFixed(4)}).`,
          factors: [...factors, 'USD budget limit reached'],
          overridable: true,
        };
      }
    }

    return {
      action: 'delegate',
      shouldCallPeer: true,
      recommendedMode,
      category,
      complexityScore,
      expectedBenefitScore,
      transferOverheadScore,
      reworkRiskScore,
      selectedProviderId: chosen?.providerId ?? null,
      selectedModel: chosen?.model ?? null,
      reason: `Expected benefit (${expectedBenefitScore}/100) exceeds transfer overhead (${transferOverheadScore}/100) for ${category.replace('_', ' ')} task (complexity ${complexityScore}/100); routing to ${chosen?.name ?? 'best available agent'}.`,
      factors: [...factors, `Mode: ${recommendedMode}`, `Fresh memory hits: ${input.freshMemoryHits}`],
      overridable: true,
    };
  }

  private pickStrongerAgent(agents: AgentConfig[], currentTier: 'economy' | 'standard' | 'strong'): AgentConfig | null {
    const scoreTier = (a: AgentConfig) => {
      if (/opus|gpt-5|o3|gemini-2\.5-pro/i.test(a.model)) return 3;
      if (/sonnet|gpt-4\.1(?!-mini)|codex/i.test(a.model)) return 2;
      return 1;
    };
    const minScore = currentTier === 'economy' ? 2 : 3;
    const upgraded = agents
      .filter((a) => scoreTier(a) >= minScore)
      .sort((a, b) => scoreTier(b) - scoreTier(a));
    return upgraded[0] ?? agents.sort((a, b) => scoreTier(b) - scoreTier(a))[0] ?? null;
  }
}
