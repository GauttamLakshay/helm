import type { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  blankForgeFields,
  compileForgeMarkdown,
  compileForgeSource,
  deriveVerificationState,
  diffLines,
  evaluateForgeCases,
  forgeCaseKinds,
  forgeDraftFromDiscovery,
  forgeDraftFromKnowledge,
  forgeDraftFromReview,
  forgeSourceTypes,
  lintForgeSkill,
  parseForgeMarkdown,
  verificationStates,
  type ForgeCase,
  type ForgeDraft,
  type ForgeDraftInput,
  type ForgeDraftSummary,
  type ForgeFields,
  type ForgeHistory,
  type ForgePreview,
  type ForgeProvenance,
  type ForgeRevision,
  type ForgeSourceType,
  type VerificationState,
} from '../shared/forge';
import type { KnowledgeInput } from '../shared/evolve';
import type { HelmDB } from './db';
import { MAX_PAYLOAD } from './evolve';
import { SecurityGuard } from './security';

const clean = (max: number) => z.string().max(max).refine((s) => !s.includes('\0'));

const fieldsSchema = z.strictObject({
  title: clean(160),
  whenToUse: clean(2000),
  steps: clean(48000),
  avoid: clean(8000),
  expectedResult: clean(4000),
  howToVerify: clean(4000),
  sourceRef: clean(2048),
  examples: clean(8000),
  prerequisites: clean(4000),
  dependencies: clean(4000),
  license: clean(1000),
  compatibility: clean(2000),
  failureCases: clean(6000),
  evidence: clean(8000),
  author: clean(200),
  sourceUrl: clean(700),
  sourceRevision: clean(120),
});

const caseSchema = z.strictObject({
  id: z.string().min(1).max(120),
  name: clean(160),
  kind: z.enum(forgeCaseKinds),
  input: clean(2000),
  expected: clean(1000),
  failureCase: clean(1000),
  sampleOutput: clean(8000),
  lastResult: z
    .strictObject({
      status: z.enum(['passed', 'failed', 'manual_pending', 'untested']),
      detail: clean(500),
      checkedAt: z.string().max(64),
    })
    .nullable(),
});

const draftInputSchema = z.strictObject({
  id: z.string().uuid().optional(),
  skillId: z.string().uuid().nullable().optional(),
  baseRevisionId: z.string().uuid().nullable().optional(),
  expectedUpdatedAt: z.iso.datetime().optional(),
  sourceType: z.enum(forgeSourceTypes),
  fields: fieldsSchema,
  cases: z.array(caseSchema).max(10),
  rawMode: z.boolean().optional(),
  rawBody: clean(64000).optional(),
  userReviewed: z.boolean().optional(),
});

export const revisionBackupSchema = z.strictObject({
  skillDigest: z.string().regex(/^[a-f0-9]{64}$/),
  version: z.number().int().min(1).max(100000),
  parentVersion: z.number().int().min(1).max(100000).nullable(),
  isActive: z.boolean(),
  title: clean(160).min(1),
  body: clean(64000).min(1),
  source: clean(2048),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  fields: fieldsSchema.nullable(),
  provenance: z.strictObject({
    sourceType: z.enum(forgeSourceTypes),
    sourceRef: clean(2048),
    sourceUrl: clean(700),
    sourceRevision: clean(120),
    author: clean(200),
    license: clean(1000),
    originNote: clean(1000),
    rolledBackFrom: z.string().max(120).nullable(),
  }),
  cases: z.array(caseSchema).max(10),
  verificationState: z.enum(verificationStates),
  createdAt: z.iso.datetime(),
  approvedAt: z.iso.datetime(),
});
export type RevisionBackup = z.infer<typeof revisionBackupSchema>;

function digestOf(kind: string, title: string, body: string, source: string) {
  return createHash('sha256').update(JSON.stringify([kind, title, body, source])).digest('hex');
}

function compiledOf(input: { fields: ForgeFields; rawMode: boolean; rawBody: string }) {
  const title = input.fields.title.trim().slice(0, 160);
  const body = (input.rawMode ? input.rawBody : compileForgeMarkdown(input.fields)).trim().slice(0, 64000);
  const source = compileForgeSource(input.fields).slice(0, 2048);
  return { title, body, source };
}

function previewShare(title: string, body: string, guard: SecurityGuard) {
  const safeTitle = guard.redact(title).text;
  const chars = Array.from(guard.redact(body).text);
  return {
    shareTitle: safeTitle,
    shareExcerpt: chars.slice(0, 420).join(''),
    shareShortened: chars.length > 420,
  };
}

