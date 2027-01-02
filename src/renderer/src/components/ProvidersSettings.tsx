import React, { useState } from 'react';
import { CheckCircle2, Lock, Trash2, XCircle, AlertTriangle } from 'lucide-react';
import type {
  AuditLogEntry,
  HostSetupStatus,
  HostVerifyResult,
  NativeAgentSession,
  NativeHostId,
  NativeQueueTask,
  ProviderConnectionResult,
  ProviderCredentialStatus,
  ProviderId,
} from '@shared/types';
import { getProviderKindLabel, PROVIDER_CATALOG } from '@shared/providers';
import { formatTime } from '../lib/format';

interface ProvidersSettingsProps {
  relayOnly?: boolean;
  encryptionBackend: string;
  statuses: ProviderCredentialStatus[];
  auditLogs: AuditLogEntry[];
  hosts?: HostSetupStatus[];
  nativeSessions?: NativeAgentSession[];
  nativeTasks?: NativeQueueTask[];
  activeWorkspacePath?: string;
  onSaveConfig: (providerId: ProviderId, apiKey: string, baseUrl: string) => Promise<void>;
  onRevoke: (providerId: ProviderId) => Promise<void>;
  onTest: (providerId: ProviderId) => Promise<ProviderConnectionResult>;
  onConnectHost?: (host: NativeHostId) => Promise<void>;
  onDisconnectHost?: (host: NativeHostId) => Promise<void>;
  onVerifyHost?: (host: NativeHostId) => Promise<HostVerifyResult>;
}

const READINESS_LABELS: Record<HostSetupStatus['readinessState'], { label: string; cls: string }> = {
  available_for_execution: { label: 'execution ready', cls: 'tag-ok' },
  awaiting_user_action: { label: 'awaiting user action', cls: 'tag-warn' },
  session_registered: { label: 'session registered', cls: 'tag-ok' },
  mcp_configured: { label: 'mcp configured', cls: 'tag-warn' },
  installed_unauthenticated: { label: 'installed · not authenticated', cls: 'tag-warn' },
  offline: { label: 'offline', cls: 'tag-err' },
};

const TRIGGER_LABELS: Record<HostSetupStatus['executionTrigger'], string> = {
  automatic_cli: 'Automatic CLI/SDK',
  agent_initiated_inbox: 'Agent-initiated inbox',
  user_assisted_inbox: 'User-assisted inbox',
  unsupported: 'Unsupported',
};

