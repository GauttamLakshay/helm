import React, { useState } from 'react';
import { Plus, Trash2, SlidersHorizontal, Power, X, GripVertical } from 'lucide-react';
import type { AgentConfig, AgentRoleId, ProviderId, ReasoningLevel } from '@shared/types';
import type { SaveAgentInput } from '@shared/ipc';
import { getProviderKindLabel, PROVIDER_BY_ID, PROVIDER_CATALOG } from '@shared/providers';
import { ROLE_BY_ID, ROLE_TEMPLATES } from '@shared/roles';

interface AgentConfigDrawerProps {
  children?: React.ReactNode;
  relayOnly?: boolean;
  projectId: string;
  agents: AgentConfig[];
  providerStatuses?: Record<string, 'connected' | 'unconfigured' | 'unavailable' | 'error'>;
  onSaveAgent: (input: SaveAgentInput) => Promise<void>;
  onDeleteAgent: (agentId: string) => Promise<void>;
  onReorderAgents?: (orderedIds: string[]) => Promise<void>;
}

const ALL_TOOLS = [
  'read_file',
  'write_file',
  'apply_patch',
  'search_workspace',
  'git_status',
  'git_diff',
  'git_log',
  'run_tests',
  'propose_plan',
  'report_findings',
];

export const AgentConfigDrawer: React.FC<AgentConfigDrawerProps> = ({
  children,
  relayOnly,
  projectId,
  agents,
  providerStatuses,
  onSaveAgent,
  onDeleteAgent,
  onReorderAgents,
}) => {
  const [editing, setEditing] = useState<SaveAgentInput | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);

  const handleDrop = async (targetId: string) => {
    if (!dragId || dragId === targetId || !onReorderAgents) {
      setDragId(null);
      return;
    }
    const ids = agents.map((a) => a.id);
    const fromIdx = ids.indexOf(dragId);
    const toIdx = ids.indexOf(targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    ids.splice(fromIdx, 1);
    ids.splice(toIdx, 0, dragId);
    setDragId(null);
    await onReorderAgents(ids);
  };

  const openNew = () => {
    const role = ROLE_TEMPLATES[1];
    setEditing({
      projectId,
      name: 'New Developer',
      providerId: relayOnly ? 'relay' : 'mock',
      model: relayOnly ? 'builder' : PROVIDER_BY_ID.mock.defaultModels[1],
      role: role.id,
      instructions: role.defaultInstructions,
      reasoningLevel: role.defaultReasoning,
      tokenBudget: 60000,
      maxOutputTokens: 2048,
      permissions: { ...role.defaultPermissions },
      tools: [...role.defaultTools],
      enabled: true,
      accentColor: role.accentColor,
    });
  };

  const openEdit = (a: AgentConfig) => {
    setEditing({
      id: a.id,
      projectId: a.projectId,
      name: a.name,
      providerId: a.providerId,
      model: a.model,
      role: a.role,
      customRoleLabel: a.customRoleLabel,
      instructions: a.instructions,
      reasoningLevel: a.reasoningLevel,
      tokenBudget: a.tokenBudget,
      maxOutputTokens: a.maxOutputTokens,
      permissions: { ...a.permissions },
      tools: [...a.tools],
      enabled: a.enabled,
      accentColor: a.accentColor,
    });
  };

  const applyRoleTemplate = (roleId: AgentRoleId) => {
    if (!editing) return;
    const tpl = ROLE_BY_ID[roleId];
    setEditing({
      ...editing,
      role: roleId,
      instructions: tpl.defaultInstructions,
      reasoningLevel: tpl.defaultReasoning,
      permissions: { ...tpl.defaultPermissions },
      tools: [...tpl.defaultTools],
      accentColor: tpl.accentColor,
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setBusy(true);
    try {
      await onSaveAgent(editing);
      setEditing(null);
    } finally {
      setBusy(false);
    }
  };

  const toggleEnabled = async (a: AgentConfig) => {
    await onSaveAgent({
      id: a.id,
      projectId: a.projectId,
      name: a.name,
      providerId: a.providerId,
      model: a.model,
      role: a.role,
      customRoleLabel: a.customRoleLabel,
      instructions: a.instructions,
      reasoningLevel: a.reasoningLevel,
      tokenBudget: a.tokenBudget,
      maxOutputTokens: a.maxOutputTokens,
      permissions: a.permissions,
      tools: a.tools,
      enabled: !a.enabled,
      accentColor: a.accentColor,
    });
  };

  return (
    <aside className="right-panel">
      <div className="inspector-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
          <span style={{ fontSize: 12.5, fontWeight: 600 }}>Agents</span>
          <span className="mono" style={{ fontSize: 11, color: 'var(--ink-faint)' }}>
            {agents.filter((a) => a.enabled).length}/{agents.length}
          </span>
        </div>
        <button className="btn-icon" onClick={openNew} title="Add agent">
          <Plus size={14} />
        </button>
      </div>

      <div style={{ flex: 1, overflowY: 'auto' }}>
        {children}
        {agents.length === 0 && (
          <div style={{ color: 'var(--ink-faint)', fontSize: 12, padding: 18, textAlign: 'center' }}>
            No agents configured yet.
          </div>
        )}
        {agents.map((a) => {
          const prov = PROVIDER_BY_ID[a.providerId];
          const role = ROLE_BY_ID[a.role];
          return (
            <div
              key={a.id}
              className="inspector-row"
              draggable={Boolean(onReorderAgents)}
              onDragStart={() => setDragId(a.id)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => void handleDrop(a.id)}
              onDragEnd={() => setDragId(null)}
              style={{
                opacity: dragId === a.id ? 0.5 : a.enabled ? 1 : 0.48,
                cursor: onReorderAgents ? 'grab' : 'default',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
                  {onReorderAgents && <GripVertical size={11} color="var(--ink-faint)" style={{ flexShrink: 0 }} />}
                  {(() => {
                    const pStatus = providerStatuses?.[a.providerId];
                    const dotColor = !a.enabled
                      ? 'var(--ink-faint)'
                      : pStatus === 'connected'
                        ? 'var(--status-ok)'
                        : pStatus === 'unconfigured'
                          ? '#e5a93c'
                          : pStatus === 'unavailable' || pStatus === 'error'
                            ? '#ef6b73'
                            : 'var(--ink-muted)';
                    const dotTitle = !a.enabled
                      ? 'Disabled'
                      : pStatus
                        ? `Provider status: ${pStatus}`
                        : 'Status not probed yet (click Test in Providers & vault)';
                    return <span className="status-dot" title={dotTitle} style={{ background: dotColor }} />;
                  })()}
                  <span style={{ fontSize: 12.5, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {a.name}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 1, flexShrink: 0 }}>
                  <button className="btn-icon" onClick={() => toggleEnabled(a)} title={a.enabled ? 'Disable' : 'Enable'}>
                    <Power size={11} />
                  </button>
                  <button className="btn-icon" onClick={() => openEdit(a)} title="Configure">
                    <SlidersHorizontal size={11} />
                  </button>
                  <button className="btn-icon" onClick={() => onDeleteAgent(a.id)} title="Remove">
                    <Trash2 size={11} />
                  </button>
                </div>
              </div>

              <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)', marginTop: 4, paddingLeft: 13 }}>
                {a.customRoleLabel || role.label} · {getProviderKindLabel(prov.kind)}
              </div>

              <div className="mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)', marginTop: 3, paddingLeft: 13 }}>
                {a.model}
              </div>

              <div style={{ fontSize: 10.5, color: 'var(--ink-faint)', marginTop: 4, paddingLeft: 13 }}>
                {(a.tokenBudget / 1000).toFixed(0)}k budget · {a.permissions.writeWorkspace ? 'Write' : 'Read-only'}
                {a.permissions.runTests ? ' · Tests' : ''}
              </div>
            </div>
          );
        })}
      </div>

      {editing && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>
                {editing.id ? 'Configure agent' : 'Add agent'}
              </h3>
              <button className="btn-icon" onClick={() => setEditing(null)}>
                <X size={15} />
              </button>
            </div>
            <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
              <div className="grid-2">
                <div className="field">
                  <label>Name</label>
                  <input
                    className="input"
                    required
                    value={editing.name}
                    onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label>Role</label>
                  <select
                    className="select"
                    value={editing.role}
                    onChange={(e) => applyRoleTemplate(e.target.value as AgentRoleId)}
                  >
                    {ROLE_TEMPLATES.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid-2">
                <div className="field">
                  <label>Provider</label>
                  <select
                    className="select"
                    value={editing.providerId}
                    onChange={(e) => {
                      const nextPid = e.target.value as ProviderId;
                      setEditing({
                        ...editing,
                        providerId: nextPid,
                        model: PROVIDER_BY_ID[nextPid].defaultModels[0] ?? '',
                      });
                    }}
                  >
                    {PROVIDER_CATALOG.filter(p => !relayOnly || p.id === 'relay').map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({getProviderKindLabel(p.kind)})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>{editing.providerId === 'relay' ? 'Relay channel' : 'Model'}</label>
                  <input
                    className="input mono"
                    list="ab-model-suggestions"
                    {...(editing.providerId === 'relay' ? { required: true, pattern: '[a-z][a-z0-9_\\-]{0,47}', title: 'Lowercase channel name, e.g. builder' } : {})}
                    value={editing.model}
                    onChange={(e) => setEditing({ ...editing, model: e.target.value })}
                  />
                  <datalist id="ab-model-suggestions">
                    {PROVIDER_BY_ID[editing.providerId].defaultModels.map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                </div>
              </div>

              <div className="grid-3">
                <div className="field">
                  <label>Reasoning</label>
                  <select
                    className="select"
                    value={editing.reasoningLevel}
                    onChange={(e) => setEditing({ ...editing, reasoningLevel: e.target.value as ReasoningLevel })}
                  >
                    <option value="none">Default</option>
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                  </select>
                </div>
                <div className="field">
                  <label>Token budget</label>
                  <input
                    className="input mono"
                    type="number"
                    min={1000}
                    step={5000}
                    value={editing.tokenBudget}
                    onChange={(e) => setEditing({ ...editing, tokenBudget: Number(e.target.value) || 10000 })}
                  />
                </div>
                <div className="field">
                  <label>Max output</label>
                  <input
                    className="input mono"
                    type="number"
                    min={256}
                    step={256}
                    value={editing.maxOutputTokens ?? 2048}
                    onChange={(e) => setEditing({ ...editing, maxOutputTokens: Number(e.target.value) || 2048 })}
                  />
                </div>
              </div>

              <div className="field">
                <label>Instructions</label>
                <textarea
                  className="textarea"
                  value={editing.instructions}
                  onChange={(e) => setEditing({ ...editing, instructions: e.target.value })}
                />
              </div>

              <div className="field">
                <label>Workspace permissions</label>
                <div className="grid-2" style={{ gap: 6, fontSize: 12, color: 'var(--ink-secondary)' }}>
                  {(
                    [
                      ['readWorkspace', 'Read workspace files'],
                      ['writeWorkspace', 'Write workspace files'],
                      ['runCommands', 'Run shell commands'],
                      ['runTests', 'Run project tests'],
                      ['gitWrite', 'Git branch/commit write'],
                      ['networkAccess', 'Allow network access'],
                      ['requireApprovalForWrite', 'Require write approval'],
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key} style={{ display: 'flex', alignItems: 'center', gap: 6, margin: 0, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={editing.permissions[key]}
                        onChange={(e) =>
                          setEditing({
                            ...editing,
                            permissions: { ...editing.permissions, [key]: e.target.checked },
                          })
                        }
                        style={{ accentColor: '#d4d4d4' }}
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="field">
                <label>Tools</label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                  {ALL_TOOLS.map((tool) => {
                    const active = editing.tools.includes(tool);
                    return (
                      <button
                        type="button"
                        key={tool}
                        className={`tag mono ${active ? 'tag-active' : ''}`}
                        style={{ cursor: 'pointer' }}
                        onClick={() =>
                          setEditing({
                            ...editing,
                            tools: active ? editing.tools.filter((t) => t !== tool) : [...editing.tools, tool],
                          })
                        }
                      >
                        {tool}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
                <button type="button" className="btn" onClick={() => setEditing(null)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  {busy ? 'Saving…' : 'Save agent'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </aside>
  );
};
