import React, { useState } from 'react';
import { Pin, Plus, Trash2, AlertTriangle } from 'lucide-react';
import type { MemoryEntry, MemoryHealthInfo } from '@shared/types';
import type { SaveMemoryInput } from '@shared/ipc';

interface MemoryPanelProps {
  projectId: string;
  memory: MemoryEntry[];
  health?: MemoryHealthInfo[];
  onSaveMemory: (input: SaveMemoryInput) => Promise<void>;
  onDeleteMemory: (id: string) => Promise<void>;
}

export const MemoryPanel: React.FC<MemoryPanelProps> = ({ projectId, memory, health = [], onSaveMemory, onDeleteMemory }) => {
  const healthMap = new Map(health.map((h) => [h.entryId, h]));
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<MemoryEntry['category']>('decision');
  const [content, setContent] = useState('');
  const [pinned, setPinned] = useState(true);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !content.trim()) return;
    await onSaveMemory({ projectId, category, title, content, pinned });
    setTitle('');
    setContent('');
  };

  const totalTokens = memory.reduce((sum, m) => sum + m.tokenEst, 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div className="surface">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>Project memory</span>
          <span className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>~{totalTokens} tokens</span>
        </div>
        <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginBottom: 12 }}>
          Durable architectural decisions and constraints shared concisely across agents.
        </div>

        <form onSubmit={handleAdd} style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
          <div className="grid-2">
            <input className="input" placeholder="Short title" value={title} onChange={(e) => setTitle(e.target.value)} />
            <div style={{ display: 'flex', gap: 8 }}>
              <select className="select" value={category} onChange={(e) => setCategory(e.target.value as MemoryEntry['category'])}>
                <option value="decision">Decision</option>
                <option value="architecture">Architecture</option>
                <option value="constraint">Constraint</option>
                <option value="convention">Convention</option>
                <option value="bugfix">Bugfix</option>
                <option value="summary">Summary</option>
              </select>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--ink-secondary)', whiteSpace: 'nowrap', cursor: 'pointer' }}>
                <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} style={{ accentColor: '#d4d4d4' }} />
                Pin
              </label>
            </div>
          </div>
          <textarea className="textarea" placeholder="Concise decision or rule (secrets auto-redacted)..." value={content} onChange={(e) => setContent(e.target.value)} />
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="submit" className="btn btn-primary btn-sm">
              <Plus size={12} /> Add memory
            </button>
          </div>
        </form>
      </div>

      <div className="surface-flush">
        {memory.length === 0 ? (
          <div style={{ padding: 20, color: 'var(--ink-faint)', fontSize: 12 }}>
            No entries yet. Decisions from completed handoffs are added automatically.
          </div>
        ) : (
          memory.map((m) => {
            const h = healthMap.get(m.id);
            return (
              <div key={m.id} style={{ padding: '12px 16px', borderBottom: '1px solid var(--border-subtle)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4, flexWrap: 'wrap', gap: 6 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                    {m.pinned && <Pin size={11} color="var(--ink-secondary)" />}
                    <span style={{ fontWeight: 500, fontSize: 12.5 }}>{m.title}</span>
                    <span className="tag">{m.category}</span>
                    {h?.stale && (
                      <span className="tag tag-warn">
                        <AlertTriangle size={10} /> stale: {h.staleFiles.join(', ')}
                      </span>
                    )}
                    {h && h.contradictionIds.length > 0 && (
                      <span className="tag tag-err">contradiction flagged</span>
                    )}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className="mono" style={{ fontSize: 10.5, color: 'var(--ink-faint)' }}>~{m.tokenEst} tok</span>
                    <button className="btn-icon" onClick={() => onDeleteMemory(m.id)} title="Delete">
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>{m.content}</div>
                {h && (h.source || h.fileRefs.length > 0) && (
                  <div className="mono" style={{ fontSize: 10.5, color: 'var(--ink-faint)', marginTop: 4 }}>
                    source: {h.source}{h.fileRefs.length > 0 ? ` · refs: ${h.fileRefs.join(', ')}` : ''}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
