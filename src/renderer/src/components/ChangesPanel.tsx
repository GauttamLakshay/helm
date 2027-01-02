import { CompactLog } from './Toolbox';
import React, { useEffect, useState } from 'react';
import { GitBranch, Camera, RotateCcw, Play, RefreshCw, AlertTriangle, Lock } from 'lucide-react';
import type { FileLockRecord, GitStatusInfo, SnapshotRecord, TaskTestResult } from '@shared/types';
import { formatTime, parseDiffLines } from '../lib/format';

interface ChangesPanelProps {
  projectId: string;
  git: GitStatusInfo;
  snapshots: SnapshotRecord[];
  locks: FileLockRecord[];
  defaultTestCommand: string;
  onRefreshGit: () => Promise<void>;
  onGetDiff: (relPath: string) => Promise<string>;
  onCreateSnapshot: (label: string) => Promise<void>;
  onRollbackSnapshot: (snapshotId: string) => Promise<{ restoredFiles: string[]; message: string }>;
  onRunTests: (command?: string) => Promise<TaskTestResult>;
}

export const ChangesPanel: React.FC<ChangesPanelProps> = ({
  projectId,
  git,
  snapshots,
  locks,
  defaultTestCommand,
  onRefreshGit,
  onGetDiff,
  onCreateSnapshot,
  onRollbackSnapshot,
  onRunTests,
}) => {
  const [selectedFile, setSelectedFile] = useState<string>('');
  const [diffText, setDiffText] = useState<string>('');
  const [testCmd, setTestCmd] = useState(defaultTestCommand);
  const [testResult, setTestResult] = useState<TaskTestResult | null>(null);
  const [testBusy, setTestBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [snapLabel, setSnapLabel] = useState('');

  useEffect(() => {
    setTestCmd(defaultTestCommand);
  }, [defaultTestCommand, projectId]);

  useEffect(() => {
    let alive = true;
    onGetDiff(selectedFile)
      .then((text) => {
        if (alive) setDiffText(text);
      })
      .catch((err) => {
        if (alive) setDiffText(String(err));
      });
    return () => {
      alive = false;
    };
  }, [selectedFile, projectId, git.changedFiles.length]);

  const handleRunTests = async () => {
    setTestBusy(true);
    setStatusMsg(null);
    try {
      setTestResult(await onRunTests(testCmd));
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setTestBusy(false);
    }
  };

  const handleSnapshot = async () => {
    await onCreateSnapshot(snapLabel.trim() || `Snapshot ${new Date().toLocaleTimeString()}`);
    setSnapLabel('');
    setStatusMsg('Workspace snapshot saved.');
  };

  const handleRollback = async (snapshotId: string) => {
    const res = await onRollbackSnapshot(snapshotId);
    setStatusMsg(res.message);
    await onRefreshGit();
  };

  const diffLines = parseDiffLines(diffText);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
      {/* Split diff viewer */}
      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ fontSize: 13, fontWeight: 600 }}>Diff viewer</span>
            <span className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <GitBranch size={11} />
              {git.isGitRepo ? `${git.branch || 'detached'}${git.headRef ? ` @ ${git.headRef}` : ''}` : 'Not a Git repo'}
            </span>
          </div>
          <button className="btn btn-sm btn-ghost" onClick={onRefreshGit}>
            <RefreshCw size={12} /> Refresh
          </button>
        </div>

        {git.conflicts.length > 0 && (
          <div className="tag tag-err" style={{ marginBottom: 10, padding: '6px 10px', borderRadius: 7 }}>
            <AlertTriangle size={12} /> Merge conflict: {git.conflicts.join(', ')}
          </div>
        )}

        {locks.length > 0 && (
          <div style={{ marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 11.5, color: 'var(--ink-secondary)' }}>
            <Lock size={11} color="#e5a93c" />
            <span>Active locks:</span>
            {locks.map((l) => (
              <span key={l.filePath} className="tag mono">{l.filePath}</span>
            ))}
          </div>
        )}

        <div className="surface-flush" style={{ display: 'grid', gridTemplateColumns: '230px minmax(0, 1fr)' }}>
          <div style={{ borderRight: '1px solid var(--border-subtle)', background: 'var(--bg-sidebar)', maxHeight: 460, overflowY: 'auto', padding: 6 }}>
            <button
              onClick={() => setSelectedFile('')}
              className={`project-item ${selectedFile === '' ? 'active' : ''}`}
            >
              <span className="mono" style={{ fontSize: 11.5 }}>All unstaged changes</span>
            </button>
            {git.changedFiles.length === 0 ? (
              <div style={{ padding: '8px 8px', fontSize: 11.5, color: 'var(--ink-faint)' }}>Working tree clean</div>
            ) : (
              git.changedFiles.map((f) => (
                <button
                  key={f.path}
                  onClick={() => setSelectedFile(f.path)}
                  className={`project-item ${selectedFile === f.path ? 'active' : ''}`}
                  style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}
                >
                  <span className="mono" style={{ fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {f.path}
                  </span>
                  <span className="mono" style={{ fontSize: 10, color: 'var(--ink-faint)', flexShrink: 0 }}>
                    +{f.additions}/-{f.deletions}
                  </span>
                </button>
              ))
            )}
          </div>

          <div className="diff-view">
            {diffText.trim().length === 0 ? (
              <div style={{ padding: 18, color: 'var(--ink-faint)', fontSize: 12 }}>
                {git.isGitRepo ? 'No diff output for this selection.' : 'Initialize a Git repository in this workspace to inspect unified diffs.'}
              </div>
            ) : (
              diffLines.map((line, i) => (
                <div key={i} className={`diff-line ${line.kind}`}>
                  {line.text || ' '}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Test runner */}
      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>Test runner</span>
          {testResult && (
            <span className={`tag ${testResult.passed ? 'tag-ok' : 'tag-err'}`}>
              {testResult.summary}
            </span>
          )}
        </div>
        <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
          <input
            className="input mono"
            placeholder="npm test"
            value={testCmd}
            onChange={(e) => setTestCmd(e.target.value)}
          />
          <button className="btn btn-primary" onClick={handleRunTests} disabled={testBusy || !testCmd.trim()}>
            <Play size={12} /> {testBusy ? 'Running…' : 'Run tests'}
          </button>
        </div>
        {statusMsg && <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginBottom: 8 }}>{statusMsg}</div>}
        {testResult?.outputTail && <CompactLog input={testResult.outputTail}/> }
        {testResult && <pre className="stream-pre">{testResult.outputTail || '(no output)'}</pre>}
      </div>

      {/* Snapshots ledger */}
      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>Snapshots & rollback</span>
          <span className="mono" style={{ fontSize: 11, color: 'var(--ink-faint)' }}>{snapshots.length}</span>
        </div>
        <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
          <input
            className="input"
            placeholder="Snapshot label (optional)"
            value={snapLabel}
            onChange={(e) => setSnapLabel(e.target.value)}
          />
          <button className="btn" onClick={handleSnapshot}>
            <Camera size={12} /> Save snapshot
          </button>
        </div>

        <div className="surface-flush">
          {snapshots.length === 0 ? (
            <div style={{ padding: 16, color: 'var(--ink-faint)', fontSize: 12 }}>
              Snapshots are recorded automatically before every workflow run.
            </div>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Label</th>
                  <th>Files</th>
                  <th>Ref</th>
                  <th>Created</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {snapshots.map((s) => (
                  <tr key={s.id}>
                    <td style={{ fontWeight: 500 }}>{s.label}</td>
                    <td className="mono" style={{ color: 'var(--ink-secondary)' }}>{s.fileCount}</td>
                    <td className="mono" style={{ color: 'var(--ink-muted)' }}>{s.gitRef || 'manifest-only'}</td>
                    <td className="mono" style={{ color: 'var(--ink-faint)' }}>{formatTime(s.createdAt)}</td>
                    <td style={{ textAlign: 'right' }}>
                      <button className="btn btn-sm" onClick={() => handleRollback(s.id)}>
                        <RotateCcw size={11} /> Restore
                      </button>
                    </td>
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
