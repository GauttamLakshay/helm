import crypto from 'node:crypto';
import type {
  BudgetReservation,
  CostClassification,
  ProviderId,
  TokenTelemetrySource,
} from '../shared/types';
import { estimateCostUsd } from '../shared/pricing';

export interface BudgetStore {
  insertReservation(r: BudgetReservation): void;
  updateReservation(r: BudgetReservation): void;
  listReservations(projectId: string): BudgetReservation[];
  getProjectTokenSpend(projectId: string): number;
  getProviderTokenSpend(projectId: string, providerId: ProviderId): number;
  getProviderTokenLimit(providerId: ProviderId): number | null;
}

/**
 * Unified two-phase Budget Manager:
 *   1. reserve() estimated tokens/USD BEFORE calling an AI.
 *   2. reconcile() with actual provider-reported usage (or explicit estimation / unavailable tags).
 * Never fabricates costs for subscription or local providers.
 */
export class BudgetManager {
  constructor(private readonly store: BudgetStore) {}

  classifyCost(
    providerId: ProviderId,
    reportedCostUsd: number | null,
    estimatedCostUsd: number | null
  ): CostClassification {
    if (reportedCostUsd !== null) return 'actual_api_charge';
    if (providerId === 'codex' || providerId === 'claude-agent') {
      return estimatedCostUsd !== null ? 'estimated_api_charge' : 'subscription_unavailable';
    }
    if (providerId === 'local-openai' || providerId === 'antigravity') {
      return estimatedCostUsd !== null ? 'estimated_api_charge' : 'unavailable';
    }
    return estimatedCostUsd !== null ? 'estimated_api_charge' : 'unavailable';
  }

  checkAndReserve(params: {
    projectId: string;
    taskId: string;
    providerId: ProviderId;
    model: string;
    projectBudgetTokens: number;
    projectBudgetUsd: number;
    taskTokenBudget?: number;
    estimatedInputTokens: number;
    estimatedOutputTokens: number;
    currentProjectUsdUsed?: number | null;
  }): { allowed: boolean; reason?: string; reservation?: BudgetReservation } {
    const reserveTokens = Math.max(100, params.estimatedInputTokens + params.estimatedOutputTokens);
    const estUsd = estimateCostUsd(params.providerId, params.model, {
      inputTokens: params.estimatedInputTokens,
      outputTokens: params.estimatedOutputTokens,
    });

    if (params.taskTokenBudget && reserveTokens > params.taskTokenBudget) {
      return {
        allowed: false,
        reason: `Estimated task usage (${reserveTokens.toLocaleString()} tok) exceeds per-task budget (${params.taskTokenBudget.toLocaleString()} tok).`,
      };
    }

    const activeReservations = this.store
      .listReservations(params.projectId)
      .filter((r) => r.status === 'reserved');
    const reservedProjectTokens = activeReservations.reduce((s, r) => s + r.reservedTokens, 0);
    const usedProjectTokens = this.store.getProjectTokenSpend(params.projectId);

    if (params.projectBudgetTokens > 0 && usedProjectTokens + reservedProjectTokens + reserveTokens > params.projectBudgetTokens) {
      return {
        allowed: false,
        reason: `Project token budget would be exceeded (used ${usedProjectTokens.toLocaleString()} + reserved ${reservedProjectTokens.toLocaleString()} + task ${reserveTokens.toLocaleString()} > ${params.projectBudgetTokens.toLocaleString()}).`,
      };
    }

    const providerLimit = this.store.getProviderTokenLimit(params.providerId);
    if (providerLimit && providerLimit > 0) {
      const usedProv = this.store.getProviderTokenSpend(params.projectId, params.providerId);
      const reservedProv = activeReservations
        .filter((r) => r.providerId === params.providerId)
        .reduce((s, r) => s + r.reservedTokens, 0);
      if (usedProv + reservedProv + reserveTokens > providerLimit) {
        return {
          allowed: false,
          reason: `Provider limit for ${params.providerId} (${providerLimit.toLocaleString()} tok) would be exceeded.`,
        };
      }
    }

    if (
      params.projectBudgetUsd > 0 &&
      estUsd !== null &&
      typeof params.currentProjectUsdUsed === 'number' &&
      params.currentProjectUsdUsed + estUsd > params.projectBudgetUsd
    ) {
      return {
        allowed: false,
        reason: `Estimated cost ($${estUsd.toFixed(4)}) would exceed project USD budget ($${params.projectBudgetUsd.toFixed(2)}).`,
      };
    }

    const reservation: BudgetReservation = {
      id: `res_${crypto.randomBytes(5).toString('hex')}`,
      projectId: params.projectId,
      taskId: params.taskId,
      providerId: params.providerId,
      reservedTokens: reserveTokens,
      reservedUsd: estUsd,
      actualTokens: null,
      actualUsd: null,
      tokenSource: 'locally_estimated',
      costClass: this.classifyCost(params.providerId, null, estUsd),
      status: 'reserved',
      createdAt: new Date().toISOString(),
      reconciledAt: null,
    };
    this.store.insertReservation(reservation);
    return { allowed: true, reservation };
  }

  reconcile(
    reservation: BudgetReservation | undefined,
    actual: {
      usageAvailable: boolean;
      inputTokens: number | null;
      outputTokens: number | null;
      reportedCostUsd: number | null;
      estimatedCostUsd: number | null;
      tokenSource?: TokenTelemetrySource;
    }
  ): BudgetReservation | null {
    if (!reservation) return null;
    const totalTokens =
      actual.usageAvailable && actual.inputTokens !== null && actual.outputTokens !== null
        ? actual.inputTokens + actual.outputTokens
        : null;
    const tokenSource: TokenTelemetrySource = actual.tokenSource
      ? actual.tokenSource
      : totalTokens !== null
        ? 'provider_reported'
        : 'unavailable';

    const updated: BudgetReservation = {
      ...reservation,
      actualTokens: totalTokens,
      actualUsd: actual.reportedCostUsd ?? actual.estimatedCostUsd,
      tokenSource,
      costClass: this.classifyCost(reservation.providerId, actual.reportedCostUsd, actual.estimatedCostUsd),
      status: 'reconciled',
      reconciledAt: new Date().toISOString(),
    };
    this.store.updateReservation(updated);
    return updated;
  }

  release(reservation: BudgetReservation | undefined): void {
    if (!reservation) return;
    this.store.updateReservation({
      ...reservation,
      status: 'released',
      reconciledAt: new Date().toISOString(),
    });
  }
}