export const ProvidersSettings: React.FC<ProvidersSettingsProps> = ({
  relayOnly,
  encryptionBackend,
  statuses,
  auditLogs,
  hosts = [],
  nativeSessions = [],
  nativeTasks = [],
  activeWorkspacePath,
  onSaveConfig,
  onRevoke,
  onTest,
  onConnectHost,
  onDisconnectHost,
  onVerifyHost,
}) => {
  const [keyDrafts, setKeyDrafts] = useState<Record<string, string>>({});
  const [urlDrafts, setUrlDrafts] = useState<Record<string, string>>({});
  const [testResults, setTestResults] = useState<Record<string, ProviderConnectionResult>>({});
  const [testingId, setTestingId] = useState<string | null>(null);
  const [confirmHost, setConfirmHost] = useState<NativeHostId | null>(null);
  const [verifyResults, setVerifyResults] = useState<Record<string, HostVerifyResult>>({});
  const [verifyingHost, setVerifyingHost] = useState<NativeHostId | null>(null);

  const statusMap = new Map(statuses.map((s) => [s.providerId, s]));

  const handleSave = async (providerId: ProviderId) => {
    await onSaveConfig(providerId, keyDrafts[providerId] ?? '', urlDrafts[providerId] ?? '');
    setKeyDrafts((prev) => ({ ...prev, [providerId]: '' }));
  };

  const handleTest = async (providerId: ProviderId) => {
    setTestingId(providerId);
    try {
      const res = await onTest(providerId);
      setTestResults((prev) => ({ ...prev, [providerId]: res }));
    } finally {
      setTestingId(null);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
      {relayOnly ? (
        <div className="surface">
          <strong>Local Relay only</strong>
          <p>Use Local Relay in the top bar to connect assistants. This project has no API provider fallback.</p>
        </div>
      ) : <>
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h2 style={{ margin: '0 0 3px', fontSize: 16, fontWeight: 600, letterSpacing: '-0.02em' }}>Providers & credentials</h2>
          <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
            Encrypted via OS-backed storage and excluded from renderer logs, prompts, and peer handoffs.
          </div>
        </div>
        <span className="tag mono">
          <Lock size={11} />
          {encryptionBackend}
        </span>
      </div>

      <div className="provider-grid">
        {PROVIDER_CATALOG.map((p) => {
          const st = statusMap.get(p.id);
          const test = testResults[p.id];
          const caps = [
            `Usage: ${p.reportsUsage}`,
            `Cost: ${p.reportsCost}`,
            p.supportsSessionResume ? 'Resume' : null,
            p.supportsPromptCaching ? 'Caching' : null,
          ]
            .filter(Boolean)
            .join(' · ');

          return (
            <div key={p.id} className="provider-cell">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>{p.name}</div>
                  <div className="mono" style={{ fontSize: 10.5, color: 'var(--ink-faint)', marginTop: 1 }}>{p.sdkPackage}</div>
                </div>
                <span className="tag">{getProviderKindLabel(p.kind)}</span>
              </div>

              <div style={{ fontSize: 12, color: 'var(--ink-secondary)', lineHeight: 1.45 }}>{p.description}</div>

              <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>{caps}</div>

              {p.id !== 'mock' && p.id !== 'relay' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input
                      className="input mono"
                      type="password"
                      placeholder={
                        st?.hasSecret
                          ? `Stored (${st.secretHint})`
                          : p.envVarHints[0]
                            ? `${p.envVarHints[0]} (optional if CLI/env)`
                            : 'API key'
                      }
                      value={keyDrafts[p.id] ?? ''}
                      onChange={(e) => setKeyDrafts((prev) => ({ ...prev, [p.id]: e.target.value }))}
                    />
                    <button className="btn btn-sm" style={{ height: 32 }} onClick={() => handleSave(p.id)}>
                      Save
                    </button>
                    {st?.hasSecret && (
                      <button className="btn btn-danger btn-sm" style={{ height: 32 }} onClick={() => onRevoke(p.id)} title="Revoke key">
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>
                  {p.supportsBaseUrl && (
                    <input
                      className="input mono"
                      placeholder={st?.baseUrl || p.defaultBaseUrl || 'Base URL (optional)'}
                      value={urlDrafts[p.id] ?? st?.baseUrl ?? ''}
                      onChange={(e) => setUrlDrafts((prev) => ({ ...prev, [p.id]: e.target.value }))}
                    />
                  )}
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 'auto', paddingTop: 2 }}>
                <span className="mono" style={{ fontSize: 11, color: st?.hasSecret ? 'var(--status-ok)' : 'var(--ink-faint)' }}>
                  {p.id === 'relay' ? 'No credentials' : p.id === 'mock' ? 'Built-in simulator' : st?.hasSecret ? `Saved ${st.secretHint}` : 'Not stored'}
                </span>
                <button className="btn btn-sm" onClick={() => handleTest(p.id)} disabled={testingId === p.id}>
                  {testingId === p.id ? 'Testing…' : 'Test'}
                </button>
              </div>

              {test && (
                <div style={{ fontSize: 11.5, padding: '8px 10px', borderRadius: 6, background: 'var(--bg-code)', border: '1px solid var(--border-subtle)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 500 }}>
                    {test.status === 'connected' ? (
                      <CheckCircle2 size={12} color="var(--status-ok)" />
                    ) : test.status === 'unconfigured' ? (
                      <AlertTriangle size={12} color="#e5a93c" />
                    ) : (
                      <XCircle size={12} color="#ef6b73" />
                    )}
                    <span style={{ textTransform: 'capitalize' }}>{test.status}</span>
                    <span className="mono" style={{ color: 'var(--ink-faint)', marginLeft: 'auto' }}>{test.latencyMs}ms</span>
                  </div>
                  <div style={{ color: 'var(--ink-secondary)', marginTop: 3 }}>{test.message}</div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Universal Sub-Agent MCP Hub */}
      <div className="surface">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, gap: 10, flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontSize: 13, fontWeight: 600 }}>Universal Sub-Agent Hub (Any AI → Every Other AI)</div>
            <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 2 }}>
              Connect this once inside Codex, Claude Code, Antigravity, Cursor, or Gemini CLI. Your active AI automatically sees every other connected AI as callable sub-agents (<span className="mono">helm_team</span>, <span className="mono">helm_delegate</span>, <span className="mono">helm_fanout</span>) and receives compact structured handoffs — using this desktop app&apos;s DPAPI vault when open.
            </div>
          </div>
          <span className="tag mono">MCP Hub</span>
        </div>

        {hosts.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
            {hosts.map((h) => {
              const badge = READINESS_LABELS[h.readinessState];
              const vr = verifyResults[h.host];
              const isConfirming = confirmHost === h.host;
              return (
                <div
                  key={h.host}
                  style={{
                    padding: '10px 12px',
                    borderRadius: 8,
                    background: 'var(--bg-code)',
                    border: '1px solid var(--border-subtle)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5, fontWeight: 600, flexWrap: 'wrap' }}>
                      <span style={{ textTransform: 'capitalize' }}>{h.host}</span>
                      <span className={`tag ${badge.cls}`}>{badge.label}</span>
                      <span className="tag mono" style={{ fontSize: 10 }}>{TRIGGER_LABELS[h.executionTrigger]}</span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      {onVerifyHost && (
                        <button
                          className="btn btn-sm"
                          disabled={verifyingHost === h.host || !activeWorkspacePath}
                          onClick={async () => {
                            setVerifyingHost(h.host);
                            try {
                              const res = await onVerifyHost(h.host);
                              setVerifyResults((prev) => ({ ...prev, [h.host]: res }));
                            } finally {
                              setVerifyingHost(null);
                            }
                          }}
                        >
                          {verifyingHost === h.host ? 'Verifying…' : 'Verify'}
                        </button>
                      )}
                      {h.automatedSupported && onConnectHost && onDisconnectHost && (
                        h.mcpConfigured ? (
                          <button className="btn btn-sm btn-danger" onClick={() => void onDisconnectHost(h.host)}>
                            Disconnect
                          </button>
                        ) : (
                          <button
                            className="btn btn-sm btn-primary"
                            disabled={!activeWorkspacePath}
                            title={!activeWorkspacePath ? 'Open a workspace first' : 'Preview & approve official MCP registration'}
                            onClick={() => setConfirmHost(h.host)}
                          >
                            Connect
                          </button>
                        )
                      )}
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: 10, fontSize: 10.5, color: 'var(--ink-muted)', flexWrap: 'wrap' }} className="mono">
                    <span>installed:{h.installed ? 'yes' : 'no'}</span>
                    <span>mcp:{h.mcpConfigured ? 'yes' : 'no'}</span>
                    <span>session:{h.sessionRegistered ? 'active' : 'none'}</span>
                    <span>auth:{h.authVerified ? 'verified' : 'unverified'}</span>
                    <span>exec:{h.executionReady ? 'ready' : 'manual/no'}</span>
                  </div>

                  <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>{h.triggerNote}</div>
                  <div className="mono" style={{ fontSize: 10.5, color: 'var(--ink-faint)' }}>
                    Config: {h.configPath}{h.backupPath ? ` · Backup on write: ${h.backupPath}` : ''}
                  </div>

                  {isConfirming && onConnectHost && (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                        flexWrap: 'wrap',
                        padding: '8px 10px',
                        borderRadius: 6,
                        background: 'rgba(229,169,60,0.08)',
                        border: '1px solid rgba(229,169,60,0.3)',
                        fontSize: 11.5,
                      }}
                    >
                      <span>
                        Approve modifying <span className="mono">{h.configPath}</span>? Existing servers are preserved and backed up to <span className="mono">.helm.bak</span>.
                      </span>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          className="btn btn-sm btn-primary"
                          onClick={async () => {
                            await onConnectHost(h.host);
                            setConfirmHost(null);
                          }}
                        >
                          Approve & Write
                        </button>
                        <button className="btn btn-sm" onClick={() => setConfirmHost(null)}>
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}

                  {vr && (
                    <div className="mono" style={{ fontSize: 11, color: vr.ok ? 'var(--status-ok)' : '#e5a93c' }}>
                      {vr.message}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <div className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)', marginBottom: 10 }}>
          Registered native sessions: {nativeSessions.length} · Queued tasks: {nativeTasks.length} ({nativeTasks.filter((t) => t.status === 'pending').length} pending)
        </div>

        <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', marginBottom: 5 }}>
          Antigravity (<span className="mono">~/.gemini/antigravity/mcp_config.json</span>):
        </div>
        <pre className="stream-pre" style={{ marginBottom: 10 }}>{`{
  "mcpServers": {
    "helm": {
      "command": "node",
      "args": ["D:/Ai-Bridge/dist-electron/mcp-server.cjs"],
      "env": {
        "HELM_CALLER": "antigravity",
        "HELM_WORKSPACE": "D:/path/to/your/repo"
      }
    }
  }
}`}</pre>

        <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', marginBottom: 5 }}>
          Codex (<span className="mono">~/.codex/config.toml</span>):
        </div>
        <pre className="stream-pre" style={{ marginBottom: 10 }}>{`[mcp_servers.helm]
command = "node"
args = ["D:/Ai-Bridge/dist-electron/mcp-server.cjs"]
[mcp_servers.helm.env]
HELM_CALLER = "codex"
HELM_WORKSPACE = "D:/path/to/your/repo"`}</pre>

        <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', marginBottom: 5 }}>
          Claude Code CLI:
        </div>
        <pre className="stream-pre" style={{ marginBottom: 10 }}>{`claude mcp add helm -e HELM_CALLER=claude -e HELM_WORKSPACE=D:/path/to/your/repo -- node D:/Ai-Bridge/dist-electron/mcp-server.cjs`}</pre>

        <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', marginBottom: 5 }}>
          Add to your repo&apos;s <span className="mono">AGENTS.md</span> / <span className="mono">CLAUDE.md</span> so the active AI knows when to delegate:
        </div>
        <pre className="stream-pre">{`You are the lead orchestrator connected to Helm.
Call helm_team once when starting complex tasks to see available sub-agents.
Delegate scoped planning, reviews, research, or second opinions via helm_delegate (target="auto" or a specific AI) or helm_fanout in parallel.
Pass file names or includeDiff=true rather than full transcripts. Only call helm_get_result if the compact handoff lacks needed detail.
Save durable decisions with helm_memory_write.`}</pre>
      </div>

      </>}
      {/* Audit log */}
      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>Audit log</span>
          <span className="mono" style={{ fontSize: 11, color: 'var(--ink-faint)' }}>{auditLogs.length}</span>
        </div>
        <div className="surface-flush">
          {auditLogs.length === 0 ? (
            <div style={{ padding: 16, color: 'var(--ink-faint)', fontSize: 12 }}>No audit entries yet.</div>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Action</th>
                  <th>Target</th>
                  <th>Decision</th>
                  <th>Detail</th>
                </tr>
              </thead>
              <tbody>
                {auditLogs.slice(0, 25).map((log) => (
                  <tr key={log.id}>
                    <td className="mono" style={{ color: 'var(--ink-faint)', whiteSpace: 'nowrap' }}>{formatTime(log.createdAt)}</td>
                    <td className="mono" style={{ color: 'var(--ink-secondary)' }}>{log.action}</td>
                    <td className="mono" style={{ color: 'var(--ink-muted)', maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{log.target}</td>
                    <td>
                      <span className={`tag ${log.decision === 'denied' || log.decision === 'error' ? 'tag-err' : log.decision === 'approved' || log.decision === 'allowed' ? 'tag-ok' : 'tag-warn'}`}>
                        {log.decision}
                      </span>
                    </td>
                    <td style={{ color: 'var(--ink-secondary)' }}>{log.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};
