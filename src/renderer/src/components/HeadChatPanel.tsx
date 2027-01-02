import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Bot, BookOpen, Bug, Lightbulb, SlidersHorizontal,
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
import type { ConnectionStatus } from './RelayPanel';
import { HelmEmblem } from './HelmEmblem';
import { formatTokens, formatUsd } from '../lib/format';

interface HeadChatPanelProps {
  connection?: ConnectionStatus;
  onOpenTeam: () => void;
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
  agents, onOpenTeam, connection,
  headState,
  maxDelegationRounds,
  onChangeMaxRounds,
  onSelectHeadAgent,
  onSendMessage,
  onNewSession,
  onAnalyze,
  onFeedback,
}) => {
  const editor = useRef<HTMLTextAreaElement>(null);
  const [options,setOptions] = useState(false);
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
  const isRelay = activeHead?.providerId === 'relay';
  const paused = isRelay && connection?.off;
  const empty = messages.length === 0 && !sending;
  const starters = [
    {title:'Explain this project', icon:BookOpen, text:'Explain what this project does in plain language and show me where to start.'},
    {title:'Plan a feature', icon:Lightbulb, text:'Help me plan this feature step by step: '},
    {title:'Fix a bug', icon:Bug, text:'Help me find and fix this problem: '},
  ];

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, sending]);

  const toggleCard = (taskId: string) => {
    setExpandedCards((prev) => ({ ...prev, [taskId]: !prev[taskId] }));
  };

  const handleSend = async () => {
    const text = draft.trim();
    if (!text || sending || paused) return;
    setError(null);
    setPreviewDecision(null);
    setSending(true);
    setDraft('');
    setOptions(false);
    try {
      await onSendMessage(text, mode, autoVerify);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setDraft(text);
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
    <div className={'head-shell' + (empty ? ' chat-start' : '')}>
      {!empty && <div className="chat-actions">
        <button className="btn btn-ghost" disabled={sending} onClick={() => void onNewSession()}><Plus size={15}/> New chat</button>
      </div>}
      {empty ? (
        <div className="chat-intro">
          <HelmEmblem/>
          <h1>{activeHead ? 'What would you like to build?' : 'Choose your first assistant'}</h1>
          {isRelay && connection && !paused && !connection.channels.includes(activeHead.model) &&
            <p>Connect an AI for automatic replies, or copy and paste from your usual chat.</p>}
          {!activeHead && <button className="btn btn-primary" onClick={onOpenTeam}>Set up your team</button>}
        </div>
      ) : (
        <div className="head-stream">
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
                    {m.simulated && (
                      <span className="tag" style={{ fontSize: 10, padding: '1px 6px' }}>
                        Simulated
                      </span>
                    )}
                    <details className="chat-details">
                      <summary>Reply details</summary>
                      {m.providerId} · {m.model} · {m.inputTokens !== null
                        ? `${formatTokens(m.inputTokens)} in · ${formatTokens(m.outputTokens ?? 0)} out`
                        : 'Usage unavailable'}
                      {m.reportedCostUsd !== null
                        ? ` · ${formatUsd(m.reportedCostUsd)}`
                        : m.estimatedCostUsd !== null
                          ? ` · ~${formatUsd(m.estimatedCostUsd)}`
                          : ''}
                    </details>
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
                    <details className="chat-details">
                      <summary>How the team was chosen</summary>
                      {m.advisory.action} ({m.advisory.recommendedMode}) — {m.advisory.reason}
                    </details>
                  )}
                </div>
              );
            })}

            {sending && (
              <div className="head-row-assistant">
                <div className="head-assistant-meta">
                  <span className="status-dot pulse" style={{ background: 'var(--status-active)' }} />
                  <span style={{ color: 'var(--ink-secondary)', fontSize: 12 }}>
                    {connection?.manual ? 'Click Add reply at the top to copy the prompt and bring back your answer.' : (activeHead?.name ?? 'Your assistant') + ' is working…'}
                  </span>
                </div>
              </div>
            )}
            <div ref={endRef} />
          </div>
        </div>
      )}
      <div className="head-composer-wrap">
        {previewDecision && (
          <div className="head-preview-bar">
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12 }}>
              <Sparkles size={12} color="var(--ink-secondary)" />
              <span style={{ fontWeight: 500 }}>Suggestion:</span>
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

        {paused && <div className="head-error-bar">Choose AI paused at the top to turn replies back on.</div>}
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
            ref={editor}
            aria-label="Message"
            placeholder={activeHead ? 'Describe your idea or ask a question…' : 'Add an assistant to start chatting'}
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
            <label className="chat-lead">
              <Bot size={17}/>
              <select aria-label="Main assistant" title="Choose who leads this chat" data-select="head-agent"
                value={activeHeadId} disabled={switching || sending || !agents.length}
                onChange={e => void handleSwitchHead(e.target.value)}>
                {!agents.length && <option value="">No assistant</option>}
                {agents.map(a => <option key={a.id} value={a.id} disabled={!a.enabled}>{a.name}{!a.enabled && ' (off)'}</option>)}
              </select>
              <ChevronDown size={13}/>
            </label>
            <button className="btn btn-ghost chat-options-toggle" aria-expanded={options} onClick={() => setOptions(!options)}>
              <SlidersHorizontal size={14}/> Options{autoVerify && ' · Checks on'}
            </button>
            <button data-action="head-send" className="btn btn-primary chat-send" title="Send (Ctrl+Enter)"
              disabled={!draft.trim() || sending || !activeHead || paused} onClick={() => void handleSend()}>
              {sending ? 'Working…' : 'Send'} <ArrowUp size={16} strokeWidth={2.2}/>
            </button>
          </div>
          {options && <div className="chat-options">
            <label>Work style
              <select className="select" value={mode} onChange={e => setMode(e.target.value as CollaborationMode)}>
                {MODE_LABELS.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
              </select>
            </label>
            <label title="How many times your main assistant can ask the team for help per message">Max team rounds
              <input className="input" type="number" min={1} max={20} value={maxDelegationRounds}
                onChange={e => void onChangeMaxRounds(Math.max(1, Math.min(20, Number(e.target.value) || 1)))}/>
            </label>
            <label><input type="checkbox" checked={autoVerify} onChange={e => setAutoVerify(e.target.checked)}/> Run project checks after replies</label>
            <button className="btn btn-sm" disabled={!draft.trim() || sending} onClick={() => void handleAnalyzeClick()}>Preview team plan</button>
          </div>}
        </div>
      </div>
      {empty && activeHead && <div className="chat-starters" style={{visibility: draft ? 'hidden' : 'visible'}}>
        {starters.map(({title,icon:Icon,text}) => <button key={title} onClick={() => {
          setDraft(text); editor.current?.focus();
        }}><Icon size={15}/>{title}</button>)}
      </div>}
    </div>
  );
};
