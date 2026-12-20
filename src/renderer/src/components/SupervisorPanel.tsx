import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  CheckCircle2,
  Eye,
  Film,
  FlaskConical,
  Send,
  ShieldCheck,
} from 'lucide-react';
import type {
  AgentConfig,
  ContextLevel,
  SupervisorMode,
  SupervisorReport,
  SupervisorStateSnapshot,
} from '@shared/types';
import { formatTokens, formatUsd } from '../lib/format';

interface SupervisorPanelProps {
  agents: AgentConfig[];
  state: SupervisorStateSnapshot | null;
  onConfigure: (patch: {
    supervisorAgentId?: string | null;
    supervisorMode?: SupervisorMode;
    maxSupervisorRounds?: number;
  }) => Promise<void>;
  onReview: (contextLevel: ContextLevel, force: boolean) => Promise<void>;
  onSendMessage: (message: string, contextLevel: ContextLevel) => Promise<void>;
  onDeliverToHead: (reportId: string) => Promise<void>;
  onScanArtifacts: () => Promise<void>;
  onRunComparison: () => Promise<void>;
}

const MODE_OPTIONS: Array<{ value: SupervisorMode; label: string }> = [
  { value: 'off', label: 'Off' },
  { value: 'on_demand', label: 'On Demand' },
  { value: 'exception_only', label: 'Exception Only' },
  { value: 'milestone', label: 'Milestone Review' },
];

const QUICK_QUESTIONS = [
  'What is every connected agent currently doing?',
  'What has changed since my last review?',
  'Which changes require the Head AI attention?',
  'Prepare a compact correction prompt for the responsible agent.',
];

