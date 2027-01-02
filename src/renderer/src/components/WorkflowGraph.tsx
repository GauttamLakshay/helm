import React, { useState } from 'react';
import {
  ArrowUp,
  Pause,
  Square,
  RotateCcw,
  Check,
  GitBranch,
  Gauge,
  ArrowRight,
  Cpu,
  ShieldCheck,
  XCircle,
  Sparkles,
} from 'lucide-react';
import type {
  AgentConfig,
  CollaborationMode,
  CompiledContextPacket,
  DelegationDecision,
  HandoffRecord,
  OperationMode,
  PreflightEstimate,
  TaskRecord,
  VerificationReport,
  WorkflowMode,
  WorkflowRunRecord,
} from '@shared/types';
import { formatDuration, formatTokens, formatUsd, statusColor, statusLabel } from '../lib/format';
import { PROVIDER_BY_ID } from '@shared/providers';

interface WorkflowGraphProps {
  agents: AgentConfig[];
  activeRun: WorkflowRunRecord | null;
  tasks: TaskRecord[];
  handoffs: HandoffRecord[];
  defaultWorkflowMode: WorkflowMode;
  operationMode: OperationMode;
  lastPacket: CompiledContextPacket | null;
  lastDecision: DelegationDecision | null;
  lastVerification: VerificationReport | null;
  onChangeOperationMode: (mode: OperationMode) => Promise<void>;
  onEstimate: (objective: string, mode: WorkflowMode, opMode: OperationMode) => Promise<PreflightEstimate>;
  onAnalyze: (objective: string, collabMode: CollaborationMode) => Promise<void>;
  onVerify: () => Promise<void>;
  onStart: (objective: string, mode: WorkflowMode, opMode: OperationMode, isolatedWorktrees: boolean) => Promise<void>;
  onPause: (runId: string) => Promise<void>;
  onResume: (runId: string) => Promise<void>;
  onCancel: (runId: string) => Promise<void>;
}

const WORKFLOW_MODES: Array<{ id: WorkflowMode; label: string }> = [
  { id: 'sequential', label: 'Sequential' },
  { id: 'parallel', label: 'Parallel' },
  { id: 'review', label: 'Review' },
  { id: 'consensus', label: 'Consensus' },
  { id: 'smart_delegation', label: 'Smart delegation' },
];

const COLLAB_MODES: Array<{ id: CollaborationMode; label: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 'solo_smart', label: 'Solo Smart' },
  { id: 'economy', label: 'Economy' },
  { id: 'balanced', label: 'Balanced' },
  { id: 'expert_review', label: 'Expert Review' },
  { id: 'maximum_quality', label: 'Max Quality' },
];

