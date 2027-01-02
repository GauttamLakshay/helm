import React from 'react';
import { ArrowRight } from 'lucide-react';
import type { AgentConfig, HandoffRecord, TaskRecord, TimelineEvent } from '@shared/types';
import { formatTime, statusColor } from '../lib/format';

interface TimelinePanelProps {
  agents: AgentConfig[];
  tasks: TaskRecord[];
  handoffs: HandoffRecord[];
  events: TimelineEvent[];
}

export const TimelinePanel: React.FC<TimelinePanelProps> = ({ agents, tasks, handoffs, events }) => {
  const agentMap = new Map(agents.map((a) => [a.id, a]));
  const visibleEvents = events.filter((e) => e.type !== 'stream_delta').slice(-120).reverse();

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
      {/* Agent streaming responses */}
      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>Agent output</span>
          <span className="mono" style={{ fontSize: 11, color: 'var(--ink-faint)' }}>{tasks.length} task(s)</span>
        </div>

        {tasks.length === 0 ? (
          <div className="surface" style={{ color: 'var(--ink-muted)', fontSize: 12.5 }}>
            Run a workflow to inspect streaming responses here.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {tasks.map((t) => {
              const agent = agentMap.get(t.agentId);
              return (
                <div key={t.id} className="surface" style={{ padding: '14px 16px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span className="status-dot" style={{ background: statusColor(t.status) }} />
                      <span style={{ fontWeight: 600, fontSize: 12.5 }}>{agent?.name ?? t.agentId}</span>
                      <span style={{ color: 'var(--ink-muted)', fontSize: 12 }}>{t.title}</span>
                    </div>
                    <span className="mono" style={{ fontSize: 10.5, color: 'var(--ink-faint)' }}>{t.status}</span>
                  </div>
                  <pre className="stream-pre">
                    {t.streamText || (t.status === 'pending' ? 'Waiting for upstream dependencies…' : 'Awaiting first token…')}
                  </pre>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Structured handoffs */}
      {handoffs.length > 0 && (
        <div>
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 10 }}>Structured handoffs</div>
          <div className="surface-flush">
            {handoffs.map((h) => {
              const from = agentMap.get(h.fromAgentId)?.name ?? h.fromAgentId;
              const to = h.toAgentId ? agentMap.get(h.toAgentId)?.name ?? h.toAgentId : 'Next';
              return (
                <div key={h.id} style={{ padding: '12px 16px', borderBottom: '1px solid var(--border-subtle)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                    <span style={{ fontWeight: 500, fontSize: 12.5, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      {from} <ArrowRight size={12} color="var(--ink-muted)" /> {to}
                    </span>
                    <span className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                      {h.contextTokensEst} tok vs ~{h.baselineTokensEst} raw
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>{h.payload.results}</div>
                  {h.payload.relevantFiles.length > 0 && (
                    <div className="mono" style={{ fontSize: 10.5, color: 'var(--ink-faint)', marginTop: 4 }}>
                      {h.payload.relevantFiles.join(', ')}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Event log */}
      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>Event log</span>
          <span className="mono" style={{ fontSize: 11, color: 'var(--ink-faint)' }}>{visibleEvents.length}</span>
        </div>
        {visibleEvents.length === 0 ? (
          <div className="surface" style={{ color: 'var(--ink-muted)', fontSize: 12 }}>No events recorded.</div>
        ) : (
          <div className="surface-flush">
            {visibleEvents.map((e) => {
              const isWarn = e.type === 'warning' || e.type === 'error' || e.type === 'task_failed' || e.type === 'approval_requested';
              return (
                <div
                  key={e.id}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '74px 128px minmax(0, 1fr)',
                    gap: 10,
                    padding: '7px 14px',
                    borderBottom: '1px solid var(--border-subtle)',
                    fontSize: 11.5,
                    background: isWarn ? 'rgba(229,169,60,0.05)' : 'transparent',
                  }}
                >
                  <span className="mono" style={{ color: 'var(--ink-faint)' }}>{formatTime(e.createdAt)}</span>
                  <span className="mono" style={{ color: isWarn ? '#ecc06c' : 'var(--ink-muted)' }}>{e.type}</span>
                  <span style={{ color: isWarn ? '#f5dba0' : 'var(--ink-secondary)', wordBreak: 'break-word' }}>{e.message}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
