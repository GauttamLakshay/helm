import React, { useState } from 'react';
import { FlaskConical, Play } from 'lucide-react';
import type { BenchmarkRunRecord } from '@shared/types';
import { formatTime, formatTokens, formatUsd } from '../lib/format';

interface BenchmarksPanelProps {
  benchmarks: BenchmarkRunRecord[];
  onRunBenchmark: (taskTitle: string, objective: string, simulated: boolean) => Promise<void>;
}

export const BenchmarksPanel: React.FC<BenchmarksPanelProps> = ({ benchmarks, onRunBenchmark }) => {
  const [taskTitle, setTaskTitle] = useState('Symbol-scoped refactor audit');
  const [objective, setObjective] = useState(
    'Review security boundaries and context selection logic for edge cases and unnecessary token duplication'
  );
  const [simulated, setSimulated] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleRun = async () => {
    if (!objective.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await onRunBenchmark(taskTitle.trim() || 'Benchmark task', objective.trim(), simulated);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div className="surface">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, gap: 10, flexWrap: 'wrap' }}>
          <div className="panel-title">
            <FlaskConical size={14} /> Benchmark laboratory
          </div>
          <div className="segmented">
            <button className={simulated ? 'active' : ''} onClick={() => setSimulated(true)}>
              Simulated (0 cost)
            </button>
            <button className={!simulated ? 'active' : ''} onClick={() => setSimulated(false)}>
              Live provider
            </button>
          </div>
        </div>
        <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginBottom: 12 }}>
          Compares <strong>A. Direct Single-Agent</strong>, <strong>B. Naive Multi-Agent (repeated full context)</strong>, and <strong>C. Helm 2.0 Optimized</strong> against your actual workspace files and real line-duplication measurements. Simulated and live runs are strictly separated.
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
          <input
            className="input"
            placeholder="Benchmark label"
            value={taskTitle}
            onChange={(e) => setTaskTitle(e.target.value)}
          />
          <textarea
            className="textarea"
            placeholder="Task objective to evaluate across all 3 strategies..."
            value={objective}
            onChange={(e) => setObjective(e.target.value)}
          />
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <span style={{ fontSize: 11, color: simulated ? 'var(--ink-muted)' : '#ecc06c' }}>
              {simulated
                ? 'Measures real AST Context Compiler bytes & duplication using deterministic mock responses.'
                : 'Uses your first enabled live agent — consumes real provider quota/budget.'}
            </span>
            <button className="btn btn-primary btn-sm" onClick={handleRun} disabled={busy || !objective.trim()}>
              <Play size={12} /> {busy ? 'Running A/B/C…' : 'Run benchmark'}
            </button>
          </div>
          {error && <div className="tag tag-err" style={{ padding: '6px 10px' }}>{error}</div>}
        </div>
      </div>

      {benchmarks.length === 0 ? (
        <div className="surface empty-state">
          <div style={{ fontSize: 13, color: 'var(--ink-secondary)', fontWeight: 500 }}>No benchmark runs recorded</div>
          <div style={{ fontSize: 12, maxWidth: 420 }}>
            Run a reproducible A/B/C comparison above to measure actual token usage, call count, and context duplication on this repository.
          </div>
        </div>
      ) : (
        benchmarks.map((run) => (
          <div key={run.id} className="surface-flush">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 16px', borderBottom: '1px solid var(--border-subtle)', flexWrap: 'wrap', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontWeight: 600, fontSize: 13 }}>{run.taskTitle}</span>
                <span className="tag">{run.category.replace('_', ' ')}</span>
                <span className={`tag ${run.simulated ? 'tag-warn' : 'tag-ok'}`}>
                  {run.simulated ? 'simulated' : 'live'}
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {run.deltaVsNaivePct !== null && (
                  <span className="tag mono tag-ok">
                    vs Naive: {run.deltaVsNaivePct >= 0 ? `-${run.deltaVsNaivePct}%` : `+${Math.abs(run.deltaVsNaivePct)}%`} tok
                  </span>
                )}
                {run.deltaVsDirectPct !== null && (
                  <span className="tag mono">
                    vs Direct: {run.deltaVsDirectPct >= 0 ? `-${run.deltaVsDirectPct}%` : `+${Math.abs(run.deltaVsDirectPct)}%`} tok
                  </span>
                )}
                <span className="mono" style={{ fontSize: 10.5, color: 'var(--ink-faint)' }}>{formatTime(run.createdAt)}</span>
              </div>
            </div>

            <table className="table">
              <thead>
                <tr>
                  <th>Strategy</th>
                  <th>Calls</th>
                  <th>Input</th>
                  <th>Output</th>
                  <th>Total</th>
                  <th>Duplication</th>
                  <th>Cost</th>
                  <th>Latency</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {run.metrics.map((m) => (
                  <tr key={m.strategy}>
                    <td style={{ fontWeight: m.strategy === 'helm_optimized' ? 600 : 400 }}>{m.label}</td>
                    <td className="mono">{m.calls}</td>
                    <td className="mono">{formatTokens(m.inputTokens)}</td>
                    <td className="mono">{formatTokens(m.outputTokens)}</td>
                    <td className="mono" style={{ fontWeight: 600 }}>{formatTokens(m.totalTokens)}</td>
                    <td className="mono" style={{ color: m.contextDuplicationPct > 25 ? '#ecc06c' : 'var(--ink-secondary)' }}>
                      {m.contextDuplicationPct}%
                    </td>
                    <td className="mono" style={{ color: 'var(--ink-secondary)' }}>{formatUsd(m.costUsd)}</td>
                    <td className="mono" style={{ color: 'var(--ink-faint)' }}>{m.latencyMs}ms</td>
                    <td>
                      <span className={`tag ${m.succeeded ? 'tag-ok' : 'tag-err'}`}>
                        {m.succeeded ? 'ok' : 'failed'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))
      )}
    </div>
  );
};
