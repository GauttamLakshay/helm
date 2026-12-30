import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  Plus,
  ShieldAlert,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  XCircle,
} from 'lucide-react';
import type {
  AgentConfig,
  CollaborationMode,
  DelegationDecision,
  HeadDelegationTrace,
  HeadStateSnapshot,
  ProviderId,
  TaskCategory,
} from '@shared/types';
import { formatTokens, formatUsd } from '../lib/format';

interface HeadChatPanelProps {
  agents: AgentConfig[];
  headState: HeadStateSnapshot | null;
  maxDelegationRounds: number;
  onChangeMaxRounds: (rounds: number) => Promise<void>;
  onSelectHeadAgent: (agentId: string) => Promise<void>;
  onSendMessage: (message: string, mode: CollaborationMode, autoVerify: boolean) => Promise<void>;
  onNewSession: () => Promise<void>;
  onAnalyze: (message: string, mode: CollaborationMode) => Promise<DelegationDecision>;
  onFeedback: (providerId: ProviderId, model: string, category: TaskCategory, accepted: boolean) => Promise<void>;
}

const MODE_LABELS: Array<{ value: CollaborationMode; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: 'solo_smart', label: 'Solo Smart' },
  { value: 'economy', label: 'Economy' },
  { value: 'balanced', label: 'Balanced' },
  { value: 'expert_review', label: 'Expert Review' },
  { value: 'maximum_quality', label: 'Max Quality' },
];