function parseJson<T>(raw: unknown, fallback: T): T {
  try {
    return typeof raw === 'string' ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export class SkillForge {
  private readonly defaultGuard = new SecurityGuard();

  constructor(private readonly sql: DatabaseSync, private readonly db: HelmDB) {
    sql.exec(`
      CREATE TABLE IF NOT EXISTS skill_revisions (
        id TEXT PRIMARY KEY,
        skill_id TEXT NOT NULL REFERENCES evolve_notes(id) ON DELETE CASCADE,
        project TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        version INTEGER NOT NULL,
        parent_revision_id TEXT,
        is_active INTEGER NOT NULL DEFAULT 0,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        source TEXT NOT NULL,
        digest TEXT NOT NULL,
        fields_json TEXT,
        provenance_json TEXT NOT NULL,
        checks_json TEXT NOT NULL,
        cases_json TEXT NOT NULL,
        verification_state TEXT NOT NULL,
        created_at TEXT NOT NULL,
        approved_at TEXT NOT NULL,
        UNIQUE(skill_id, version)
      );
      CREATE INDEX IF NOT EXISTS skill_revisions_skill ON skill_revisions(skill_id, version DESC);
      CREATE INDEX IF NOT EXISTS skill_revisions_project ON skill_revisions(project, approved_at DESC);

      CREATE TABLE IF NOT EXISTS skill_drafts (
        id TEXT PRIMARY KEY,
        project TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        skill_id TEXT REFERENCES evolve_notes(id) ON DELETE CASCADE,
        base_revision_id TEXT,
        source_type TEXT NOT NULL,
        fields_json TEXT NOT NULL,
        cases_json TEXT NOT NULL,
        raw_mode INTEGER NOT NULL DEFAULT 0,
        raw_body TEXT NOT NULL DEFAULT '',
        user_reviewed INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS skill_drafts_project ON skill_drafts(project, updated_at DESC);

      CREATE TABLE IF NOT EXISTS skill_revision_results (
        revision_id TEXT NOT NULL REFERENCES skill_revisions(id) ON DELETE CASCADE,
        work TEXT NOT NULL,
        verdict TEXT NOT NULL CHECK(verdict IN ('helped', 'missed')),
        PRIMARY KEY(revision_id, work)
      );
    `);
  }

  private assertProject(project: string) {
    if (!this.db.getProject(project)) throw new Error('Unknown project.');
  }

  private existingSkills(project: string) {
    return this.sql
      .prepare("SELECT id, title, body, source, digest, updated FROM evolve_notes WHERE project=? AND kind='Skill'")
      .all(project) as unknown as {
      id: string;
      title: string;
      body: string;
      source: string;
      digest: string;
      updated: string;
    }[];
  }

  private revisionBytes(project: string) {
    const row = this.sql
      .prepare(
        `SELECT coalesce(sum(
          length(title) + length(body) + length(source) +
          coalesce(length(fields_json), 0) + length(provenance_json) +
          length(cases_json) + 256
        ), 0) AS total
         FROM skill_revisions WHERE project=?`
      )
      .get(project)!;
    return Number(row.total);
  }

  private assertBackupBounds(project: string) {
    if (this.db.evolve.size(project).bytes + this.revisionBytes(project) > MAX_PAYLOAD - 65536) {
      throw new Error('Library and skill revision history exceed the 64 MiB backup limit.');
    }
  }

  /**
   * Ensures an approved skill in `evolve_notes` has an up-to-date immutable active revision.
   * Backfills pre-Forge skills and captures direct edits made outside Forge, migrating any
   * current `skill_results` verdicts onto the matching revision without losing history.
   */
  syncSkill(project: string, skillId: string): ForgeRevision {
    this.assertProject(project);
    const note = this.sql
      .prepare("SELECT id, title, body, source, digest, updated FROM evolve_notes WHERE project=? AND id=? AND kind='Skill'")
      .get(project, skillId) as
      | { id: string; title: string; body: string; source: string; digest: string; updated: string }
      | undefined;
    if (!note) throw new Error('Skill not found in this project.');

    const active = this.sql
      .prepare('SELECT * FROM skill_revisions WHERE project=? AND skill_id=? AND is_active=1')
      .get(project, skillId) as Record<string, unknown> | undefined;

    if (active && String(active.digest) === note.digest) {
      return this.mapRevision(active);
    }

    const maxRow = this.sql
      .prepare('SELECT coalesce(max(version), 0) AS v FROM skill_revisions WHERE project=? AND skill_id=?')
      .get(project, skillId)!;
    const nextVersion = Number(maxRow.v) + 1;
    const parsed = parseForgeMarkdown(note.title, note.body, note.source);
    const revId = randomUUID();
    const isInitial = nextVersion === 1;
    const provenance: ForgeProvenance = {
      sourceType: isInitial ? 'skill' : 'skill',
      sourceRef: note.source,
      sourceUrl: parsed.fields.sourceUrl,
      sourceRevision: parsed.fields.sourceRevision,
      author: parsed.fields.author,
      license: parsed.fields.license,
      originNote: isInitial ? 'Recorded from existing project skill' : 'Direct edit outside Skill Forge',
      rolledBackFrom: null,
    };
    const issues = lintForgeSkill({
      fields: parsed.fields,
      body: note.body,
      rawMode: !parsed.structured,
    });

    this.sql.prepare('UPDATE skill_revisions SET is_active=0 WHERE project=? AND skill_id=?').run(project, skillId);
    this.sql
      .prepare(
        `INSERT INTO skill_revisions(
          id, skill_id, project, version, parent_revision_id, is_active,
          title, body, source, digest, fields_json, provenance_json,
          checks_json, cases_json, verification_state, created_at, approved_at
        ) VALUES(?,?,?,?,?,1,?,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(
        revId,
        skillId,
        project,
        nextVersion,
        active ? String(active.id) : null,
        note.title,
        note.body,
        note.source,
        note.digest,
        parsed.structured ? JSON.stringify(parsed.fields) : null,
        JSON.stringify(provenance),
        JSON.stringify(issues),
        '[]',
        'unverified',
        note.updated,
        note.updated
      );

    // Copy current ratings only for initial backfill of a pre-existing skill (same untouched digest).
    if (isInitial) {
      const ratings = this.sql
        .prepare('SELECT work, verdict FROM skill_results WHERE note=?')
        .all(skillId) as unknown as { work: string; verdict: string }[];
      const insertRating = this.sql.prepare(
        'INSERT OR IGNORE INTO skill_revision_results(revision_id, work, verdict) VALUES(?,?,?)'
      );
      for (const r of ratings) insertRating.run(revId, r.work, r.verdict);
    }

    const row = this.sql.prepare('SELECT * FROM skill_revisions WHERE id=?').get(revId) as Record<string, unknown>;
    return this.mapRevision(row);
  }

  /**
   * Syncs all `skill_results` writes for an active revision so history persists when ratings reset.
   */
  recordRating(project: string, skillId: string, work: string, verdict: 'helped' | 'missed' | null) {
    const rev = this.syncSkill(project, skillId);
    if (verdict === null) {
      this.sql.prepare('DELETE FROM skill_revision_results WHERE revision_id=? AND work=?').run(rev.id, work);
    } else {
      this.sql
        .prepare(
          `INSERT INTO skill_revision_results(revision_id, work, verdict) VALUES(?,?,?)
           ON CONFLICT(revision_id, work) DO UPDATE SET verdict=excluded.verdict`
        )
        .run(rev.id, work, verdict);
    }
  }

  /**
   * Lightweight metadata for enriching SkillResult cards without changing `helm_skills`.
   */
  skillMeta(project: string, skillId: string, digest?: string) {
    const active = this.sql
      .prepare('SELECT id, version, digest, verification_state, provenance_json, fields_json, checks_json FROM skill_revisions WHERE project=? AND skill_id=? AND is_active=1')
      .get(project, skillId) as Record<string, unknown> | undefined;
    const pending = this.sql
      .prepare('SELECT 1 FROM skill_drafts WHERE project=? AND skill_id=? LIMIT 1')
      .get(project, skillId);
    if (!active || (digest && String(active.digest) !== digest)) {
      return { hasPendingDraft: Boolean(pending) };
    }
    const prov = parseJson<ForgeProvenance>(active.provenance_json, {
      sourceType: 'skill',
      sourceRef: '',
      sourceUrl: '',
      sourceRevision: '',
      author: '',
      license: '',
      originNote: '',
      rolledBackFrom: null,
    });
    const fields = parseJson<ForgeFields | null>(active.fields_json, null);
    const checks = parseJson<{ severity: string }[]>(active.checks_json, []);
    const failureFirst = fields?.failureCases?.trim().split(/\r?\n/)[0]?.slice(0, 120) ?? '';
    return {
      version: Number(active.version),
      verificationState: String(active.verification_state) as VerificationState,
      licenseKnown: Boolean(prov.license.trim()),
      limitation: failureFirst || (!prov.license.trim() ? 'License unknown' : undefined),
      hasPendingDraft: Boolean(pending),
      lintErrors: checks.filter((c) => c.severity === 'error').length,
      lintWarnings: checks.filter((c) => c.severity === 'warning').length,
    };
  }

  private mapRevision(row: Record<string, unknown>): ForgeRevision {
    const counts = this.sql
      .prepare(
        `SELECT count(*) FILTER (WHERE verdict='helped') AS helped,
                count(*) FILTER (WHERE verdict='missed') AS missed
         FROM skill_revision_results WHERE revision_id=?`
      )
      .get(String(row.id))!;
    return {
      id: String(row.id),
      skillId: String(row.skill_id),
      version: Number(row.version),
      parentRevisionId: row.parent_revision_id ? String(row.parent_revision_id) : null,
      isActive: Boolean(row.is_active),
      title: String(row.title),
      body: String(row.body),
      source: String(row.source),
      digest: String(row.digest),
      fields: parseJson<ForgeFields | null>(row.fields_json, null),
      provenance: parseJson<ForgeProvenance>(row.provenance_json, {
        sourceType: 'skill',
        sourceRef: '',
        sourceUrl: '',
        sourceRevision: '',
        author: '',
        license: '',
        originNote: '',
        rolledBackFrom: null,
      }),
      cases: parseJson<ForgeCase[]>(row.cases_json, []),
      verificationState: String(row.verification_state) as VerificationState,
      issues: parseJson(row.checks_json, []),
      helped: Number(counts.helped),
      missed: Number(counts.missed),
      createdAt: String(row.created_at),
      approvedAt: String(row.approved_at),
    };
  }

  private mapDraft(row: Record<string, unknown>): ForgeDraft {
    const fields = { ...blankForgeFields(), ...parseJson<Partial<ForgeFields>>(row.fields_json, {}) };
    const rawMode = Boolean(row.raw_mode);
    const rawBody = String(row.raw_body ?? '');
    const compiled = compiledOf({ fields, rawMode, rawBody });
    return {
      id: String(row.id),
      project: String(row.project),
      skillId: row.skill_id ? String(row.skill_id) : null,
      baseRevisionId: row.base_revision_id ? String(row.base_revision_id) : null,
      sourceType: String(row.source_type) as ForgeSourceType,
      fields,
      cases: parseJson<ForgeCase[]>(row.cases_json, []),
      compiledBody: compiled.body,
      compiledSource: compiled.source,
      rawMode,
      rawBody,
      userReviewed: Boolean(row.user_reviewed),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private hasSecret(text: string, guard: SecurityGuard) {
    return guard.redact(text).redactedCount > 0;
  }

  listDrafts(project: string, guard: SecurityGuard = this.defaultGuard): ForgeDraftSummary[] {
    this.assertProject(project);
    const rows = this.sql
      .prepare('SELECT * FROM skill_drafts WHERE project=? ORDER BY updated_at DESC, id')
      .all(project) as Record<string, unknown>[];
    const existing = this.existingSkills(project);
    return rows.map((row) => {
      const draft = this.mapDraft(row);
      const digest = digestOf('Skill', draft.fields.title.trim(), draft.compiledBody, draft.compiledSource);
      const issues = lintForgeSkill({
        fields: draft.fields,
        body: draft.compiledBody,
        rawMode: draft.rawMode,
        existingSkills: existing,
        excludeSkillId: draft.skillId,
        candidateDigest: digest,
        hasSecretHit: (t) => this.hasSecret(t, guard),
      });
      let baseVersion: number | null = null;
      if (draft.baseRevisionId) {
        const base = this.sql
          .prepare('SELECT version FROM skill_revisions WHERE id=? AND project=?')
          .get(draft.baseRevisionId, project);
        baseVersion = base ? Number(base.version) : null;
      }
      return {
        id: draft.id,
        skillId: draft.skillId,
        baseVersion,
        title: draft.fields.title.trim() || 'Untitled draft',
        sourceType: draft.sourceType,
        updatedAt: draft.updatedAt,
        errorCount: issues.filter((i) => i.severity === 'error').length,
        warningCount: issues.filter((i) => i.severity === 'warning').length,
      };
    });
  }

  openDraft(project: string, draftId: string): ForgeDraft {
    this.assertProject(project);
    const row = this.sql
      .prepare('SELECT * FROM skill_drafts WHERE project=? AND id=?')
      .get(project, draftId) as Record<string, unknown> | undefined;
    if (!row) throw new Error('Draft not found in this project.');
    return this.mapDraft(row);
  }

  saveDraft(project: string, raw: ForgeDraftInput, guard: SecurityGuard = this.defaultGuard): ForgeDraft {
    this.assertProject(project);
    const parsed = draftInputSchema.safeParse(raw);
    if (!parsed.success) throw new Error('Check draft fields, text lengths and validation cases.');
    const input = parsed.data;
    const now = new Date().toISOString();
    const cases = evaluateForgeCases(input.cases as ForgeCase[], now);
    const rawMode = Boolean(input.rawMode);
    const rawBody = input.rawBody ?? '';
    const compiled = compiledOf({ fields: input.fields, rawMode, rawBody });
    if (compiled.body.length > 64000) throw new Error('Skill content exceeds 64,000 characters.');
    void guard;

    this.sql.exec('BEGIN IMMEDIATE');
    try {
      let skillId: string | null = input.skillId ?? null;
      let baseRevisionId: string | null = input.baseRevisionId ?? null;
      if (skillId) {
        const exists = this.sql
          .prepare("SELECT 1 FROM evolve_notes WHERE project=? AND id=? AND kind='Skill'")
          .get(project, skillId);
        if (!exists) throw new Error('Target skill no longer exists in this project.');
      }
      if (!input.id && skillId) {
        const active = this.syncSkill(project, skillId);
        if (!baseRevisionId || baseRevisionId !== active.id) {
          throw new Error('Start a revision from the current active version.');
        }
      } else if (baseRevisionId) {
        const base = this.sql
          .prepare('SELECT 1 FROM skill_revisions WHERE project=? AND id=? AND skill_id=?')
          .get(project, baseRevisionId, skillId ?? '');
        if (!base) throw new Error('Base revision does not match this skill.');
      }

      if (input.id) {
        const existing = this.sql
          .prepare('SELECT id, updated_at, skill_id, base_revision_id FROM skill_drafts WHERE project=? AND id=?')
          .get(project, input.id) as { id: string; updated_at: string; skill_id: string | null; base_revision_id: string | null } | undefined;
        if (!existing) throw new Error('Draft no longer exists.');
        if (!input.expectedUpdatedAt || existing.updated_at !== input.expectedUpdatedAt) {
          throw new Error('This draft changed elsewhere. Reopen it before saving.');
        }
        skillId = existing.skill_id;
        baseRevisionId = existing.base_revision_id;
        this.sql
          .prepare(
            `UPDATE skill_drafts
             SET source_type=?, fields_json=?, cases_json=?, raw_mode=?, raw_body=?, user_reviewed=?, updated_at=?
             WHERE project=? AND id=?`
          )
          .run(
            input.sourceType,
            JSON.stringify(input.fields),
            JSON.stringify(cases),
            rawMode ? 1 : 0,
            rawBody,
            input.userReviewed ? 1 : 0,
            now,
            project,
            input.id
          );
        this.sql.exec('COMMIT');
        return this.openDraft(project, input.id);
      }

      const id = randomUUID();
      this.sql
        .prepare(
          `INSERT INTO skill_drafts(
            id, project, skill_id, base_revision_id, source_type,
            fields_json, cases_json, raw_mode, raw_body, user_reviewed, created_at, updated_at
          ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`
        )
        .run(
          id,
          project,
          skillId,
          baseRevisionId,
          input.sourceType,
          JSON.stringify(input.fields),
          JSON.stringify(cases),
          rawMode ? 1 : 0,
          rawBody,
          input.userReviewed ? 1 : 0,
          now,
          now
        );
      this.sql.exec('COMMIT');
      return this.openDraft(project, id);
    } catch (err) {
      this.sql.exec('ROLLBACK');
      throw err;
    }
  }

  discardDraft(project: string, draftId: string) {
    this.assertProject(project);
    const result = this.sql.prepare('DELETE FROM skill_drafts WHERE project=? AND id=?').run(project, draftId);
    if (!result.changes) throw new Error('Draft not found.');
  }

  preview(project: string, raw: ForgeDraftInput, guard: SecurityGuard = this.defaultGuard): ForgePreview {
    this.assertProject(project);
    const parsed = draftInputSchema.safeParse(raw);
    if (!parsed.success) throw new Error('Check draft fields, text lengths and validation cases.');
    const input = parsed.data;
    const rawMode = Boolean(input.rawMode);
    const rawBody = input.rawBody ?? '';
    const compiled = compiledOf({ fields: input.fields, rawMode, rawBody });
    const candidateDigest = digestOf('Skill', compiled.title, compiled.body, compiled.source);
    const existing = this.existingSkills(project);
    const issues = lintForgeSkill({
      fields: input.fields,
      body: compiled.body,
      rawMode,
      existingSkills: existing,
      excludeSkillId: input.skillId ?? null,
      candidateDigest,
      hasSecretHit: (t) => this.hasSecret(t, guard),
    });
    const caseResults = evaluateForgeCases(input.cases as ForgeCase[]);
    const verificationState = deriveVerificationState({
      userReviewed: Boolean(input.userReviewed),
      cases: caseResults,
      evidence: input.fields.evidence,
    });
    const share = previewShare(compiled.title, compiled.body, guard);
    const canApprove = !issues.some((i) => i.severity === 'error');
    return {
      title: compiled.title,
      body: compiled.body,
      source: compiled.source,
      ...share,
      issues,
      caseResults,
      verificationState,
      canApprove,
    };
  }

  createDraftFromReview(
    project: string,
    reviewId: string,
    keep: string,
    change: string,
    includeEvidence: boolean
  ): ForgeDraft {
    this.assertProject(project);
    const review = this.db.experience.reviews(this.db, project).find((r) => r.id === reviewId);
    if (!review) throw new Error('Review item not found in this project.');
    if (!keep.trim() && !change.trim()) {
      throw new Error('Write what worked or what you would change first.');
    }
    const fields = forgeDraftFromReview(review, keep.slice(0, 4000), change.slice(0, 4000), includeEvidence);
    return this.saveDraft(project, {
      sourceType: 'review',
      fields,
      cases: [],
      rawMode: false,
      rawBody: '',
      userReviewed: false,
    });
  }

  createDraftFromEntry(project: string, entryId: string): ForgeDraft {
    this.assertProject(project);
    const row = this.sql
      .prepare('SELECT id, kind, title, body, source, updated FROM evolve_notes WHERE project=? AND id=?')
      .get(project, entryId) as (KnowledgeInput & { id: string; updated: string }) | undefined;
    if (!row) throw new Error('Entry not found in this project.');

    if (row.kind === 'Skill') {
      const base = this.syncSkill(project, entryId);
      const structured = base.fields
        ? { fields: { ...base.fields }, rawMode: false, rawBody: '' }
        : forgeDraftFromKnowledge(row);
      return this.saveDraft(project, {
        skillId: entryId,
        baseRevisionId: base.id,
        sourceType: 'skill',
        fields: structured.fields,
        cases: base.cases.map((c) => ({ ...c })),
        rawMode: structured.rawMode,
        rawBody: structured.rawBody,
        userReviewed: false,
      });
    }

    const mapped = forgeDraftFromKnowledge(row);
    if (!mapped.fields.sourceRef) mapped.fields.sourceRef = `Evolve ${row.kind.toLowerCase()} · ${row.id}`;
    return this.saveDraft(project, {
      sourceType: mapped.sourceType,
      fields: mapped.fields,
      cases: [],
      rawMode: mapped.rawMode,
      rawBody: mapped.rawBody,
      userReviewed: false,
    });
  }

  createDraftFromDiscovery(project: string, key: string, entry: KnowledgeInput): ForgeDraft {
    this.assertProject(project);
    const state = this.db.discovery.state(project);
    const item = state.items.find((i) => i.key === key && !i.hidden);
    if (!item) throw new Error('This result is no longer in the inbox.');
    if (entry.source !== item.link || entry.kind !== (item.kind === 'Skill' ? 'Skill' : 'Source')) {
      throw new Error('The source changed. Review it again.');
    }
    const mapped = forgeDraftFromDiscovery(entry, { link: item.link, author: item.author });
    return this.saveDraft(project, {
      sourceType: 'discovery',
      fields: mapped.fields,
      cases: [],
      rawMode: mapped.rawMode,
      rawBody: mapped.rawBody,
      userReviewed: false,
    });
  }

  /**
   * Transactionally approves a private draft into an immutable revision and updates `evolve_notes`.
   * Leaves prior versions intact in history, archives outgoing ratings, and ends active sharing.
   */
  approveDraft(
    project: string,
    draftId: string,
    expectedUpdatedAt: string,
    confirmReviewed: boolean,
    guard: SecurityGuard = this.defaultGuard
  ): { skillId: string; revisionId: string; version: number } {
    this.assertProject(project);
    if (!confirmReviewed) throw new Error('Confirm that you reviewed this skill before approving.');

    this.sql.exec('BEGIN IMMEDIATE');
    try {
      const row = this.sql
        .prepare('SELECT * FROM skill_drafts WHERE project=? AND id=?')
        .get(project, draftId) as Record<string, unknown> | undefined;
      if (!row) throw new Error('Draft not found.');
      const draft = this.mapDraft(row);
      if (draft.updatedAt !== expectedUpdatedAt) {
        throw new Error('This draft changed before approval. Reopen and review it again.');
      }

      const now = new Date().toISOString();
      const cases = evaluateForgeCases(draft.cases, now);
      const compiled = compiledOf(draft);
      const newDigest = digestOf('Skill', compiled.title, compiled.body, compiled.source);
      const existing = this.existingSkills(project);
      const issues = lintForgeSkill({
        fields: draft.fields,
        body: compiled.body,
        rawMode: draft.rawMode,
        existingSkills: existing,
        excludeSkillId: draft.skillId,
        candidateDigest: newDigest,
        hasSecretHit: (t) => this.hasSecret(t, guard),
      });
      const blocking = issues.find((i) => i.severity === 'error');
      if (blocking) throw new Error(blocking.message);

      const bytes = Buffer.byteLength(
        JSON.stringify({ kind: 'Skill', title: compiled.title, body: compiled.body, source: compiled.source, updated: now })
      ) + 1;
      const verificationState = deriveVerificationState({
        userReviewed: true,
        cases,
        evidence: draft.fields.evidence,
      });

      let skillId: string;
      let parentRevisionId: string | null = null;
      let version = 1;

      if (draft.skillId) {
        skillId = draft.skillId;
        const active = this.syncSkill(project, skillId);
        if (!draft.baseRevisionId || active.id !== draft.baseRevisionId) {
          throw new Error('This skill changed after you started this revision. Reopen the draft to compare.');
        }
        // Snapshot outgoing ratings onto the outgoing active revision before evolve_notes update resets skill_results.
        const currentRatings = this.sql
          .prepare('SELECT work, verdict FROM skill_results WHERE note=?')
          .all(skillId) as unknown as { work: string; verdict: string }[];
        const keepRating = this.sql.prepare(
          'INSERT OR IGNORE INTO skill_revision_results(revision_id, work, verdict) VALUES(?,?,?)'
        );
        for (const r of currentRatings) keepRating.run(active.id, r.work, r.verdict);

        if (active.digest === newDigest && JSON.stringify(active.cases) === JSON.stringify(cases)) {
          throw new Error('No changes to approve yet.');
        }

        // Update evolve_notes (fires stop_skill_sharing temp trigger & skill_reset trigger if digest changed).
        this.sql
          .prepare(
            `UPDATE evolve_notes SET title=?, body=?, source=?, updated=?, digest=?, bytes=?
             WHERE project=? AND id=? AND kind='Skill'`
          )
          .run(compiled.title, compiled.body, compiled.source, now, newDigest, bytes, project, skillId);
        // Explicitly revoke sharing and clear active ratings even if only cases changed.
        this.clearShare(skillId);
        this.sql.prepare('DELETE FROM skill_results WHERE note=?').run(skillId);
        this.sql.prepare('UPDATE skill_revisions SET is_active=0 WHERE project=? AND skill_id=?').run(project, skillId);
        parentRevisionId = active.id;
        version = Number(
          this.sql.prepare('SELECT coalesce(max(version),0) AS v FROM skill_revisions WHERE skill_id=?').get(skillId)!.v
        ) + 1;
      } else {
        skillId = randomUUID();
        this.sql
          .prepare(
            `INSERT INTO evolve_notes(kind, title, body, source, updated, digest, bytes, project, id)
             VALUES('Skill', ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(compiled.title, compiled.body, compiled.source, now, newDigest, bytes, project, skillId);
      }

      this.assertBackupBounds(project);

      const revisionId = randomUUID();
      const provenance: ForgeProvenance = {
        sourceType: draft.sourceType,
        sourceRef: draft.fields.sourceRef.trim(),
        sourceUrl: draft.fields.sourceUrl.trim(),
        sourceRevision: draft.fields.sourceRevision.trim(),
        author: draft.fields.author.trim(),
        license: draft.fields.license.trim(),
        originNote: draft.skillId ? 'Approved revision in Skill Forge' : 'Approved draft in Skill Forge',
        rolledBackFrom: null,
      };

      this.sql
        .prepare(
          `INSERT INTO skill_revisions(
            id, skill_id, project, version, parent_revision_id, is_active,
            title, body, source, digest, fields_json, provenance_json,
            checks_json, cases_json, verification_state, created_at, approved_at
          ) VALUES(?,?,?,?,?,1,?,?,?,?,?,?,?,?,?,?,?)`
        )
        .run(
          revisionId,
          skillId,
          project,
          version,
          parentRevisionId,
          compiled.title,
          compiled.body,
          compiled.source,
          newDigest,
          draft.rawMode ? null : JSON.stringify(draft.fields),
          JSON.stringify(provenance),
          JSON.stringify(issues),
          JSON.stringify(cases),
          verificationState,
          draft.createdAt,
          now
        );

      this.sql.prepare('DELETE FROM skill_drafts WHERE project=? AND id=?').run(project, draftId);
      this.sql.prepare('INSERT OR IGNORE INTO evolve_settings(project) VALUES(?)').run(project);
      this.sql.prepare('UPDATE evolve_settings SET revision=revision+1 WHERE project=?').run(project);
      this.sql.exec('COMMIT');
      return { skillId, revisionId, version };
    } catch (err) {
      this.sql.exec('ROLLBACK');
      throw err;
    }
  }

  private clearShare(skillId: string) {
    // TEMP table exists when SkillStore ran on this connection.
    const exists = this.sql
      .prepare("SELECT 1 FROM sqlite_temp_master WHERE type='table' AND name='shared_skills'")
      .get();
    if (exists) this.sql.prepare('DELETE FROM shared_skills WHERE note=?').run(skillId);
  }

  history(project: string, skillId: string, guard: SecurityGuard = this.defaultGuard): ForgeHistory {
    const active = this.syncSkill(project, skillId);
    const rows = this.sql
      .prepare('SELECT * FROM skill_revisions WHERE project=? AND skill_id=? ORDER BY version DESC')
      .all(project, skillId) as Record<string, unknown>[];
    const pendingRow = this.sql
      .prepare('SELECT * FROM skill_drafts WHERE project=? AND skill_id=? ORDER BY updated_at DESC LIMIT 1')
      .get(project, skillId) as Record<string, unknown> | undefined;
    let pendingDraft: ForgeDraftSummary | null = null;
    if (pendingRow) {
      const d = this.mapDraft(pendingRow);
      const issues = lintForgeSkill({
        fields: d.fields,
        body: d.compiledBody,
        rawMode: d.rawMode,
        existingSkills: this.existingSkills(project),
        excludeSkillId: d.skillId,
        candidateDigest: digestOf('Skill', d.fields.title.trim(), d.compiledBody, d.compiledSource),
        hasSecretHit: (t) => this.hasSecret(t, guard),
      });
      pendingDraft = {
        id: d.id,
        skillId: d.skillId,
        baseVersion: active.version,
        title: d.fields.title.trim() || 'Untitled revision',
        sourceType: d.sourceType,
        updatedAt: d.updatedAt,
        errorCount: issues.filter((i) => i.severity === 'error').length,
        warningCount: issues.filter((i) => i.severity === 'warning').length,
      };
    }
    return {
      skillId,
      title: active.title,
      activeRevisionId: active.id,
      revisions: rows.map((r) => this.mapRevision(r)),
      pendingDraft,
    };
  }

  diff(project: string, skillId: string, fromRevisionId: string, toRevisionId: string) {
    this.assertProject(project);
    const get = (id: string) => {
      const row = this.sql
        .prepare('SELECT title, body, source FROM skill_revisions WHERE project=? AND skill_id=? AND id=?')
        .get(project, skillId, id) as { title: string; body: string; source: string } | undefined;
      if (!row) throw new Error('Revision not found for this skill.');
      return `# ${row.title}\n${row.source ? `Source: ${row.source}\n` : ''}\n${row.body}`;
    };
    return diffLines(get(fromRevisionId), get(toRevisionId));
  }

  /**
   * Rolls back by appending a NEW immutable revision copied from targetRevisionId,
   * preserving later history, archiving outgoing feedback, clearing active scores,
   * and terminating any active temporary share.
   */
  rollback(
    project: string,
    skillId: string,
    targetRevisionId: string,
    expectedActiveRevisionId: string,
    guard: SecurityGuard = this.defaultGuard
  ): { revisionId: string; version: number } {
    this.assertProject(project);
    this.sql.exec('BEGIN IMMEDIATE');
    try {
      const active = this.syncSkill(project, skillId);
      if (active.id !== expectedActiveRevisionId) {
        throw new Error('This skill changed. Refresh history before rolling back.');
      }
      const targetRow = this.sql
        .prepare('SELECT * FROM skill_revisions WHERE project=? AND skill_id=? AND id=?')
        .get(project, skillId, targetRevisionId) as Record<string, unknown> | undefined;
      if (!targetRow) throw new Error('Target revision not found for this skill.');
      const target = this.mapRevision(targetRow);
      if (target.id === active.id || (target.digest === active.digest && JSON.stringify(target.cases) === JSON.stringify(active.cases))) {
        throw new Error('This revision matches the current active version.');
      }
      const rollbackFields = target.fields ?? parseForgeMarkdown(target.title, target.body, target.source).fields;
      const rollbackIssues = lintForgeSkill({
        fields: rollbackFields,
        body: target.body,
        rawMode: target.fields === null,
        existingSkills: this.existingSkills(project),
        excludeSkillId: skillId,
        candidateDigest: target.digest,
        hasSecretHit: (t) => this.hasSecret(t, guard),
      });
      const blocking = rollbackIssues.find((i) => i.severity === 'error');
      if (blocking) throw new Error(blocking.message);

      // Preserve current active ratings on active revision before resetting.
      const currentRatings = this.sql
        .prepare('SELECT work, verdict FROM skill_results WHERE note=?')
        .all(skillId) as unknown as { work: string; verdict: string }[];
      const keepRating = this.sql.prepare(
        'INSERT OR IGNORE INTO skill_revision_results(revision_id, work, verdict) VALUES(?,?,?)'
      );
      for (const r of currentRatings) keepRating.run(active.id, r.work, r.verdict);

      const now = new Date().toISOString();
      const bytes = Buffer.byteLength(
        JSON.stringify({ kind: 'Skill', title: target.title, body: target.body, source: target.source, updated: now })
      ) + 1;

      this.sql
        .prepare(
          `UPDATE evolve_notes SET title=?, body=?, source=?, updated=?, digest=?, bytes=?
           WHERE project=? AND id=? AND kind='Skill'`
        )
        .run(target.title, target.body, target.source, now, target.digest, bytes, project, skillId);
      this.assertBackupBounds(project);

      // Never transfer ratings or active sharing onto the newly recorded rollback revision.
      this.sql.prepare('DELETE FROM skill_results WHERE note=?').run(skillId);
      this.clearShare(skillId);
      this.sql.prepare('UPDATE skill_revisions SET is_active=0 WHERE project=? AND skill_id=?').run(project, skillId);

      const nextVersion =
        Number(this.sql.prepare('SELECT coalesce(max(version),0) AS v FROM skill_revisions WHERE skill_id=?').get(skillId)!.v) + 1;
      const newRevisionId = randomUUID();
      const provenance: ForgeProvenance = {
        ...target.provenance,
        originNote: `Rolled back to v${target.version}`,
        rolledBackFrom: target.id,
      };
      // Rollback creates a new revision whose own verification must be confirmed fresh if desired,
      // while preserving target's static lint and test case definitions (without transferring ratings).
      const resetCases = target.cases.map((c) => ({ ...c, lastResult: null }));
      this.sql
        .prepare(
          `INSERT INTO skill_revisions(
            id, skill_id, project, version, parent_revision_id, is_active,
            title, body, source, digest, fields_json, provenance_json,
            checks_json, cases_json, verification_state, created_at, approved_at
          ) VALUES(?,?,?,?,?,1,?,?,?,?,?,?,?,?,?,?,?)`
        )
        .run(
          newRevisionId,
          skillId,
          project,
          nextVersion,
          active.id,
          target.title,
          target.body,
          target.source,
          target.digest,
          target.fields ? JSON.stringify(target.fields) : null,
          JSON.stringify(provenance),
          JSON.stringify(target.issues),
          JSON.stringify(resetCases),
          'user_reviewed',
          now,
          now
        );

      this.sql.prepare('INSERT OR IGNORE INTO evolve_settings(project) VALUES(?)').run(project);
      this.sql.prepare('UPDATE evolve_settings SET revision=revision+1 WHERE project=?').run(project);
      this.sql.exec('COMMIT');
      return { revisionId: newRevisionId, version: nextVersion };
    } catch (err) {
      this.sql.exec('ROLLBACK');
      throw err;
    }
  }

  /**
   * Builds a redacted clipboard prompt to ask a user's chosen assistant to refine a draft.
   * Zero model calls, zero automatic sending, explicit consent.
   */
  refinementPrompt(project: string, draftId: string, includeEvidence: boolean, guard: SecurityGuard = this.defaultGuard) {
    const draft = this.openDraft(project, draftId);
    let redacted = 0;
    const scrub = (value: string, max: number) => {
      const result = guard.redact(value);
      redacted += result.redactedCount;
      const chars = Array.from(result.text);
      return chars.length > max ? chars.slice(0, max).join('') + ' … [excerpt]' : result.text;
    };
    const lines = [
      'Help refine this draft reusable skill into clear, reproducible guidance.',
      'Return concise sections: When to use, Steps, What to avoid, Expected result, How to verify, Failure cases.',
      'Do not invent licenses, benchmarks, test results, or claims of success.',
      'Do not include hidden reasoning, private conversations, or secrets.',
      '',
      `Title: ${scrub(draft.fields.title || 'Untitled', 160)}`,
    ];
    if (draft.fields.whenToUse.trim()) lines.push(`When to use: ${scrub(draft.fields.whenToUse, 600)}`);
    lines.push('', 'Current instructions:', scrub(draft.compiledBody, 2400));
    if (includeEvidence && draft.fields.evidence.trim()) {
      lines.push('', 'Recorded evidence:', scrub(draft.fields.evidence, 1200));
    }
    return { text: lines.join('\n'), redacted };
  }

  /**
   * Ensures an existing skill and its active ratings are captured before a direct Evolve edit.
   */
  beforeDirectEdit(project: string, skillId: string) {
    const exists = this.sql
      .prepare("SELECT 1 FROM evolve_notes WHERE project=? AND id=? AND kind='Skill'")
      .get(project, skillId);
    if (!exists) return;
    const active = this.syncSkill(project, skillId);
    const ratings = this.sql
      .prepare('SELECT work, verdict FROM skill_results WHERE note=?')
      .all(skillId) as unknown as { work: string; verdict: string }[];
    const keep = this.sql.prepare(
      'INSERT OR IGNORE INTO skill_revision_results(revision_id, work, verdict) VALUES(?,?,?)'
    );
    for (const r of ratings) keep.run(active.id, r.work, r.verdict);
  }

  /**
   * Records a direct Evolve edit as a new immutable revision once the row is updated.
   */
  afterDirectEdit(project: string, skillId: string) {
    const exists = this.sql
      .prepare("SELECT 1 FROM evolve_notes WHERE project=? AND id=? AND kind='Skill'")
      .get(project, skillId);
    if (exists) this.syncSkill(project, skillId);
    else this.sql.prepare('UPDATE skill_revisions SET is_active=0 WHERE project=? AND skill_id=?').run(project, skillId);
  }

  /**
   * Exports immutable approved skill revision history for portable v2 `.helmevolve` backups.
   * Excludes ratings (`skill_revision_results`), sharing grants (`shared_skills`), and private drafts.
   */
  exportRevisions(project: string): RevisionBackup[] {
    this.assertProject(project);
    const rows = this.sql
      .prepare(
        `SELECT r.*, n.digest AS skill_digest, p.version AS parent_version
         FROM skill_revisions r
         JOIN evolve_notes n ON n.id = r.skill_id
         LEFT JOIN skill_revisions p ON p.id = r.parent_revision_id
         WHERE r.project = ? AND n.kind = 'Skill'
         ORDER BY n.updated DESC, r.skill_id, r.version ASC`
      )
      .all(project) as Record<string, unknown>[];
    return rows.map((r) => ({
      skillDigest: String(r.skill_digest),
      version: Number(r.version),
      parentVersion: r.parent_version === null || r.parent_version === undefined ? null : Number(r.parent_version),
      isActive: Boolean(r.is_active),
      title: String(r.title),
      body: String(r.body),
      source: String(r.source),
      digest: String(r.digest),
      fields: parseJson<ForgeFields | null>(r.fields_json, null),
      provenance: parseJson<ForgeProvenance>(r.provenance_json, {
        sourceType: 'skill',
        sourceRef: '',
        sourceUrl: '',
        sourceRevision: '',
        author: '',
        license: '',
        originNote: '',
        rolledBackFrom: null,
      }),
      cases: parseJson<ForgeCase[]>(r.cases_json, []),
      verificationState: String(r.verification_state) as VerificationState,
      createdAt: String(r.created_at),
      approvedAt: String(r.approved_at),
    }));
  }

  /**
   * Restores approved skill revision provenance/history from a v2 backup without overwriting
   * existing local entries, transferring ratings, or reviving any temporary sharing grants.
   */
  importRevisions(project: string, revisions: RevisionBackup[]) {
    if (!revisions.length) return 0;
    const bySkill = new Map<string, RevisionBackup[]>();
    for (const rev of revisions) {
      const list = bySkill.get(rev.skillDigest) ?? [];
      list.push(rev);
      bySkill.set(rev.skillDigest, list);
    }
    let added = 0;
    for (const [skillDigest, list] of bySkill) {
      const note = this.sql
        .prepare("SELECT id FROM evolve_notes WHERE project=? AND kind='Skill' AND digest=?")
        .get(project, skillDigest) as { id: string } | undefined;
      if (!note) continue;
      const existingCount = Number(
        this.sql.prepare('SELECT count(*) AS n FROM skill_revisions WHERE skill_id=?').get(note.id)!.n
      );
      if (existingCount > 0) continue; // Never overwrite local revision history.

      const versionToId = new Map<number, string>();
      const sorted = [...list].sort((a, b) => a.version - b.version);
      const seenVersions = new Set<number>();
      let chosenActiveId: string | null = null;
      let highestMatchingId: string | null = null;
      for (const rev of sorted) {
        if (seenVersions.has(rev.version)) {
          throw new Error('Backup contains duplicate revision versions.');
        }
        seenVersions.add(rev.version);
        const expectedDigest = digestOf('Skill', rev.title, rev.body, rev.source);
        if (expectedDigest !== rev.digest) {
          throw new Error('Backup contains a damaged skill revision digest.');
        }
        const id = randomUUID();
        versionToId.set(rev.version, id);
        if (rev.digest === skillDigest) {
          highestMatchingId = id;
          if (rev.isActive) chosenActiveId = id;
        }
        const parentId = rev.parentVersion !== null ? versionToId.get(rev.parentVersion) ?? null : null;
        const issues = lintForgeSkill({
          fields: rev.fields ?? parseForgeMarkdown(rev.title, rev.body, rev.source).fields,
          body: rev.body,
          rawMode: rev.fields === null,
        });
        this.sql
          .prepare(
            `INSERT INTO skill_revisions(
              id, skill_id, project, version, parent_revision_id, is_active,
              title, body, source, digest, fields_json, provenance_json,
              checks_json, cases_json, verification_state, created_at, approved_at
            ) VALUES(?,?,?,?,?,0,?,?,?,?,?,?,?,?,?,?,?)`
          )
          .run(
            id,
            note.id,
            project,
            rev.version,
            parentId,
            rev.title,
            rev.body,
            rev.source,
            rev.digest,
            rev.fields ? JSON.stringify(rev.fields) : null,
            JSON.stringify(rev.provenance),
            JSON.stringify(issues),
            JSON.stringify(rev.cases),
            rev.verificationState,
            rev.createdAt,
            rev.approvedAt
          );
        added++;
      }
      const activeId = chosenActiveId ?? highestMatchingId;
      if (activeId) {
        this.sql.prepare('UPDATE skill_revisions SET is_active=1 WHERE project=? AND id=?').run(project, activeId);
      }
      // Guarantee an active row matching current skill digest if imported history lacked one.
      this.syncSkill(project, note.id);
    }
    return added;
  }
}
