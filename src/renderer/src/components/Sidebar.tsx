import React from 'react';
import { Folder, FolderPlus, KeyRound, Trash2, Check, Circle, AlertCircle, X } from 'lucide-react';
import type { ProjectRecord, TaskRecord, WorkflowRunRecord } from '@shared/types';
import { statusColor } from '../lib/format';

interface SidebarProps {
  open: boolean;
  onClose: () => void;
  projects: ProjectRecord[];
  activeProjectId: string | null;
  providersActive: boolean;
  tasks: TaskRecord[];
  runs: WorkflowRunRecord[];
  onSelectProject: (projectId: string) => void;
  onNewProject: () => void;
  onDeleteProject: (projectId: string) => void;
  onOpenProviders: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  open,
  onClose,
  projects,
  activeProjectId,
  providersActive,
  tasks,
  runs,
  onSelectProject,
  onNewProject,
  onDeleteProject,
  onOpenProviders,
}) => {
  const activeTasks = tasks.filter((t) => t.status === 'running' || t.status === 'awaiting_approval' || t.status === 'pending');
  const settledTasks = tasks.filter((t) => t.status === 'completed' || t.status === 'failed' || t.status === 'cancelled');

  return (
    <>
      <div className={`workshop-scrim ${open ? 'open' : ''}`} onClick={onClose} aria-hidden={!open} />
      <aside className={`sidebar-glass ${open ? 'open' : ''}`} aria-label="Projects" aria-hidden={!open} inert={!open}>
        <div className="sidebar-glass-header">
          <span style={{ fontSize: 12.5, fontWeight: 600, letterSpacing: '-0.01em', color: 'var(--ink-primary)' }}>
            Helm
          </span>
          <button className="btn-icon" onClick={onClose} title="Close workshop menu (Esc)">
            <X size={14} />
          </button>
        </div>

        <div className="sidebar-block">
          <button
            className="sidebar-new-btn"
            onClick={() => {
              onNewProject();
              onClose();
            }}
          >
            <FolderPlus size={14} strokeWidth={1.75} />
            <span>Open a project</span>
          </button>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', minHeight: 0, padding: '0 8px' }}>
          <div className="section-heading">Projects</div>
          {projects.length === 0 ? (
            <div style={{ color: 'rgba(161,161,161,0.55)', fontSize: 12, padding: '2px 8px 12px' }}>
              No projects yet
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, marginBottom: 14 }}>
              {projects.map((p) => (
                <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                  <button
                    className={`project-item ${p.id === activeProjectId ? 'active' : ''}`}
                    onClick={() => {
                      onSelectProject(p.id);
                      onClose();
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7, width: '100%' }}>
                      <Folder size={13} strokeWidth={1.75} color={p.id === activeProjectId ? '#ececec' : 'var(--ink-secondary)'} />
                      <span style={{ fontWeight: p.id === activeProjectId ? 500 : 400, fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {p.name}
                      </span>
                    </div>
                    <span className="mono" style={{ fontSize: 10.5, color: 'rgba(161,161,161,0.62)', paddingLeft: 20, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', width: '100%' }}>
                      {p.workspacePath}
                    </span>
                  </button>
                  {p.id === activeProjectId && (
                    <button
                      className="btn-icon"
                      title="Remove project"
                      onClick={() => onDeleteProject(p.id)}
                      style={{ flexShrink: 0 }}
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {(activeTasks.length > 0 || settledTasks.length > 0) && (
            <>
              <div className="sidebar-divider" />
              <div className="section-heading" style={{ marginTop: 8 }}>
                <span>Tasks</span>
                <span className="mono" style={{ color: 'rgba(161,161,161,0.6)', fontSize: 10.5 }}>
                  {settledTasks.length}/{tasks.length}
                </span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 1, marginBottom: 14 }}>
                {activeTasks.map((t) => (
                  <div key={t.id} style={{ display: 'flex', alignItems: 'center', gap: 7, padding: '5px 8px', borderRadius: 6 }}>
                    <span className={`status-dot ${t.status === 'running' ? 'pulse' : ''}`} style={{ background: statusColor(t.status) }} />
                    <span style={{ fontSize: 12, color: 'var(--ink-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {t.title}
                    </span>
                  </div>
                ))}
                {settledTasks.slice(0, 8).map((t) => (
                  <div key={t.id} style={{ display: 'flex', alignItems: 'center', gap: 7, padding: '4px 8px', borderRadius: 6 }}>
                    {t.status === 'completed' ? (
                      <Check size={12} color="var(--status-ok)" />
                    ) : t.status === 'failed' ? (
                      <AlertCircle size={12} color="#ef6b73" />
                    ) : (
                      <Circle size={10} color="var(--ink-muted)" />
                    )}
                    <span style={{ fontSize: 12, color: 'rgba(228,228,228,0.78)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {t.title}
                    </span>
                  </div>
                ))}
              </div>
            </>
          )}

          {runs.length > 0 && (
            <>
              <div className="sidebar-divider" />
              <div className="section-heading" style={{ marginTop: 8 }}>History</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 1, marginBottom: 10 }}>
                {runs.slice(0, 10).map((r) => (
                  <div key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 7, padding: '5px 8px', borderRadius: 6 }}>
                    <span className="status-dot" style={{ background: statusColor(r.status) }} />
                    <span style={{ fontSize: 12, color: 'rgba(228,228,228,0.74)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
                      {r.objective}
                    </span>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>

        <div style={{ padding: '8px 10px', borderTop: '1px solid rgba(255,255,255,0.075)' }}>
          <button
            className={`nav-row ${providersActive ? 'active' : ''}`}
            onClick={() => {
              onOpenProviders();
              onClose();
            }}
          >
            <KeyRound size={14} strokeWidth={1.75} />
            <span>AI settings</span>
          </button>
        </div>
      </aside>
    </>
  );
};
