import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  FileDiff,
  GitBranch,
  History,
  Info,
  LockKeyhole,
  Plus,
  RotateCcw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import {
  blankForgeFields,
  forgeCaseKinds,
  verificationLabel,
  type ForgeCase,
  type ForgeCaseKind,
  type ForgeDiffLine,
  type ForgeDraft,
  type ForgeDraftInput,
  type ForgeFields,
  type ForgeHistory,
  type ForgeIssue,
  type ForgePreview,
  type ForgeSourceType,
} from '@shared/forge';
import { getBridgeAPI } from '../api';
import './forge.css';

const caseLabels: Record<ForgeCaseKind, string> = {
  contains: 'Output contains text',
  contains_all: 'Output contains all terms (comma or line)',
  not_contains: 'Output avoids text',
  manual: 'Manual check',
};

function IssueList({ issues }: { issues: ForgeIssue[] }) {
  if (!issues.length) {
    return (
      <div className="fg-issue">
        <Check size={15} />
        <span><strong>Static checks clean.</strong> Remember: lint does not prove real-world effectiveness.</span>
      </div>
    );
  }
  return (
    <div className="fg-issues">
      {issues.map((issue, idx) => (
        <div
          key={`${issue.code}-${idx}`}
          className={`fg-issue ${issue.severity === 'error' ? 'fg-err' : issue.severity === 'warning' ? 'fg-warn' : ''}`}
        >
          {issue.severity === 'error' ? (
            <ShieldAlert size={15} />
          ) : issue.severity === 'warning' ? (
            <AlertTriangle size={15} />
          ) : (
            <Info size={15} />
          )}
          <span>
            <strong>{issue.severity === 'error' ? 'Fix before approve:' : issue.severity === 'warning' ? 'Warning:' : 'Note:'}</strong>
            {issue.message}
          </span>
        </div>
      ))}
    </div>
  );
}

function emptyDraftInput(): ForgeDraftInput {
  return {
    sourceType: 'manual',
    fields: blankForgeFields(),
    cases: [],
    rawMode: false,
    rawBody: '',
    userReviewed: false,
  };
}

function draftToInput(d: ForgeDraft): ForgeDraftInput {
  return {
    id: d.id,
    skillId: d.skillId,
    baseRevisionId: d.baseRevisionId,
    expectedUpdatedAt: d.updatedAt,
    sourceType: d.sourceType,
    fields: { ...d.fields },
    cases: d.cases.map((c) => ({ ...c })),
    rawMode: d.rawMode,
    rawBody: d.rawBody,
    userReviewed: d.userReviewed,
  };
}

