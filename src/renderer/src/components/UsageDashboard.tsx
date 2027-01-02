import { DeviceUsage } from './Toolbox';
import React from 'react';
import { ThumbsUp, ThumbsDown } from 'lucide-react';
import type { BudgetReservation, ProviderId, RoutingStatRecord, TaskCategory, UsageSummary } from '@shared/types';
import { PROVIDER_BY_ID } from '@shared/providers';
import { formatTokens, formatUsd } from '../lib/format';

interface UsageDashboardProps {
  usage: UsageSummary;
  reservations?: BudgetReservation[];
  routingStats?: RoutingStatRecord[];
  onFeedback?: (providerId: ProviderId, model: string, category: TaskCategory, accepted: boolean) => Promise<void>;
}

export const UsageDashboard: React.FC<UsageDashboardProps> = ({
  usage,
  reservations = [],
  routingStats = [],
  onFeedback,
}) => {
  const totalTok = usage.totalInputTokens + usage.totalOutputTokens;
  const budgetPct = usage.budgetTokens > 0 ? Math.min(100, Math.round((totalTok / usage.budgetTokens) * 100)) : 0;
  const maxAgentTokens = Math.max(1, ...usage.byAgent.map((a) => (a.inputTokens ?? 0) + (a.outputTokens ?? 0)));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
      {(usage.hasSimulatedUsage || usage.hasUnavailableUsage) && (
        <div style={{ fontSize: 12, color: 'var(--ink-secondary)', padding: '9px 13px', borderRadius: 8, background: 'rgba(229,169,60,0.07)', border: '1px solid rgba(229,169,60,0.2)' }}>
          {usage.hasSimulatedUsage && 'Mock simulator records are labeled simulated. '}
          {usage.hasUnavailableUsage && 'Providers without token or cost telemetry display Unavailable.'}
        </div>
      )}

      <DeviceUsage/>
      <div className="kpi-strip">
        <div className="kpi-cell">
          <div className="eyebrow">Input tokens</div>
          <div className="kpi-value">{formatTokens(usage.totalInputTokens)}</div>
          <div style={{ fontSize: 11, color: 'var(--ink-faint)', marginTop: 4 }}>
            Cached read: {formatTokens(usage.totalCachedInputTokens)}
          </div>
        </div>

        <div className="kpi-cell">
          <div className="eyebrow">Output tokens</div>
          <div className="kpi-value">{formatTokens(usage.totalOutputTokens)}</div>
          <div style={{ fontSize: 11, color: 'var(--ink-faint)', marginTop: 4 }}>
            Reasoning: {formatTokens(usage.totalReasoningTokens)}
          </div>
        </div>

        <div className="kpi-cell">
          <div className="eyebrow">Reported cost</div>
          <div className="kpi-value" style={{ fontSize: 21, color: usage.reportedCostUsd !== null ? 'var(--ink-primary)' : 'var(--ink-muted)' }}>
            {formatUsd(usage.reportedCostUsd)}
          </div>
          <div style={{ fontSize: 11, color: 'var(--ink-faint)', marginTop: 4 }}>
            Returned by SDK
          </div>
        </div>

        <div className="kpi-cell">
          <div className="eyebrow">Estimated cost</div>
          <div className="kpi-value" style={{ fontSize: 21, color: usage.estimatedCostUsd !== null ? 'var(--ink-primary)' : 'var(--ink-muted)' }}>
            {formatUsd(usage.estimatedCostUsd)}
          </div>
          <div style={{ fontSize: 11, color: 'var(--ink-faint)', marginTop: 4 }}>
            Reference rates only
          </div>
        </div>
      </div>

      {/* Budget & Baseline comparison */}
      <div className="grid-2" style={{ gap: 16 }}>
        <div className="surface">
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 10 }}>
            <span style={{ fontSize: 12.5, fontWeight: 600 }}>Budget remaining</span>
            <span className="mono" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>{budgetPct}% used</span>
          </div>
          <div className="progress-track" style={{ marginBottom: 10 }}>
            <div className="progress-fill" style={{ width: `${budgetPct}%`, background: budgetPct > 85 ? 'var(--status-err)' : '#d4d4d4' }} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--ink-secondary)' }}>
            <span className="mono">{formatTokens(usage.tokensRemaining)} tok left</span>
            <span>{usage.completedTasks} completed · {usage.failedTasks} failed</span>
          </div>
          <div style={{ fontSize: 11, color: 'var(--ink-faint)', marginTop: 6 }}>
            USD remaining: {formatUsd(usage.budgetUsdRemaining)} of ${usage.budgetUsd.toFixed(2)}
          </div>
        </div>

        <div className="surface">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <span style={{ fontSize: 12.5, fontWeight: 600 }}>Context vs naive baseline</span>
            {usage.efficiencyRatioPct !== null && (
              <span className="tag tag-ok mono">-{usage.efficiencyRatioPct}%</span>
            )}
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 5 }}>
            <span style={{ color: 'var(--ink-secondary)' }}>Context sent (est)</span>
            <span className="mono">{formatTokens(usage.totalContextTokensEst)}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 8 }}>
            <span style={{ color: 'var(--ink-secondary)' }}>Full-file baseline (est)</span>
            <span className="mono" style={{ color: 'var(--ink-muted)' }}>{formatTokens(usage.baselineEstimatedTokens)}</span>
          </div>
          <div style={{ fontSize: 11, color: 'var(--ink-faint)' }}>
            Analytical baseline comparison; actual savings vary by repository and task.
          </div>
        </div>
      </div>

      {/* Provider breakdown */}
      <div>
        <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 10 }}>By provider</div>
        <div className="surface-flush">
          {usage.byProvider.length === 0 ? (
            <div style={{ padding: 16, color: 'var(--ink-faint)', fontSize: 12 }}>No requests recorded yet.</div>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Provider</th>
                  <th>Requests</th>
                  <th>Input</th>
                  <th>Output</th>
                  <th>Cached</th>
                  <th>Reported</th>
                  <th>Estimated</th>
                </tr>
              </thead>
              <tbody>
                {usage.byProvider.map((p) => (
                  <tr key={p.providerId}>
                    <td>
                      <span style={{ fontWeight: 500 }}>{PROVIDER_BY_ID[p.providerId]?.name ?? p.providerId}</span>
                      {p.simulated && <span className="tag" style={{ marginLeft: 7 }}>simulated</span>}
                    </td>
                    <td className="mono" style={{ color: 'var(--ink-secondary)' }}>{p.requests}</td>
                    <td className="mono">{formatTokens(p.inputTokens)}</td>
                    <td className="mono">{formatTokens(p.outputTokens)}</td>
                    <td className="mono" style={{ color: 'var(--ink-secondary)' }}>{formatTokens(p.cachedTokens)}</td>
                    <td className="mono" style={{ color: p.reportedCostUsd !== null ? 'var(--ink-primary)' : 'var(--ink-faint)' }}>
                      {formatUsd(p.reportedCostUsd)}
                    </td>
                    <td className="mono" style={{ color: p.estimatedCostUsd !== null ? 'var(--ink-secondary)' : 'var(--ink-faint)' }}>
                      {formatUsd(p.estimatedCostUsd)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Agent breakdown */}
      <div>
        <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 10 }}>By agent</div>
        <div className="surface">
          {usage.byAgent.length === 0 ? (
            <div style={{ color: 'var(--ink-faint)', fontSize: 12 }}>No agent runs recorded yet.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {usage.byAgent.map((a) => {
                const total = (a.inputTokens ?? 0) + (a.outputTokens ?? 0);
                const barPct = a.usageAvailable ? Math.max(3, Math.round((total / maxAgentTokens) * 100)) : 0;
                return (
                  <div key={a.agentId}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 6 }}>
                      <span>
                        <span style={{ fontWeight: 500 }}>{a.agentName}</span>{' '}
                        <span className="mono" style={{ color: 'var(--ink-faint)', fontSize: 11 }}>{a.model}</span>
                        {a.simulated && <span className="tag" style={{ marginLeft: 7 }}>simulated</span>}
                      </span>
                      <span className="mono" style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>
                        {a.usageAvailable ? `${formatTokens(a.inputTokens)} in · ${formatTokens(a.outputTokens)} out` : 'Unavailable'}
                        {' · '}
                        {a.reportedCostUsd !== null ? formatUsd(a.reportedCostUsd) : `est ${formatUsd(a.estimatedCostUsd)}`}
                      </span>
                    </div>
                    <div className="progress-track">
                      <div className="progress-fill" style={{ width: `${barPct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Budget Reservations & Reconciliation */}
      {reservations.length > 0 && (
        <div>
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 10 }}>Budget reservations &amp; reconciliation</div>
          <div className="surface-flush">
            <table className="table">
              <thead>
                <tr>
                  <th>Provider</th>
                  <th>Reserved</th>
                  <th>Actual</th>
                  <th>Token source</th>
                  <th>Cost class</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {reservations.slice(0, 12).map((r) => (
                  <tr key={r.id}>
                    <td className="mono">{r.providerId}</td>
                    <td className="mono">{formatTokens(r.reservedTokens)}</td>
                    <td className="mono">{formatTokens(r.actualTokens)}</td>
                    <td className="mono" style={{ color: 'var(--ink-muted)' }}>{r.tokenSource.replace('_', ' ')}</td>
                    <td className="mono" style={{ color: 'var(--ink-muted)' }}>{r.costClass.replace(/_/g, ' ')}</td>
                    <td><span className={`tag ${r.status === 'reconciled' ? 'tag-ok' : r.status === 'reserved' ? 'tag-warn' : ''}`}>{r.status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Adaptive Model Router Empirical Leaderboard */}
      {routingStats.length > 0 && (
        <div>
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 10 }}>Adaptive model router (empirical history)</div>
          <div className="surface-flush">
            <table className="table">
              <thead>
                <tr>
                  <th>Model</th>
                  <th>Category</th>
                  <th>Success</th>
                  <th>Avg tok</th>
                  <th>Avg latency</th>
                  <th>Feedback</th>
                </tr>
              </thead>
              <tbody>
                {routingStats.slice(0, 12).map((s) => (
                  <tr key={`${s.providerId}:${s.model}:${s.category}`}>
                    <td>
                      <span style={{ fontWeight: 500 }}>{s.providerId}</span>{' '}
                      <span className="mono" style={{ color: 'var(--ink-faint)', fontSize: 11 }}>{s.model}</span>
                    </td>
                    <td><span className="tag">{s.category.replace('_', ' ')}</span></td>
                    <td className="mono">{s.successes}/{s.attempts} ({Math.round((s.successes / Math.max(1, s.attempts)) * 100)}%)</td>
                    <td className="mono">{formatTokens(s.avgTokens)}</td>
                    <td className="mono" style={{ color: 'var(--ink-muted)' }}>{s.avgLatencyMs}ms</td>
                    <td>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                        <span className="mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                          +{s.userAccepted}/-{s.userRejected}
                        </span>
                        {onFeedback && (
                          <>
                            <button className="btn-icon" title="Accept quality" onClick={() => onFeedback(s.providerId, s.model, s.category, true)}>
                              <ThumbsUp size={11} />
                            </button>
                            <button className="btn-icon" title="Reject quality" onClick={() => onFeedback(s.providerId, s.model, s.category, false)}>
                              <ThumbsDown size={11} />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