export const SupervisorPanel: React.FC<SupervisorPanelProps> = ({
  agents,
  state,
  onConfigure,
  onReview,
  onSendMessage,
  onDeliverToHead,
  onScanArtifacts,
  onRunComparison,
}) => {
  const [draft, setDraft] = useState('');
  const [level, setLevel] = useState<ContextLevel>(2);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  const headAgent = agents.find((a) => a.id === state?.headAgentId) ?? null;
  const supAgentId = state?.supervisorAgentId ?? '';
  const supAgent = agents.find((a) => a.id === supAgentId) ?? null;
  const mode = state?.supervisorMode ?? 'exception_only';
  const messages = state?.messages ?? [];
  const reports = state?.reports ?? [];
  const latestReport = reports[0] ?? null;
  const latestComp = state?.comparisons[0] ?? null;

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  const runAction = async (label: string, fn: () => Promise<void>) => {
    setError(null);
    setBusy(label);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleSend = async (text?: string) => {
    const msg = (text ?? draft).trim();
    if (!msg || busy) return;
    if (!text) setDraft('');
    await runAction('chat', () => onSendMessage(msg, level));
  };

  const renderReportCard = (r: SupervisorReport) => {
    const tone =
      r.status === 'attention_needed'
        ? 'var(--status-warn)'
        : r.status === 'clean'
          ? 'var(--status-ok)'
          : 'var(--ink-muted)';
    return (
      <div key={r.id} className="sup-card">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600 }}>
            <span className="status-dot" style={{ background: tone }} />
            <span>{r.status.replace('_', ' ')}</span>
            <span className="mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)', fontWeight: 400 }}>
              L{r.contextLevel} · {r.trigger}
            </span>
            {r.simulated && (
              <span className="tag" style={{ fontSize: 9.5, padding: '1px 5px' }}>
                Simulated
              </span>
            )}
          </div>
          {!r.sentToHead && r.status === 'attention_needed' && (
            <button
              className="btn btn-sm"
              style={{ height: 22, fontSize: 10.5 }}
              disabled={Boolean(busy)}
              onClick={() => void runAction('deliver', () => onDeliverToHead(r.id))}
            >
              <Send size={10} /> Send to Head
            </button>
          )}
          {r.sentToHead && (
            <span className="mono" style={{ fontSize: 10, color: 'var(--status-ok)' }}>
              Sent to Head
            </span>
          )}
        </div>
        <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)', marginTop: 6, lineHeight: 1.45 }}>
          {r.verificationSummary}
        </div>
        {r.confirmedProblems.length > 0 && (
          <div style={{ marginTop: 6, fontSize: 11.5, color: '#ecc06c' }}>
            <AlertTriangle size={11} style={{ verticalAlign: 'middle', marginRight: 4 }} />
            <strong>Confirmed:</strong> {r.confirmedProblems.join(' · ')}
          </div>
        )}
        {r.potentialProblems.length > 0 && (
          <div style={{ marginTop: 4, fontSize: 11, color: 'var(--ink-secondary)' }}>
            <strong>Potential (inferred):</strong> {r.potentialProblems.join(' · ')}
          </div>
        )}
        <div className="mono" style={{ marginTop: 6, fontSize: 10.5, color: 'var(--ink-faint)' }}>
          {r.inputTokens !== null
            ? `${formatTokens(r.inputTokens)} in / ${formatTokens(r.outputTokens ?? 0)} out (${r.tokenSource})`
            : '0 AI tokens (deterministic / cached)'}
          {r.evidenceRefs.length > 0 ? ` · ${r.evidenceRefs.length} evidence ref(s)` : ''}
        </div>
      </div>
    );
  };

  return (
    <div className="sup-shell">
      <div className="head-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Eye size={13} color="var(--ink-secondary)" />
            <span className="eyebrow">Supervisor</span>
          </div>
          <select
            data-select="supervisor-agent"
            className="select"
            style={{ width: 'auto', minWidth: 200, height: 28, padding: '0 8px', fontSize: 12 }}
            value={supAgentId}
            onChange={(e) => void runAction('cfg', () => onConfigure({ supervisorAgentId: e.target.value || null }))}
          >
            <option value="">None (deterministic only)</option>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} — {a.providerId} ({a.model})
              </option>
            ))}
          </select>
          <select
            className="select"
            style={{ width: 'auto', height: 28, padding: '0 8px', fontSize: 12 }}
            value={mode}
            onChange={(e) => void runAction('mode', () => onConfigure({ supervisorMode: e.target.value as SupervisorMode }))}
          >
            {MODE_OPTIONS.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
          <span className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
            Head: {headAgent?.name ?? 'unset'} · {state?.specialists.length ?? 0} specialist(s)
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            className="btn btn-sm"
            disabled={Boolean(busy)}
            onClick={() => void runAction('review', () => onReview(level, false))}
            title="Run deterministic-first review (skips unchanged files via evidence cache)"
          >
            <ShieldCheck size={12} /> {busy === 'review' ? 'Reviewing…' : 'Review'}
          </button>
          <button
            className="btn btn-sm btn-ghost"
            disabled={Boolean(busy)}
            onClick={() => void runAction('artifacts', onScanArtifacts)}
            title="Discover screenshots, videos, and extract scene-change keyframes"
          >
            <Film size={12} /> Artifacts
          </button>
          <button
            className="btn btn-sm btn-ghost"
            disabled={Boolean(busy)}
            onClick={() => void runAction('cmp', onRunComparison)}
            title="Compare A (Head solo L4) vs B (Supervisor L2) vs C (Deterministic)"
          >
            <FlaskConical size={12} /> Compare
          </button>
        </div>
      </div>

      {error && (
        <div className="head-error-bar" style={{ marginTop: 10 }}>
          <AlertTriangle size={13} />
          <span>{error}</span>
        </div>
      )}

      <div className="sup-grid">
        <div className="sup-chat-col">
          <div className="head-stream" style={{ paddingTop: 12 }}>
            {messages.length === 0 ? (
              <div className="head-empty">
                <h3 style={{ margin: '0 0 6px', fontSize: 16, fontWeight: 600, color: 'var(--ink-primary)' }}>
                  Ask the Supervisor about project state
                </h3>
                <p style={{ margin: '0 0 16px', maxWidth: 440, fontSize: 12.5, color: 'var(--ink-secondary)', lineHeight: 1.5 }}>
                  Optional oversight chat. Uses hierarchical L0–L4 evidence without interrupting your Head AI session or running background polling models.
                </p>
                <div className="head-starters" style={{ maxWidth: 580 }}>
                  {QUICK_QUESTIONS.map((q) => (
                    <button
                      key={q}
                      className="head-starter-btn"
                      disabled={Boolean(busy) || !supAgent}
                      onClick={() => void handleSend(q)}
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="head-messages">
                {messages.map((m) =>
                  m.role === 'user' ? (
                    <div key={m.id} className="head-row-user">
                      <div className="head-bubble-user">{m.content}</div>
                    </div>
                  ) : (
                    <div key={m.id} className="head-row-assistant">
                      <div className="head-assistant-meta">
                        <span style={{ fontWeight: 600 }}>{agents.find((a) => a.id === m.agentId)?.name ?? 'Supervisor'}</span>
                        <span className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                          L{m.contextLevel} · {m.providerId}
                        </span>
                        {m.simulated && (
                          <span className="tag" style={{ fontSize: 10, padding: '1px 6px' }}>
                            Simulated
                          </span>
                        )}
                        <span className="mono" style={{ fontSize: 11, color: 'var(--ink-faint)', marginLeft: 'auto' }}>
                          {m.inputTokens !== null
                            ? `${formatTokens(m.inputTokens)} in · ${formatTokens(m.outputTokens ?? 0)} out (${m.tokenSource})`
                            : 'Usage unavailable'}
                          {m.reportedCostUsd !== null
                            ? ` · ${formatUsd(m.reportedCostUsd)}`
                            : m.estimatedCostUsd !== null
                              ? ` · ~${formatUsd(m.estimatedCostUsd)}`
                              : ''}
                        </span>
                      </div>
                      <div className="head-assistant-content">{m.content}</div>
                      {m.evidenceRefs.length > 0 && (
                        <div className="mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                          Evidence: {m.evidenceRefs.slice(0, 6).map((r) => `${r.kind}:${r.label}`).join(' · ')}
                        </div>
                      )}
                    </div>
                  )
                )}
                <div ref={endRef} />
              </div>
            )}
          </div>

          <div className="composer-shell">
            <textarea
              className="composer-textarea"
              style={{ minHeight: 50 }}
              placeholder={
                supAgent
                  ? `Ask ${supAgent.name} about diffs, regressions, agent progress…`
                  : 'Select a Supervisor AI above to start chatting (or use Review / Artifacts deterministically)'
              }
              value={draft}
              disabled={Boolean(busy) || !supAgent}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  void handleSend();
                }
              }}
            />
            <div className="composer-footer">
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--ink-secondary)' }}>
                Context level
                <select
                  className="inline-select"
                  value={level}
                  onChange={(e) => setLevel(Number(e.target.value) as ContextLevel)}
                >
                  <option value={0}>L0 · Status</option>
                  <option value={1}>L1 · Summary</option>
                  <option value={2}>L2 · Diff & Tests</option>
                  <option value={3}>L3 · AST & Media</option>
                  <option value={4}>L4 · Full</option>
                </select>
              </label>
              <button
                className="btn btn-primary btn-sm"
                disabled={!draft.trim() || Boolean(busy) || !supAgent}
                onClick={() => void handleSend()}
              >
                <ArrowUp size={13} /> {busy === 'chat' ? 'Inspecting…' : 'Ask'}
              </button>
            </div>
          </div>
        </div>

        <aside className="sup-rail">
          <div className="sup-section">
            <div className="eyebrow" style={{ marginBottom: 6 }}>
              Latest findings ({state?.pendingExceptionCount ?? 0} pending)
            </div>
            {latestReport ? (
              renderReportCard(latestReport)
            ) : (
              <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                No Supervisor reports yet. Default mode is <strong>Exception Only</strong> (zero AI calls on clean checks).
              </div>
            )}
          </div>

          <div className="sup-section">
            <div className="eyebrow" style={{ marginBottom: 6 }}>
              Awareness & Media ({state?.evidenceCache.filter((e) => !e.invalidated).length ?? 0} cached evidence)
            </div>
            <div className="mono" style={{ fontSize: 11, color: 'var(--ink-secondary)', display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div>Activity events: {state?.recentActivity.length ?? 0}</div>
              <div>
                Artifacts: {state?.artifacts.length ?? 0} · ffmpeg: {state?.ffmpegAvailable ? 'available' : 'unavailable'}
              </div>
              {state?.artifacts.some((a) => a.duplicateOf) && (
                <div style={{ color: 'var(--status-ok)' }}>
                  <CheckCircle2 size={10} style={{ verticalAlign: 'middle', marginRight: 3 }} />
                  {state.artifacts.filter((a) => a.duplicateOf).length} duplicate screenshot(s) deduped
                </div>
              )}
            </div>
          </div>

          {latestComp && (
            <div className="sup-section">
              <div className="eyebrow" style={{ marginBottom: 6 }}>
                A/B/C Validation {latestComp.simulated ? '(Simulated)' : '(Live)'}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                {latestComp.results.map((r) => (
                  <div key={r.strategy} className="sup-card" style={{ padding: '7px 9px' }}>
                    <div style={{ fontSize: 11.5, fontWeight: 500 }}>{r.label}</div>
                    <div className="mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)', marginTop: 2 }}>
                      Total {formatTokens(r.totalTokens)} (Head {formatTokens(r.headTokens)} · Sup {formatTokens(r.supervisorTokens)} · Spec {formatTokens(r.specialistTokens)})
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {reports.length > 1 && (
            <div className="sup-section">
              <div className="eyebrow" style={{ marginBottom: 6 }}>
                Review history
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                {reports.slice(1, 5).map(renderReportCard)}
              </div>
            </div>
          )}

          <div style={{ fontSize: 10.5, color: 'var(--ink-faint)', lineHeight: 1.45, paddingTop: 4 }}>
            {state?.nativeHistoryNote}
          </div>
        </aside>
      </div>
    </div>
  );
};