export const WorkflowGraph: React.FC<WorkflowGraphProps> = ({
  agents,
  activeRun,
  tasks,
  handoffs,
  defaultWorkflowMode,
  operationMode,
  lastPacket,
  lastDecision,
  lastVerification,
  onChangeOperationMode,
  onEstimate,
  onAnalyze,
  onVerify,
  onStart,
  onPause,
  onResume,
  onCancel,
}) => {
  const [objective, setObjective] = useState(
    activeRun?.objective ?? 'Inspect the repository structure, design a minimal refactor plan, and review risks.'
  );
  const [workflowMode, setWorkflowMode] = useState<WorkflowMode>(defaultWorkflowMode);
  const [collabMode, setCollabMode] = useState<CollaborationMode>('auto');
  const [isolatedWorktrees, setIsolatedWorktrees] = useState(false);
  const [estimate, setEstimate] = useState<PreflightEstimate | null>(null);
  const [showContext, setShowContext] = useState(false);
  const [busy, setBusy] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isRunning = activeRun?.status === 'running' || activeRun?.status === 'awaiting_approval';
  const isPaused = activeRun?.status === 'paused';
  const agentMap = new Map(agents.map((a) => [a.id, a]));

  const mapCollabToOp = (cm: CollaborationMode): OperationMode =>
    cm === 'economy' || cm === 'solo_smart'
      ? 'economy'
      : cm === 'maximum_quality'
        ? 'maximum_quality'
        : 'balanced';

  const handleCollabChange = async (cm: CollaborationMode) => {
    setCollabMode(cm);
    if (cm !== 'auto') await onChangeOperationMode(mapCollabToOp(cm));
  };

  const handleAnalyze = async () => {
    if (!objective.trim()) return;
    setAnalyzing(true);
    setError(null);
    try {
      await onAnalyze(objective, collabMode);
      setShowContext(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setAnalyzing(false);
    }
  };

  const handleVerify = async () => {
    setVerifying(true);
    setError(null);
    try {
      await onVerify();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setVerifying(false);
    }
  };

  const handleEstimate = async () => {
    setError(null);
    try {
      setEstimate(await onEstimate(objective, workflowMode, operationMode));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRun = async () => {
    if (!objective.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await onStart(objective, workflowMode, collabMode === 'auto' ? operationMode : mapCollabToOp(collabMode), isolatedWorktrees);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const completedCount = tasks.filter((t) => t.status === 'completed').length;
  const pct = tasks.length > 0 ? Math.round((completedCount / tasks.length) * 100) : 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {/* Objective Composer */}
      <div className="composer-shell">
        <textarea
          className="composer-textarea"
          placeholder="Describe the objective your agents should collaborate on..."
          value={objective}
          onChange={(e) => setObjective(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !busy && !isRunning) {
              e.preventDefault();
              void handleRun();
            }
          }}
        />

        <div className="composer-footer">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <select
              className="inline-select"
              value={collabMode}
              onChange={(e) => void handleCollabChange(e.target.value as CollaborationMode)}
              title="Adaptive Collaboration Mode"
            >
              {COLLAB_MODES.map((m) => (
                <option key={m.id} value={m.id}>
                  Mode: {m.label}
                </option>
              ))}
            </select>

            <select
              className="inline-select"
              value={workflowMode}
              onChange={(e) => setWorkflowMode(e.target.value as WorkflowMode)}
              title="Workflow orchestration topology"
            >
              {WORKFLOW_MODES.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>

            <label
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5, color: 'var(--ink-muted)', cursor: 'pointer' }}
              title="Isolate conflicting parallel edits in Git worktrees"
            >
              <input type="checkbox" checked={isolatedWorktrees} onChange={(e) => setIsolatedWorktrees(e.target.checked)} />
              <GitBranch size={12} /> Worktrees
            </label>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <button className="btn btn-sm btn-ghost" onClick={handleAnalyze} disabled={analyzing || !objective.trim()}>
              <Sparkles size={12} /> {analyzing ? 'Analyzing…' : 'Analyze'}
            </button>
            <button className="btn btn-sm btn-ghost" onClick={handleEstimate} disabled={!objective.trim()}>
              <Gauge size={12} /> Estimate
            </button>
            <button className="btn btn-sm btn-ghost" onClick={handleVerify} disabled={verifying}>
              <ShieldCheck size={12} /> {verifying ? 'Verifying…' : 'Verify'}
            </button>

            {isRunning && activeRun && (
              <button className="btn btn-sm btn-amber" onClick={() => onPause(activeRun.id)}>
                <Pause size={12} /> Pause
              </button>
            )}
            {isPaused && activeRun && (
              <button className="btn btn-sm" onClick={() => onResume(activeRun.id)}>
                <RotateCcw size={12} /> Resume
              </button>
            )}
            {(isRunning || isPaused) && activeRun && (
              <button className="btn btn-sm btn-danger" onClick={() => onCancel(activeRun.id)}>
                <Square size={11} /> Stop
              </button>
            )}

            <button
              className="btn btn-primary btn-sm"
              style={{ padding: '0 12px', borderRadius: 8 }}
              onClick={handleRun}
              disabled={busy || isRunning || !objective.trim()}
              title="Run workflow (Ctrl+Enter)"
            >
              <ArrowUp size={13} strokeWidth={2.2} />
              <span>{busy ? 'Starting…' : 'Run'}</span>
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="tag tag-err" style={{ padding: '7px 12px', borderRadius: 8, justifyContent: 'flex-start' }}>
          {error}
        </div>
      )}

      {/* Adaptive Delegation Decision Explanation */}
      {lastDecision && (
        <div className="surface" style={{ padding: '12px 15px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Cpu size={13} color="var(--ink-secondary)" />
              <span style={{ fontSize: 12.5, fontWeight: 600 }}>Adaptive decision</span>
              <span className={`tag ${lastDecision.action === 'delegate' || lastDecision.action === 'escalate' ? 'tag-ok' : lastDecision.action === 'deny_budget' ? 'tag-err' : ''}`}>
                {lastDecision.action.replace('_', ' ')}
              </span>
              <span className="tag mono">{lastDecision.recommendedMode.replace('_', ' ')}</span>
              <span className="tag">{lastDecision.category.replace('_', ' ')}</span>
            </div>
            <div className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
              complexity {lastDecision.complexityScore} · benefit {lastDecision.expectedBenefitScore} · overhead {lastDecision.transferOverheadScore} · rework {lastDecision.reworkRiskScore}
            </div>
          </div>
          <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>{lastDecision.reason}</div>
          {lastDecision.factors.length > 0 && (
            <div style={{ fontSize: 11, color: 'var(--ink-faint)', marginTop: 4 }}>{lastDecision.factors.join(' · ')}</div>
          )}
        </div>
      )}

      {/* Context Compiler Inspector */}
      {lastPacket && (
        <div className="surface-flush">
          <button
            type="button"
            onClick={() => setShowContext((v) => !v)}
            style={{
              width: '100%',
              border: 'none',
              background: 'transparent',
              padding: '10px 15px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              cursor: 'pointer',
              textAlign: 'left',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink-primary)' }}>Context compiler packet</span>
              <span className="tag mono">{lastPacket.astPowered ? 'AST-indexed' : 'lexical'}</span>
              <span className="mono" style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>
                {formatTokens(lastPacket.compiledTokensEst)} compiled vs {formatTokens(lastPacket.rawFullRepoTokensEst)} full repo
              </span>
            </div>
            <span className="mono" style={{ fontSize: 11, color: 'var(--ink-faint)' }}>
              {lastPacket.slices.length} slices · {lastPacket.indexCacheHits} cache hits · {lastPacket.dedupedSlices} deduped {showContext ? '▾' : '▸'}
            </span>
          </button>

          {showContext && (
            <div style={{ borderTop: '1px solid var(--border-subtle)', maxHeight: 240, overflowY: 'auto' }}>
              {lastPacket.slices.map((s) => (
                <div
                  key={`${s.path}:${s.hash}`}
                  style={{ display: 'grid', gridTemplateColumns: '115px minmax(0, 1fr) 70px', gap: 10, padding: '6px 15px', borderBottom: '1px solid var(--border-subtle)', fontSize: 11.5 }}
                >
                  <span className="tag mono" style={{ justifySelf: 'start' }}>{s.kind}</span>
                  <span className="mono" style={{ color: 'var(--ink-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {s.path}{s.symbol ? `::${s.symbol}` : ''}{s.startLine ? ` (L${s.startLine}-${s.endLine})` : ''}
                  </span>
                  <span className="mono" style={{ color: 'var(--ink-faint)', textAlign: 'right' }}>{s.tokenEst}t</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Evidence-Based Verification Strip */}
      {lastVerification && (
        <div className="surface-flush">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 15px', borderBottom: '1px solid var(--border-subtle)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              {lastVerification.allPassed ? <ShieldCheck size={14} color="var(--status-ok)" /> : <XCircle size={14} color="#ef6b73" />}
              <span style={{ fontSize: 12.5, fontWeight: 600 }}>Evidence-based verification</span>
            </div>
            <span className={`tag ${lastVerification.allPassed ? 'tag-ok' : 'tag-err'}`}>
              {lastVerification.allPassed ? 'All checks passed — safe to stop' : 'Issues detected — review needed'}
            </span>
          </div>
          {lastVerification.checks.map((ch, idx) => (
            <div key={idx} style={{ display: 'grid', gridTemplateColumns: '105px minmax(0, 1fr) auto', gap: 10, padding: '7px 15px', borderBottom: '1px solid var(--border-subtle)', fontSize: 11.5 }}>
              <span className="mono" style={{ color: 'var(--ink-muted)' }}>{ch.kind}</span>
              <span style={{ color: ch.passed ? 'var(--ink-secondary)' : '#f49ca1' }}>{ch.commandOrTarget} — {ch.summary}</span>
              <span className="mono" style={{ color: 'var(--ink-faint)' }}>{ch.durationMs ? `${ch.durationMs}ms` : ''}</span>
            </div>
          ))}
        </div>
      )}

      {estimate && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
            padding: '10px 14px',
            borderRadius: 8,
            border: '1px solid var(--border-subtle)',
            background: 'rgba(255,255,255,0.025)',
            fontSize: 12,
          }}
        >
          <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
            <span><span style={{ color: 'var(--ink-muted)' }}>Selected input </span><span className="mono">{formatTokens(estimate.estimatedInputTokens)}</span></span>
            <span><span style={{ color: 'var(--ink-muted)' }}>Naive baseline </span><span className="mono" style={{ color: 'var(--ink-secondary)' }}>{formatTokens(estimate.baselineInputTokens)}</span></span>
            <span><span style={{ color: 'var(--ink-muted)' }}>Output est </span><span className="mono">{formatTokens(estimate.estimatedOutputTokens)}</span></span>
            <span><span style={{ color: 'var(--ink-muted)' }}>Cost est </span><span className="mono">{formatUsd(estimate.estimatedCostUsd)}</span></span>
          </div>
          {estimate.warnings.length > 0 && (
            <div style={{ fontSize: 11, color: '#ecc06c' }}>{estimate.warnings.join(' · ')}</div>
          )}
        </div>
      )}

      {/* Flat Execution Plan */}
      <div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 13, fontWeight: 600, letterSpacing: '-0.01em' }}>Execution plan</span>
            {activeRun && (
              <span className="tag">
                <span className={`status-dot ${isRunning ? 'pulse' : ''}`} style={{ background: statusColor(activeRun.status) }} />
                {statusLabel(activeRun.status)}
              </span>
            )}
          </div>
          {activeRun && (
            <span className="mono" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
              {completedCount}/{tasks.length} steps ({pct}%) · {activeRun.commRoundCount}/{activeRun.maxCommRounds} rounds
            </span>
          )}
        </div>

        {activeRun && (
          <div className="progress-track" style={{ marginBottom: 12 }}>
            <div
              className="progress-fill"
              style={{ width: `${pct}%`, background: activeRun.status === 'failed' ? 'var(--status-err)' : '#e4e4e4' }}
            />
          </div>
        )}

        {tasks.length === 0 ? (
          <div className="surface empty-state">
            <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink-secondary)' }}>No workflow running yet</div>
            <div style={{ maxWidth: 440, fontSize: 12 }}>
              Click <strong>Analyze</strong> to inspect the AST-compiled context packet and adaptive delegation decision before spending tokens, or press <strong>Run</strong> (`Ctrl+Enter`).
            </div>
          </div>
        ) : (
          <div className="step-list">
            {tasks.map((task, idx) => {
              const agent = agentMap.get(task.agentId);
              const provider = agent ? PROVIDER_BY_ID[agent.providerId] : null;
              const sentHandoff = handoffs.find((h) => h.taskId === task.id);
              const color = statusColor(task.status);
              return (
                <div key={task.id} className="step-row">
                  <div
                    className="step-index"
                    style={{
                      borderColor: task.status === 'completed' ? 'rgba(255,255,255,0.4)' : task.status === 'running' ? 'rgba(255,255,255,0.5)' : 'var(--border-default)',
                      background: task.status === 'completed' ? 'rgba(255,255,255,0.1)' : 'transparent',
                      color: task.status === 'completed' ? 'var(--status-ok)' : 'var(--ink-secondary)',
                    }}
                  >
                    {task.status === 'completed' ? <Check size={12} strokeWidth={2.2} /> : idx + 1}
                  </div>
                  <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 5 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink-primary)' }}>{task.title}</span>
                      {task.reusedFromTaskId && <span className="tag tag-ok">cached</span>}
                      {task.branchName && <span className="tag mono">{task.branchName}</span>}
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                      {agent?.name ?? task.agentId} · {provider?.name ?? 'Unknown'}
                      {task.dependsOn.length > 0 && ` · depends on ${task.dependsOn.length}`}
                      {sentHandoff && (
                        <span className="mono" style={{ color: 'var(--ink-secondary)' }}>
                          {' '}· <ArrowRight size={10} style={{ verticalAlign: -1 }} /> handoff {sentHandoff.contextTokensEst} tok
                        </span>
                      )}
                    </div>
                    {task.outputSummary && (
                      <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)', lineHeight: 1.5, marginTop: 2 }}>
                        {task.outputSummary.slice(0, 260)}{task.outputSummary.length > 260 ? '…' : ''}
                      </div>
                    )}
                    {task.error && <div style={{ fontSize: 12, color: '#f49ca1' }}>{task.error}</div>}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0, marginTop: 2 }}>
                    <span className="mono" style={{ fontSize: 11, color: 'var(--ink-faint)' }}>
                      {formatDuration(task.startedAt, task.completedAt)}
                    </span>
                    <span className="status-dot" style={{ background: color }} title={statusLabel(task.status)} />
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {activeRun?.summary && (
          <div style={{ marginTop: 10, fontSize: 12, color: 'var(--ink-secondary)', paddingLeft: 2 }}>
            {activeRun.summary}
          </div>
        )}
      </div>
    </div>
  );
};
