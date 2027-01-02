import React, { useState } from 'react';
import { FolderOpen, X } from 'lucide-react';
import type { CreateProjectInput } from '@shared/ipc';

interface NewProjectModalProps {
  onClose: () => void;
  onPickDirectory: () => Promise<string | null>;
  onCreate: (input: CreateProjectInput) => Promise<void>;
}

const PRESETS: Array<{ id: NonNullable<CreateProjectInput['preset']>; title: string; subtitle: string }> = [
  { id: 'relay', title: 'Use my own AI', subtitle: 'Connect an installed assistant or paste replies from a chat. No API key needed.' },
  { id: 'mock-pair', title: 'Mock demo (3 agents)', subtitle: 'No API key required · Architect, Developer, Reviewer' },
  { id: 'codex-claude', title: 'Codex + Claude', subtitle: 'Claude Agent + Codex Builder + Claude API Reviewer' },
  { id: 'antigravity-claude', title: 'Antigravity + Claude', subtitle: 'Google Antigravity sidecar + Claude Agent SDK' },
  { id: 'gemini-openai', title: 'Gemini + OpenAI', subtitle: 'Gemini Strategist + OpenAI Engineer' },
  { id: 'local-cloud', title: 'Local + Cloud hybrid', subtitle: 'Local OpenAI-compatible Scout + Cloud Reviewer' },
  { id: 'empty', title: 'Empty roster', subtitle: 'Configure every agent manually' },
];

export const NewProjectModal: React.FC<NewProjectModalProps> = ({ onClose, onPickDirectory, onCreate }) => {
  const [name, setName] = useState('');
  const [workspacePath, setWorkspacePath] = useState('');
  const [preset, setPreset] = useState<NonNullable<CreateProjectInput['preset']>>('relay');
  const [budgetTokens, setBudgetTokens] = useState(250000);
  const [budgetUsd, setBudgetUsd] = useState(10);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleBrowse = async () => {
    const dir = await onPickDirectory();
    if (dir) {
      setWorkspacePath(dir);
      if (!name) {
        const parts = dir.split(/[\\/]/).filter(Boolean);
        setName(parts[parts.length - 1] ?? 'Workspace');
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workspacePath.trim()) {
      setError('Choose a project folder.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onCreate({
        name: name.trim() || 'Untitled project',
        workspacePath: workspacePath.trim(),
        preset,
        budgetTokens,
        budgetUsd: preset === 'relay' ? 0 : budgetUsd,
        operationMode: 'balanced',
        defaultWorkflowMode: 'sequential',
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onKeyDown={e=>{if (e.key === 'Escape' && !busy) onClose();}}>
      <div className="modal-card new-project" role="dialog" aria-modal="true" aria-label="Open a project">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 15.5, fontWeight: 600 }}>Open a project</h2>
            <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 2 }}>
              Use a trusted folder. External tools run with their own permissions.
            </div>
          </div>
          <button className="btn-icon" aria-label="Close" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 13 }}>
          <div className="field">
            <label htmlFor="folder-path">Project folder</label>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                className="input" autoFocus id="folder-path"
                placeholder="Choose a folder or paste its path"
                value={workspacePath}
                onChange={(e) => setWorkspacePath(e.target.value)}
              />
              <button type="button" className="btn" onClick={handleBrowse}>
                <FolderOpen size={13} /> Browse
              </button>
            </div>
          </div>

          <div className="field">
            <label htmlFor="project-name">Project name</label>
            <input
              className="input"
              id="project-name" placeholder="My project"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="project-setup">How do you want to start?</label>
            <select id="project-setup" className="select" value={preset}
              onChange={e=>setPreset(e.target.value as typeof preset)}>
              {PRESETS.map(p=><option key={p.id} value={p.id}>{p.title}</option>)}
            </select>
            <span className="project-help">{PRESETS.find(p=>p.id===preset)?.subtitle}</span>
          </div>
          <details className="budget-options">
            <summary>Project limits</summary>
          <div className="grid-2">
            <div className="field">
              <label>Token budget</label>
              <input
                className="input mono"
                type="number"
                min={10000}
                step={10000}
                value={budgetTokens}
                onChange={(e) => setBudgetTokens(Number(e.target.value) || 0)}
              />
            </div>
            {preset !== 'relay' && <div className="field">
              <label>USD budget</label>
              <input
                className="input mono"
                type="number"
                min={1}
                step={1}
                value={budgetUsd}
                onChange={(e) => setBudgetUsd(Number(e.target.value) || 0)}
              />
            </div>}
          </div>

          </details>
          {error && <div className="tag tag-err" style={{ padding: '6px 10px', borderRadius: 7 }}>{error}</div>}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Opening…' : 'Open project'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