export function ForgeEditor({
  id,
  initialDraft,
  onDone,
  onApproved,
  onCancel,
}: {
  id: string;
  initialDraft: ForgeDraft | null;
  onDone: (message: string) => void;
  onApproved: (skillId: string, version: number) => void;
  onCancel: () => void;
}) {
  const api = getBridgeAPI();
  const [tab, setTab] = useState<'edit' | 'checks' | 'preview'>('edit');
  const [draft, setDraft] = useState<ForgeDraft | null>(initialDraft);
  const [form, setForm] = useState<ForgeDraftInput>(() => (initialDraft ? draftToInput(initialDraft) : emptyDraftInput()));
  const [preview, setPreview] = useState<ForgePreview>();
  const [confirmReviewed, setConfirmReviewed] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [refineIncludeEv, setRefineIncludeEv] = useState(true);
  const [refinePrompt, setRefinePrompt] = useState<{ text: string; redacted: number } | null>(null);

  useEffect(() => {
    setDraft(initialDraft);
    setForm(initialDraft ? draftToInput(initialDraft) : emptyDraftInput());
    setConfirmReviewed(false);
    setConfirmDiscard(false);
    setDirty(false);
    setError('');
    setNotice('');
    setRefinePrompt(null);
    setTab('edit');
  }, [initialDraft?.id]);

  async function refreshPreview(nextForm = form) {
    try {
      const result = await api.previewForgeDraft(id, nextForm);
      setPreview(result);
      return result;
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err).replace(/^.*?Error: /, ''));
      return undefined;
    }
  }

  useEffect(() => {
    const timer = setTimeout(() => {
      void refreshPreview(form);
    }, 180);
    return () => clearTimeout(timer);
  }, [id, form]);

  function patchField<K extends keyof ForgeFields>(key: K, value: ForgeFields[K]) {
    setForm((prev) => ({ ...prev, fields: { ...prev.fields, [key]: value } }));
    setDirty(true);
    setConfirmReviewed(false);
    setNotice('');
  }

  function updateCase(idx: number, patch: Partial<ForgeCase>) {
    setForm((prev) => ({
      ...prev,
      cases: prev.cases.map((c, i) => (i === idx ? { ...c, ...patch } : c)),
    }));
    setDirty(true);
    setNotice('');
  }

  function addCase() {
    if (form.cases.length >= 10) return;
    const item: ForgeCase = {
      id: `case-${Date.now()}-${form.cases.length}`,
      name: `Check ${form.cases.length + 1}`,
      kind: 'contains',
      input: '',
      expected: '',
      failureCase: '',
      sampleOutput: '',
      lastResult: null,
    };
    setForm((prev) => ({ ...prev, cases: [...prev.cases, item] }));
    setDirty(true);
  }

  function removeCase(idx: number) {
    setForm((prev) => ({ ...prev, cases: prev.cases.filter((_, i) => i !== idx) }));
    setDirty(true);
  }

  async function save(silent = false): Promise<ForgeDraft | null> {
    setBusy(true);
    setError('');
    if (!silent) setNotice('');
    try {
      const saved = await api.saveForgeDraft(id, {
        ...form,
        id: draft?.id,
        skillId: draft?.skillId ?? form.skillId ?? null,
        baseRevisionId: draft?.baseRevisionId ?? form.baseRevisionId ?? null,
        expectedUpdatedAt: draft?.updatedAt,
      });
      setDraft(saved);
      setForm(draftToInput(saved));
      setDirty(false);
      if (!silent) setNotice('Private draft saved on this device.');
      return saved;
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err).replace(/^.*?Error: /, ''));
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function approve() {
    if (!confirmReviewed) {
      setError('Confirm that you reviewed this skill before approving.');
      return;
    }
    const saved = dirty || !draft ? await save(true) : draft;
    if (!saved) return;
    setBusy(true);
    setError('');
    try {
      const result = await api.approveForgeDraft(id, saved.id, saved.updatedAt, true);
      onApproved(result.skillId, result.version);
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err).replace(/^.*?Error: /, ''));
    } finally {
      setBusy(false);
    }
  }

  async function discard() {
    if (!draft) {
      onCancel();
      return;
    }
    if (!confirmDiscard) {
      setConfirmDiscard(true);
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api.discardForgeDraft(id, draft.id);
      onDone('Draft discarded.');
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err).replace(/^.*?Error: /, ''));
    } finally {
      setBusy(false);
    }
  }

  async function buildRefinementPrompt() {
    const saved = dirty || !draft ? await save(true) : draft;
    if (!saved) return;
    setBusy(true);
    setError('');
    try {
      const result = await api.forgeRefinementPrompt(id, saved.id, refineIncludeEv);
      setRefinePrompt(result);
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err).replace(/^.*?Error: /, ''));
    } finally {
      setBusy(false);
    }
  }

  const errors = preview?.issues.filter((i) => i.severity === 'error').length ?? 0;
  const warnings = preview?.issues.filter((i) => i.severity === 'warning').length ?? 0;
  const sourceLabels: Record<ForgeSourceType, string> = {
    review: 'Project review',
    note: 'Evolve note',
    experiment: 'Experiment',
    source: 'Saved source',
    skill: 'Existing skill',
    discovery: 'Discovery',
    manual: 'Manual draft',
  };

  return (
    <div className="fg-shell">
      <div className="fg-banner">
        <div>
          <strong>{draft?.skillId ? 'Pending revision' : 'Private skill draft'}</strong> · Source: {sourceLabels[form.sourceType]}
          {dirty ? ' · Unsaved changes' : draft ? ' · Saved locally' : ''}
        </div>
        <span className="fg-badge">
          <LockKeyhole size={12} /> Hidden from Build, Hand off &amp; AI until approved
        </span>
      </div>

      {error && <div className="ev-status" role="alert">{error}</div>}
      {notice && <div className="ev-status" role="status"><Check size={15} /> {notice}</div>}

      <div className="ev-tabs" role="tablist" aria-label="Skill Forge steps">
        <button className="btn" role="tab" aria-pressed={tab === 'edit'} aria-selected={tab === 'edit'} onClick={() => setTab('edit')}>
          Edit draft
        </button>
        <button className="btn" role="tab" aria-pressed={tab === 'checks'} aria-selected={tab === 'checks'} onClick={() => setTab('checks')}>
          Checks &amp; cases
          {errors > 0 && <span className="fg-badge fg-err">{errors}</span>}
          {!errors && warnings > 0 && <span className="fg-badge fg-warn">{warnings}</span>}
        </button>
        <button className="btn" role="tab" aria-pressed={tab === 'preview'} aria-selected={tab === 'preview'} onClick={() => setTab('preview')}>
          Preview &amp; approve
        </button>
      </div>

      {tab === 'edit' && (
        <div className="ev-form">
          <div className="ev-fields">
            <label>
              Skill name
              <input
                className="input"
                maxLength={160}
                placeholder="e.g., CSV export for expense trackers"
                value={form.fields.title}
                onChange={(e) => patchField('title', e.target.value)}
              />
            </label>
            <label>
              Format
              <select
                className="select"
                value={form.rawMode ? 'raw' : 'structured'}
                onChange={(e) => {
                  const raw = e.target.value === 'raw';
                  setForm((prev) => ({
                    ...prev,
                    rawMode: raw,
                    rawBody: raw ? prev.rawBody || preview?.body || prev.fields.steps : prev.rawBody,
                  }));
                  setDirty(true);
                }}
              >
                <option value="structured">Structured sections</option>
                <option value="raw">Raw Markdown</option>
              </select>
            </label>
          </div>

          {form.rawMode ? (
            <label>
              Markdown instructions (kept as plain text; never executed)
              <textarea
                className="input mono"
                rows={12}
                maxLength={64000}
                value={form.rawBody ?? ''}
                onChange={(e) => {
                  setForm((prev) => ({ ...prev, rawBody: e.target.value }));
                  setDirty(true);
                }}
              />
            </label>
          ) : (
            <>
              <label>
                When to use it (trigger keywords)
                <input
                  className="input"
                  maxLength={2000}
                  placeholder="e.g., When building or revising CSV exports for expense reports"
                  value={form.fields.whenToUse}
                  onChange={(e) => patchField('whenToUse', e.target.value)}
                />
              </label>

              <label>
                Steps
                <textarea
                  className="input"
                  rows={6}
                  maxLength={48000}
                  placeholder="Clear, reproducible steps that worked"
                  value={form.fields.steps}
                  onChange={(e) => patchField('steps', e.target.value)}
                />
              </label>

              <div className="fg-grid">
                <label>
                  What to avoid
                  <textarea
                    className="input"
                    rows={3}
                    maxLength={8000}
                    placeholder="Pitfalls or mistakes to skip next time"
                    value={form.fields.avoid}
                    onChange={(e) => patchField('avoid', e.target.value)}
                  />
                </label>
                <label>
                  Expected result
                  <textarea
                    className="input"
                    rows={3}
                    maxLength={4000}
                    placeholder="What good output looks like"
                    value={form.fields.expectedResult}
                    onChange={(e) => patchField('expectedResult', e.target.value)}
                  />
                </label>
              </div>

              <label>
                How to verify
                <textarea
                  className="input"
                  rows={3}
                  maxLength={4000}
                  placeholder="Observable checks a person or test can confirm"
                  value={form.fields.howToVerify}
                  onChange={(e) => patchField('howToVerify', e.target.value)}
                />
              </label>
            </>
          )}

          <label>
            Source reference
            <input
              className="input"
              maxLength={2048}
              placeholder="Review, note, file, or URL this came from"
              value={form.fields.sourceRef}
              onChange={(e) => patchField('sourceRef', e.target.value)}
            />
          </label>

          <details className="fg-details">
            <summary>Optional details · examples, prerequisites, license &amp; evidence</summary>
            <div className="ev-form">
              <div className="fg-grid">
                <label>
                  Examples
                  <textarea className="input" rows={3} maxLength={8000} value={form.fields.examples} onChange={(e) => patchField('examples', e.target.value)} />
                </label>
                <label>
                  Failure cases &amp; limitations
                  <textarea className="input" rows={3} maxLength={6000} value={form.fields.failureCases} onChange={(e) => patchField('failureCases', e.target.value)} />
                </label>
              </div>
              <div className="fg-grid">
                <label>
                  Prerequisites
                  <input className="input" maxLength={4000} placeholder="e.g., Node 22+, UTF-8 CSV" value={form.fields.prerequisites} onChange={(e) => patchField('prerequisites', e.target.value)} />
                </label>
                <label>
                  Dependencies
                  <input className="input" maxLength={4000} placeholder="Helm never installs these automatically" value={form.fields.dependencies} onChange={(e) => patchField('dependencies', e.target.value)} />
                </label>
              </div>
              <div className="fg-grid">
                <label>
                  Compatibility
                  <input className="input" maxLength={2000} placeholder="e.g., Browser apps, Three.js" value={form.fields.compatibility} onChange={(e) => patchField('compatibility', e.target.value)} />
                </label>
                <label>
                  License &amp; rights (leave blank if unknown)
                  <input className="input" maxLength={1000} placeholder="Unknown — keep private" value={form.fields.license} onChange={(e) => patchField('license', e.target.value)} />
                </label>
              </div>
              <div className="fg-grid">
                <label>
                  Author
                  <input className="input" maxLength={200} value={form.fields.author} onChange={(e) => patchField('author', e.target.value)} />
                </label>
                <label>
                  Source URL
                  <input className="input" maxLength={700} placeholder="https://…" value={form.fields.sourceUrl} onChange={(e) => patchField('sourceUrl', e.target.value)} />
                </label>
              </div>
              <label>
                Source revision / commit
                <input className="input" maxLength={120} value={form.fields.sourceRevision} onChange={(e) => patchField('sourceRevision', e.target.value)} />
              </label>
              <label>
                Recorded evidence
                <textarea className="input" rows={3} maxLength={8000} placeholder="Only facts observed in real checks or reviews" value={form.fields.evidence} onChange={(e) => patchField('evidence', e.target.value)} />
              </label>
            </div>
          </details>

          <details className="fg-details">
            <summary>Optional · ask an assistant to tighten this draft</summary>
            <div className="ev-form">
              <p className="fg-small">Helm never calls an assistant automatically. Generate a redacted prompt to review and copy into your preferred assistant.</p>
              <label className="ev-tick">
                <input type="checkbox" checked={refineIncludeEv} onChange={(e) => setRefineIncludeEv(e.target.checked)} />
                Include recorded evidence in the copied prompt
              </label>
              <div className="ev-buttons">
                <button className="btn" type="button" disabled={busy} onClick={() => void buildRefinementPrompt()}>
                  Prepare redacted prompt
                </button>
              </div>
              {refinePrompt && (
                <div className="fg-box">
                  <div className="fg-case-head">
                    <strong>Copy into your assistant ({refinePrompt.redacted} redactions)</strong>
                    <button
                      className="btn"
                      type="button"
                      onClick={() => void navigator.clipboard.writeText(refinePrompt.text).then(() => setNotice('Refinement prompt copied.'))}
                    >
                      <Copy size={13} /> Copy prompt
                    </button>
                  </div>
                  <pre>{refinePrompt.text}</pre>
                </div>
              )}
            </div>
          </details>
        </div>
      )}

      {tab === 'checks' && (
        <div className="ev-form">
          <div>
            <strong>Static lint checks</strong>
            <p className="fg-small">Lint inspects structure, references, duplicate content, unsafe patterns and likely secrets. It runs locally with zero model calls and never executes Markdown commands.</p>
          </div>
          <IssueList issues={preview?.issues ?? []} />

          <div className="fg-case-head">
            <div>
              <strong>Validation cases ({form.cases.length}/10)</strong>
              <p className="fg-small">Test representative sample outputs deterministically without executing shell commands.</p>
            </div>
            <div className="ev-buttons">
              <button className="btn" type="button" disabled={form.cases.length >= 10} onClick={addCase}>
                <Plus size={14} /> Add case
              </button>
              <button className="btn" type="button" disabled={busy} onClick={() => void refreshPreview(form)}>
                Run checks
              </button>
            </div>
          </div>

          {!form.cases.length && <p className="fg-empty-inline">No validation cases yet. Add one to test an expected phrase, failure case, or manual check.</p>}

          {form.cases.map((c, idx) => {
            const evaluated = preview?.caseResults[idx]?.lastResult;
            return (
              <div className="fg-case" key={c.id}>
                <div className="fg-case-head">
                  <strong>{c.name || `Check ${idx + 1}`}</strong>
                  <div className="ev-buttons">
                    {evaluated && (
                      <span
                        className={`fg-badge ${
                          evaluated.status === 'passed'
                            ? 'fg-solid'
                            : evaluated.status === 'failed'
                              ? 'fg-err'
                              : ''
                        }`}
                      >
                        {evaluated.status === 'passed'
                          ? 'Passed'
                          : evaluated.status === 'failed'
                            ? 'Failed'
                            : evaluated.status === 'manual_pending'
                              ? 'Manual pending'
                              : 'Needs sample output'}
                      </span>
                    )}
                    <button className="btn btn-ghost" type="button" aria-label={`Remove ${c.name || 'case'}`} onClick={() => removeCase(idx)}>
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
                <div className="fg-grid">
                  <label>
                    Name
                    <input className="input" maxLength={160} value={c.name} onChange={(e) => updateCase(idx, { name: e.target.value })} />
                  </label>
                  <label>
                    Check type
                    <select className="select" value={c.kind} onChange={(e) => updateCase(idx, { kind: e.target.value as ForgeCaseKind, lastResult: null })}>
                      {forgeCaseKinds.map((k) => (
                        <option key={k} value={k}>{caseLabels[k]}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="fg-grid">
                  <label>
                    Representative input
                    <textarea className="input" maxLength={2000} value={c.input} onChange={(e) => updateCase(idx, { input: e.target.value })} />
                  </label>
                  <label>
                    {c.kind === 'not_contains' ? 'Must NOT contain' : 'Expected output / check'}
                    <textarea className="input" maxLength={1000} value={c.expected} onChange={(e) => updateCase(idx, { expected: e.target.value })} />
                  </label>
                </div>
                <label>
                  Failure case description
                  <input className="input" maxLength={1000} placeholder="What breaks if this skill is skipped or wrong?" value={c.failureCase} onChange={(e) => updateCase(idx, { failureCase: e.target.value })} />
                </label>
                {c.kind === 'manual' ? (
                  <div className="ev-buttons">
                    <button
                      className="btn"
                      type="button"
                      aria-pressed={c.lastResult?.status === 'passed'}
                      onClick={() => updateCase(idx, { lastResult: { status: 'passed', detail: 'Confirmed manually.', checkedAt: new Date().toISOString() } })}
                    >
                      Mark passed
                    </button>
                    <button
                      className="btn"
                      type="button"
                      aria-pressed={c.lastResult?.status === 'failed'}
                      onClick={() => updateCase(idx, { lastResult: { status: 'failed', detail: 'Marked failed manually.', checkedAt: new Date().toISOString() } })}
                    >
                      Mark failed
                    </button>
                  </div>
                ) : (
                  <label>
                    Sample output to test (optional)
                    <textarea
                      className="input mono"
                      maxLength={8000}
                      placeholder="Paste sample output to run this deterministic check locally"
                      value={c.sampleOutput}
                      onChange={(e) => updateCase(idx, { sampleOutput: e.target.value })}
                    />
                  </label>
                )}
                {evaluated && <p className="fg-small">{evaluated.detail}</p>}
              </div>
            );
          })}
        </div>
      )}

      {tab === 'preview' && preview && (
        <div className="ev-form">
          <div className="fg-preview-grid">
            <div className="fg-box">
              <div className="fg-case-head">
                <strong>Approved skill content</strong>
                <span className="fg-badge">{verificationLabel(preview.verificationState)}</span>
              </div>
              <p className="fg-small">Title: {preview.title || '(missing)'}</p>
              <pre>{preview.body || '(empty)'}</pre>
              {preview.source && <p className="fg-small">Source: {preview.source}</p>}
            </div>
            <div className="fg-box">
              <strong>If you later share via helm_skills</strong>
              <p className="fg-small">Approving does <strong>not</strong> share this skill. Sharing stays a separate 1-hour grant on this exact preview:</p>
              <div className="fg-share-text">
                {preview.shareTitle || '(missing)'}
                {'\n\n'}
                {preview.shareExcerpt || '(empty)'}
                {preview.shareShortened ? '…' : ''}
              </div>
              <strong>What stays private</strong>
              <ul className="fg-private-list">
                <li>Unapproved drafts and editing history</li>
                <li>Instructions past the 420-character shared excerpt</li>
                <li>Source links, license notes, provenance &amp; validation cases</li>
                <li>Skill ratings and project reviews</li>
              </ul>
            </div>
          </div>

          <IssueList issues={preview.issues} />

          <label className="ev-tick">
            <input
              type="checkbox"
              checked={confirmReviewed}
              onChange={(e) => setConfirmReviewed(e.target.checked)}
            />
            I reviewed this skill’s instructions, checks and rights (keep unknown licenses private).
          </label>
        </div>
      )}

      <div className="ev-buttons">
        <button className="btn" type="button" disabled={busy} onClick={() => void save(false)}>
          Save draft
        </button>
        {tab === 'preview' ? (
          <button
            className="btn btn-primary"
            type="button"
            disabled={busy || !preview?.canApprove || !confirmReviewed}
            onClick={() => void approve()}
          >
            {draft?.skillId ? 'Approve new version' : 'Approve version'}
          </button>
        ) : (
          <button className="btn btn-primary" type="button" onClick={() => setTab('preview')}>
            Preview &amp; approve
          </button>
        )}
        <button className="btn btn-ghost" type="button" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
        <button className="btn ev-delete" type="button" disabled={busy} onClick={() => void discard()}>
          <Trash2 size={14} /> {confirmDiscard ? 'Confirm discard' : 'Discard'}
        </button>
      </div>
    </div>
  );
}

export function ForgeHistoryView({
  id,
  skillId,
  onOpenDraft,
  onChanged,
}: {
  id: string;
  skillId: string;
  onOpenDraft: (draft: ForgeDraft) => void;
  onChanged: (message: string) => void;
}) {
  const api = getBridgeAPI();
  const [data, setData] = useState<ForgeHistory>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [fromId, setFromId] = useState('');
  const [toId, setToId] = useState('');
  const [diff, setDiff] = useState<{ lines: ForgeDiffLine[]; truncated: boolean }>();
  const [confirmRollback, setConfirmRollback] = useState('');

  async function load() {
    setError('');
    try {
      const next = await api.skillHistory(id, skillId);
      setData(next);
      if (next.revisions.length >= 2) {
        setToId((prev) => prev || next.revisions[0].id);
        setFromId((prev) => prev || next.revisions[1].id);
      } else if (next.revisions.length === 1) {
        setToId(next.revisions[0].id);
        setFromId(next.revisions[0].id);
      }
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err).replace(/^.*?Error: /, ''));
    }
  }

  useEffect(() => {
    void load();
  }, [id, skillId]);

  async function showDiff(a: string, b: string) {
    setFromId(a);
    setToId(b);
    setError('');
    try {
      setDiff(await api.diffSkillRevisions(id, skillId, a, b));
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err).replace(/^.*?Error: /, ''));
    }
  }

  async function startRevision() {
    setBusy(true);
    setError('');
    try {
      const draft = data?.pendingDraft
        ? await api.openForgeDraft(id, data.pendingDraft.id)
        : await api.startForgeFromEntry(id, skillId);
      onOpenDraft(draft);
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err).replace(/^.*?Error: /, ''));
    } finally {
      setBusy(false);
    }
  }

  async function rollback(targetId: string) {
    if (!data?.activeRevisionId) return;
    if (confirmRollback !== targetId) {
      setConfirmRollback(targetId);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await api.rollbackSkill(id, skillId, targetId, data.activeRevisionId);
      setConfirmRollback('');
      setDiff(undefined);
      await load();
      onChanged(`Rolled back by recording v${result.version}. Prior history kept, active ratings cleared and sharing stopped.`);
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err).replace(/^.*?Error: /, ''));
    } finally {
      setBusy(false);
    }
  }

  if (!data && !error) return <p>Loading version history…</p>;

  return (
    <div className="fg-shell">
      {error && <div className="ev-status" role="alert">{error}</div>}
      {data && (
        <>
          <div className="fg-banner">
            <div>
              <strong>{data.title}</strong> · {data.revisions.length} recorded {data.revisions.length === 1 ? 'version' : 'versions'}
            </div>
            <button className="btn btn-primary" disabled={busy} onClick={() => void startRevision()}>
              <GitBranch size={14} /> {data.pendingDraft ? 'Open pending revision' : 'New revision draft'}
            </button>
          </div>

          {data.pendingDraft && (
            <div className="fg-issue">
              <Info size={15} />
              <span>
                <strong>Pending revision saved</strong> (based on v{data.pendingDraft.baseVersion ?? '?'}). The active approved version stays live until you approve the draft.
              </span>
            </div>
          )}

          <div className="fg-rev-list">
            {data.revisions.map((rev) => (
              <div className="fg-rev" key={rev.id}>
                <div className="fg-rev-top">
                  <div className="fg-rev-meta">
                    <span className={`fg-badge ${rev.isActive ? 'fg-solid' : ''}`}>
                      v{rev.version}{rev.isActive ? ' · Active' : ''}
                    </span>
                    <span className="fg-badge">{verificationLabel(rev.verificationState)}</span>
                    <span>{new Date(rev.approvedAt).toLocaleString()}</span>
                  </div>
                  <div className="fg-row-actions">
                    {data.activeRevisionId && !rev.isActive && (
                      <>
                        <button className="btn" disabled={busy} onClick={() => void showDiff(rev.id, data.activeRevisionId!)}>
                          <FileDiff size={13} /> Compare with active
                        </button>
                        <button className="btn" disabled={busy} onClick={() => void rollback(rev.id)}>
                          <RotateCcw size={13} /> {confirmRollback === rev.id ? `Confirm v${rev.version} rollback` : `Roll back to v${rev.version}`}
                        </button>
                      </>
                    )}
                  </div>
                </div>
                <div className="fg-rev-meta">
                  <span>{rev.helped + rev.missed ? `${rev.helped} helped · ${rev.missed} missed (this version)` : 'No ratings for this version'}</span>
                  <span>·</span>
                  <span>{rev.provenance.license.trim() ? `License: ${rev.provenance.license.trim()}` : 'License unknown'}</span>
                  {rev.provenance.author && <><span>·</span><span>By {rev.provenance.author}</span></>}
                  {rev.provenance.originNote && <><span>·</span><span>{rev.provenance.originNote}</span></>}
                </div>
              </div>
            ))}
          </div>

          {data.revisions.length >= 2 && (
            <div className="fg-box">
              <div className="fg-case-head">
                <strong><History size={14} style={{ verticalAlign: '-2px', marginRight: 5 }} /> Compare any two versions</strong>
                <div className="fg-row-actions">
                  <select className="select" aria-label="Compare from version" value={fromId} onChange={(e) => setFromId(e.target.value)}>
                    {data.revisions.map((r) => (
                      <option key={r.id} value={r.id}>v{r.version}{r.isActive ? ' (active)' : ''}</option>
                    ))}
                  </select>
                  <span className="fg-small">→</span>
                  <select className="select" aria-label="Compare to version" value={toId} onChange={(e) => setToId(e.target.value)}>
                    {data.revisions.map((r) => (
                      <option key={r.id} value={r.id}>v{r.version}{r.isActive ? ' (active)' : ''}</option>
                    ))}
                  </select>
                  <button className="btn" type="button" disabled={busy || !fromId || !toId} onClick={() => void showDiff(fromId, toId)}>
                    Show diff
                  </button>
                </div>
              </div>
              {diff && (
                <>
                  <div className="fg-diff">
                    {diff.lines.map((line, i) => (
                      <div key={i} className={line.kind === 'added' ? 'fg-add' : line.kind === 'removed' ? 'fg-del' : 'fg-same'}>
                        {line.kind === 'added' ? '+ ' : line.kind === 'removed' ? '- ' : '  '}
                        {line.text || ' '}
                      </div>
                    ))}
                  </div>
                  {diff.truncated && <p className="fg-small">Diff truncated to the first 400 lines per version.</p>}
                </>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