export const HeadChatPanel: React.FC<HeadChatPanelProps> = ({
  agents,
  headState,
  maxDelegationRounds,
  onChangeMaxRounds,
  onSelectHeadAgent,
  onSendMessage,
  onNewSession,
  onAnalyze,
  onFeedback,
}) => {
  const [draft, setDraft] = useState('');
  const [mode, setMode] = useState<CollaborationMode>('balanced');
  const [autoVerify, setAutoVerify] = useState(false);
  const [sending, setSending] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewDecision, setPreviewDecision] = useState<DelegationDecision | null>(null);
  const [expandedCards, setExpandedCards] = useState<Record<string, boolean>>({});
  const [feedbackSent, setFeedbackSent] = useState<Record<string, 'up' | 'down'>>({});
  const endRef = useRef<HTMLDivElement | null>(null);

  const messages = headState?.messages ?? [];
  const activeHeadId = headState?.headAgentId ?? agents.find((a) => a.enabled)?.id ?? '';
  const activeHead = agents.find((a) => a.id === activeHeadId) ?? null;
  const specialistCount = (headState?.specialists ?? agents.filter((a) => a.id !== activeHeadId)).filter((a) => a.enabled).length;

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, sending]);

  const toggleCard = (taskId: string) => {
    setExpandedCards((prev) => ({ ...prev, [taskId]: !prev[taskId] }));
  };

  const handleSend = async (customText?: string) => {
    const text = (customText ?? draft).trim();
    if (!text || sending) return;
    setError(null);
    setPreviewDecision(null);
    setSending(true);
    if (!customText) setDraft('');
    try {
      await onSendMessage(text, mode, autoVerify);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      if (!customText) setDraft(text);
    } finally {
      setSending(false);
    }
  };

  const handleSwitchHead = async (agentId: string) => {
    if (!agentId || agentId === activeHeadId || switching) return;
    setError(null);
    setSwitching(true);
    try {
      await onSelectHeadAgent(agentId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSwitching(false);
    }
  };

  const handleAnalyzeClick = async () => {
    const text = draft.trim();
    if (!text) return;
    setError(null);
    try {
      const dec = await onAnalyze(text, mode);
      setPreviewDecision(dec);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const renderDelegationCard = (d: HeadDelegationTrace) => {
    const expanded = Boolean(expandedCards[d.taskId]);
    const voted = feedbackSent[d.taskId];
    const statusColor =
      d.status === 'completed' ? 'var(--status-ok)' : d.status === 'blocked' ? 'var(--status-warn)' : 'var(--status-err)';

    return (
      <div key={d.taskId} className="head-delegation-card">
        <button className="head-delegation-head" onClick={() => toggleCard(d.taskId)}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            {expanded ? <ChevronDown size={13} color="var(--ink-muted)" /> : <ChevronRight size={13} color="var(--ink-muted)" />}
            <span className="status-dot" style={{ background: statusColor }} />
            <span style={{ fontWeight: 500, color: 'var(--ink-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {d.agentName}
            </span>
            <span className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
              {d.providerId} · {d.role}
            </span>
            {d.overrodeAdvisory && (
              <span className="tag" style={{ fontSize: 10, padding: '1px 6px' }}>
                Explicit choice
              </span>
            )}
            {d.simulated && (
              <span className="tag" style={{ fontSize: 10, padding: '1px 6px' }}>
                Simulated
              </span>
            )}
          </div>
          <span className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)', flexShrink: 0 }}>
            {d.contextTokensEst > 0 ? `~${formatTokens(d.contextTokensEst)} ctx` : d.status} · {d.durationMs}ms
          </span>
        </button>

        {expanded && (
          <div className="head-delegation-body">
            <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)', marginBottom: 6 }}>
              <span style={{ color: 'var(--ink-muted)' }}>Task:</span> {d.objective}
            </div>
            <div style={{ fontSize: 12, color: 'var(--ink-primary)', whiteSpace: 'pre-wrap', lineHeight: 1.5, marginBottom: 8 }}>
              {d.summary}
            </div>
            {d.advisoryReason && (
              <div style={{ fontSize: 11, color: 'var(--ink-muted)', marginBottom: 8 }}>
                Router advice: {d.advisoryAction} ({d.advisoryProviderId ?? 'solo'}) — {d.advisoryReason}
              </div>
            )}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <span className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                {d.inputTokens !== null
                  ? `In ${formatTokens(d.inputTokens)} / Out ${formatTokens(d.outputTokens ?? 0)} (${d.tokenSource ?? (d.simulated ? 'locally_estimated' : 'provider_reported')})`
                  : 'Usage unavailable'}
                {d.reportedCostUsd !== null
                  ? ` · ${formatUsd(d.reportedCostUsd)} reported`
                  : d.estimatedCostUsd !== null
                    ? ` · ~${formatUsd(d.estimatedCostUsd)} est`
                    : ''}
              </span>
              {d.status === 'completed' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <button
                    className="btn-icon"
                    title="Accept output (trains local router)"
                    disabled={Boolean(voted)}
                    onClick={async () => {
                      await onFeedback(d.providerId, d.model, d.category, true);
                      setFeedbackSent((prev) => ({ ...prev, [d.taskId]: 'up' }));
                    }}
                  >
                    <ThumbsUp size={12} color={voted === 'up' ? 'var(--status-ok)' : 'var(--ink-muted)'} />
                  </button>
                  <button
                    className="btn-icon"
                    title="Reject output (trains local router)"
                    disabled={Boolean(voted)}
                    onClick={async () => {
                      await onFeedback(d.providerId, d.model, d.category, false);
                      setFeedbackSent((prev) => ({ ...prev, [d.taskId]: 'down' }));
                    }}
                  >
                    <ThumbsDown size={12} color={voted === 'down' ? 'var(--status-err)' : 'var(--ink-muted)'} />
                  </button>
                </div>
              )}
            </div>
            {(d.branchName || (d.changedFiles && d.changedFiles.length > 0) || (d.outOfScopeFiles && d.outOfScopeFiles.length > 0)) && (
              <div className="mono" style={{ fontSize: 11, color: 'var(--ink-secondary)', marginTop: 6 }}>
                {d.branchName && <div>Branch: {d.branchName}</div>}
                {d.changedFiles && d.changedFiles.length > 0 && <div>Changed: {d.changedFiles.join(', ')}</div>}
                {d.outOfScopeFiles && d.outOfScopeFiles.length > 0 && (
                  <div style={{ color: 'var(--status-warn)' }}>Out of scope: {d.outOfScopeFiles.join(', ')}</div>
                )}
              </div>
            )}
            {d.diffSummary && (
              <pre
                className="mono"
                style={{
                  margin: '8px 0 0',
                  padding: '8px 10px',
                  borderRadius: 6,
                  background: 'var(--bg-code)',
                  border: '1px solid var(--border-subtle)',
                  fontSize: 11,
                  overflowX: 'auto',
                  maxHeight: 180,
                }}
              >
                {d.diffSummary}
              </pre>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="head-shell">
      <div className="head-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Cpu size={13} color="var(--ink-secondary)" />
            <span className="eyebrow">Head AI</span>
          </div>
          <select
            data-select="head-agent"
            className="select"
            style={{ width: 'auto', minWidth: 210, height: 28, padding: '0 8px', fontSize: 12 }}
            value={activeHeadId}
            disabled={switching || agents.length === 0}
            onChange={(e) => void handleSwitchHead(e.target.value)}
          >
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} — {a.providerId} ({a.model})
              </option>
            ))}
          </select>
          <span className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
            {specialistCount} specialist{specialistCount === 1 ? '' : 's'} callable
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <label
            style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, color: 'var(--ink-muted)' }}
            title="Configurable max Head AI delegation rounds per message (1–20)"
          >
            Rounds
            <input
              type="number"
              min={1}
              max={20}
              value={maxDelegationRounds}
              onChange={(e) => {
                const v = Math.max(1, Math.min(20, Number(e.target.value) || 1));
                void onChangeMaxRounds(v);
              }}
              className="input mono"
              style={{ width: 46, height: 28, padding: '0 6px', fontSize: 11.5, textAlign: 'center' }}
            />
          </label>
          <select
            className="select"
            style={{ width: 'auto', height: 28, padding: '0 8px', fontSize: 12 }}
            value={mode}
            onChange={(e) => setMode(e.target.value as CollaborationMode)}
            title="Collaboration mode (advisory guidance for Head AI)"
          >
            {MODE_LABELS.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
          <button
            className="btn btn-sm btn-ghost"
            onClick={() => void onNewSession()}
            disabled={sending}
            title="Start a fresh Head AI session"
          >
            <Plus size={13} /> New chat
          </button>
        </div>
      </div>

      <div className="head-stream">
        {messages.length === 0 ? (
          <div className="head-empty">
            <h2 style={{ margin: '0 0 8px', fontSize: 19, fontWeight: 600, letterSpacing: '-0.02em', color: 'var(--ink-primary)' }}>
              {activeHead ? `Work directly with ${activeHead.name}` : 'Select a Head AI to start'}
            </h2>
            <p style={{ margin: '0 0 20px', maxWidth: 480, fontSize: 13, color: 'var(--ink-secondary)', lineHeight: 1.55 }}>
              {activeHead?.providerId === 'relay' ? 'Send your message. Open Local Relay in the top bar to exchange prompts with any chat, or run a local worker for automatic replies.' : 'One main conversation. Your Head AI decides when to solve tasks solo to save tokens and when to delegate scoped context packets to specialist agents. No extra paid orchestrator sits in between.'}
            </p>
            <div className="head-starters">
              {[
                'Summarize the main entry points and modules in this workspace',
                'Review the repository for security risks and delegate a specialist audit',
                'Run a parallel architecture and review check across key files',
              ].map((prompt) => (
                <button
                  key={prompt}
                  className="head-starter-btn"
                  onClick={() => void handleSend(prompt)}
                  disabled={sending || !activeHead}
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="head-messages">
            {messages.map((m) => {
              if (m.role === 'system') {
                return (
                  <div key={m.id} className="head-system-divider">
                    <span className="mono">{m.content.split('\n')[0]}</span>
                    {m.contextTokensEst > 0 && (
                      <span style={{ color: 'var(--ink-faint)' }}> · brief ~{formatTokens(m.contextTokensEst)}t</span>
                    )}
                  </div>
                );
              }

              if (m.role === 'user') {
                return (
                  <div key={m.id} className="head-row-user">
                    <div className="head-bubble-user">{m.content}</div>
                  </div>
                );
              }

              const agentLabel = agents.find((a) => a.id === m.agentId)?.name ?? m.providerId ?? 'Head AI';
              return (
                <div key={m.id} className="head-row-assistant">
                  <div className="head-assistant-meta">
                    <span style={{ fontWeight: 600, color: 'var(--ink-primary)' }}>{agentLabel}</span>
                    <span className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                      {m.providerId} · {m.model}
                    </span>
                    {m.simulated && (
                      <span className="tag" style={{ fontSize: 10, padding: '1px 6px' }}>
                        Simulated
                      </span>
                    )}
                    <span className="mono" style={{ fontSize: 11, color: 'var(--ink-faint)', marginLeft: 'auto' }}>
                      {m.inputTokens !== null
                        ? `${formatTokens(m.inputTokens)} in · ${formatTokens(m.outputTokens ?? 0)} out`
                        : 'Usage unavailable'}
                      {m.reportedCostUsd !== null
                        ? ` · ${formatUsd(m.reportedCostUsd)}`
                        : m.estimatedCostUsd !== null
                          ? ` · ~${formatUsd(m.estimatedCostUsd)}`
                          : ''}
                    </span>
                  </div>

                  {m.delegations.length > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 10 }}>
                      {m.delegations.map(renderDelegationCard)}
                    </div>
                  )}

                  <div className="head-assistant-content">{m.content}</div>

                  {m.verification && (
                    <div className="head-verify-strip">
                      {m.verification.allPassed ? (
                        <CheckCircle2 size={13} color="var(--status-ok)" />
                      ) : (
                        <XCircle size={13} color="var(--status-err)" />
                      )}
                      <span style={{ fontWeight: 500 }}>
                        Verification: {m.verification.checks.filter((c) => c.passed).length}/{m.verification.checks.length} passed
                      </span>
                      <span className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                        {m.verification.checks.map((c) => `${c.kind}:${c.passed ? 'ok' : c.skipped ? 'skip' : 'fail'}`).join(' · ')}
                      </span>
                    </div>
                  )}

                  {m.advisory && (
                    <div className="head-advisory-note">
                      <Sparkles size={11} />
                      <span>
                        Advisory: {m.advisory.action} ({m.advisory.recommendedMode}) — {m.advisory.reason}
                      </span>
                    </div>
                  )}
                </div>
              );
            })}

            {sending && (
              <div className="head-row-assistant">
                <div className="head-assistant-meta">
                  <span className="status-dot pulse" style={{ background: 'var(--status-active)' }} />
                  <span style={{ color: 'var(--ink-secondary)', fontSize: 12 }}>
                    {activeHead?.name ?? 'Head AI'} is thinking and deciding whether to delegate…
                  </span>
                </div>
              </div>
            )}
            <div ref={endRef} />
          </div>
        )}
      </div>

      <div className="head-composer-wrap">
        {previewDecision && (
          <div className="head-preview-bar">
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12 }}>
              <Sparkles size={12} color="var(--ink-secondary)" />
              <span style={{ fontWeight: 500 }}>Advisory:</span>
              <span className="mono" style={{ fontSize: 11 }}>
                {previewDecision.action} · {previewDecision.recommendedMode}
              </span>
              <span style={{ color: 'var(--ink-secondary)' }}>— {previewDecision.reason}</span>
            </div>
            <button className="btn-icon" onClick={() => setPreviewDecision(null)} title="Dismiss preview">
              ×
            </button>
          </div>
        )}

        {error && (
          <div className="head-error-bar">
            <ShieldAlert size={13} />
            <span>{error}</span>
          </div>
        )}

        <div className="composer-shell">
          <textarea
            data-input="head-composer"
            className="composer-textarea"
            placeholder={
              activeHead
                ? `Message ${activeHead.name}… (Head AI decides solo vs specialist delegation)`
                : 'Configure an agent first to start chatting'
            }
            value={draft}
            disabled={sending || !activeHead}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                void handleSend();
              }
            }}
          />
          <div className="composer-footer">
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--ink-secondary)', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={autoVerify}
                  onChange={(e) => setAutoVerify(e.target.checked)}
                />
                Verify after reply
              </label>
              <button
                className="btn btn-sm btn-ghost"
                disabled={!draft.trim() || sending}
                onClick={() => void handleAnalyzeClick()}
                title="Preview advisory routing decision without spending tokens"
              >
                Analyze
              </button>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span className="mono" style={{ fontSize: 10.5, color: 'var(--ink-faint)' }}>
                Ctrl+Enter
              </span>
              <button
                data-action="head-send"
                className="btn btn-primary btn-sm"
                disabled={!draft.trim() || sending || !activeHead}
                onClick={() => void handleSend()}
              >
                <ArrowUp size={13} strokeWidth={2.2} />
                {sending ? 'Working…' : 'Send'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
