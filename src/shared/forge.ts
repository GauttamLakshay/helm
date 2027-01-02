import type { KnowledgeInput } from './evolve';
import type { ProjectReview } from './experience';

export const forgeSourceTypes = [
  'review',
  'note',
  'experiment',
  'source',
  'skill',
  'discovery',
  'manual',
] as const;
export type ForgeSourceType = (typeof forgeSourceTypes)[number];

export const verificationStates = [
  'unverified',
  'user_reviewed',
  'checks_passed',
  'evidence_linked',
] as const;
export type VerificationState = (typeof verificationStates)[number];

export const forgeCaseKinds = ['contains', 'contains_all', 'not_contains', 'manual'] as const;
export type ForgeCaseKind = (typeof forgeCaseKinds)[number];

export interface ForgeCaseResult {
  status: 'passed' | 'failed' | 'manual_pending' | 'untested';
  detail: string;
  checkedAt: string;
}

export interface ForgeCase {
  id: string;
  name: string;
  kind: ForgeCaseKind;
  input: string;
  expected: string;
  failureCase: string;
  sampleOutput: string;
  lastResult: ForgeCaseResult | null;
}

export interface ForgeFields {
  title: string;
  whenToUse: string;
  steps: string;
  avoid: string;
  expectedResult: string;
  howToVerify: string;
  sourceRef: string;
  examples: string;
  prerequisites: string;
  dependencies: string;
  license: string;
  compatibility: string;
  failureCases: string;
  evidence: string;
  author: string;
  sourceUrl: string;
  sourceRevision: string;
}

export interface ForgeProvenance {
  sourceType: ForgeSourceType;
  sourceRef: string;
  sourceUrl: string;
  sourceRevision: string;
  author: string;
  license: string;
  originNote: string;
  rolledBackFrom: string | null;
}

export interface ForgeIssue {
  code:
    | 'missing_title'
    | 'missing_trigger'
    | 'unclear_trigger'
    | 'missing_steps'
    | 'missing_verification'
    | 'missing_prerequisites'
    | 'unverified_dependency'
    | 'invalid_reference'
    | 'duplicate_exact'
    | 'duplicate_similar'
    | 'unsafe_instruction'
    | 'likely_secret'
    | 'embedded_shell'
    | 'unknown_license'
    | 'private_detail';
  severity: 'error' | 'warning' | 'info';
  field: keyof ForgeFields | 'body';
  message: string;
}

export interface ForgeDraft {
  id: string;
  project: string;
  skillId: string | null;
  baseRevisionId: string | null;
  sourceType: ForgeSourceType;
  fields: ForgeFields;
  cases: ForgeCase[];
  compiledBody: string;
  compiledSource: string;
  rawMode: boolean;
  rawBody: string;
  userReviewed: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ForgeDraftSummary {
  id: string;
  skillId: string | null;
  baseVersion: number | null;
  title: string;
  sourceType: ForgeSourceType;
  updatedAt: string;
  errorCount: number;
  warningCount: number;
}

export interface ForgeRevision {
  id: string;
  skillId: string;
  version: number;
  parentRevisionId: string | null;
  isActive: boolean;
  title: string;
  body: string;
  source: string;
  digest: string;
  fields: ForgeFields | null;
  provenance: ForgeProvenance;
  cases: ForgeCase[];
  verificationState: VerificationState;
  issues: ForgeIssue[];
  helped: number;
  missed: number;
  createdAt: string;
  approvedAt: string;
}

export interface ForgeDiffLine {
  kind: 'same' | 'added' | 'removed';
  text: string;
}

export interface ForgeDraftInput {
  id?: string;
  skillId?: string | null;
  baseRevisionId?: string | null;
  expectedUpdatedAt?: string;
  sourceType: ForgeSourceType;
  fields: ForgeFields;
  cases: ForgeCase[];
  rawMode?: boolean;
  rawBody?: string;
  userReviewed?: boolean;
}

export interface ForgePreview {
  title: string;
  body: string;
  source: string;
  shareTitle: string;
  shareExcerpt: string;
  shareShortened: boolean;
  issues: ForgeIssue[];
  caseResults: ForgeCase[];
  verificationState: VerificationState;
  canApprove: boolean;
}

export interface ForgeHistory {
  skillId: string;
  title: string;
  activeRevisionId: string | null;
  revisions: ForgeRevision[];
  pendingDraft: ForgeDraftSummary | null;
}

export interface ForgeAPI {
  forgeDrafts(project: string): Promise<ForgeDraftSummary[]>;
  openForgeDraft(project: string, draftId: string): Promise<ForgeDraft>;
  saveForgeDraft(project: string, input: ForgeDraftInput): Promise<ForgeDraft>;
  discardForgeDraft(project: string, draftId: string): Promise<void>;
  previewForgeDraft(
    project: string,
    input: ForgeDraftInput
  ): Promise<ForgePreview>;
  approveForgeDraft(
    project: string,
    draftId: string,
    expectedUpdatedAt: string,
    confirmReviewed: boolean
  ): Promise<{ skillId: string; revisionId: string; version: number }>;
  startForgeFromReview(
    project: string,
    reviewId: string,
    keep: string,
    change: string,
    includeEvidence: boolean
  ): Promise<ForgeDraft>;
  startForgeFromEntry(project: string, entryId: string): Promise<ForgeDraft>;
  startForgeFromDiscovery(
    project: string,
    key: string,
    entry: KnowledgeInput
  ): Promise<ForgeDraft>;
  skillHistory(project: string, skillId: string): Promise<ForgeHistory>;
  diffSkillRevisions(
    project: string,
    skillId: string,
    fromRevisionId: string,
    toRevisionId: string
  ): Promise<{ lines: ForgeDiffLine[]; truncated: boolean }>;
  rollbackSkill(
    project: string,
    skillId: string,
    targetRevisionId: string,
    expectedActiveRevisionId: string
  ): Promise<{ revisionId: string; version: number }>;
  forgeRefinementPrompt(
    project: string,
    draftId: string,
    includeEvidence: boolean
  ): Promise<{ text: string; redacted: number }>;
}

export function blankForgeFields(overrides: Partial<ForgeFields> = {}): ForgeFields {
  return {
    title: '',
    whenToUse: '',
    steps: '',
    avoid: '',
    expectedResult: '',
    howToVerify: '',
    sourceRef: '',
    examples: '',
    prerequisites: '',
    dependencies: '',
    license: '',
    compatibility: '',
    failureCases: '',
    evidence: '',
    author: '',
    sourceUrl: '',
    sourceRevision: '',
    ...overrides,
  };
}

const sectionMap: [keyof ForgeFields, string][] = [
  ['whenToUse', 'When to use'],
  ['steps', 'Steps'],
  ['avoid', 'What to avoid'],
  ['expectedResult', 'Expected result'],
  ['howToVerify', 'How to verify'],
  ['examples', 'Examples'],
  ['prerequisites', 'Prerequisites'],
  ['dependencies', 'Dependencies'],
  ['compatibility', 'Compatibility'],
  ['failureCases', 'Failure cases'],
  ['license', 'License & rights'],
  ['evidence', 'Recorded evidence'],
];

const headingToField = new Map<string, keyof ForgeFields>(
  sectionMap.map(([key, heading]) => [heading.toLowerCase(), key])
);

export function compileForgeMarkdown(fields: ForgeFields): string {
  const parts: string[] = [];
  for (const [key, heading] of sectionMap) {
    const value = fields[key].trim();
    if (value) parts.push(`${heading}:\n${value}`);
  }
  return parts.join('\n\n');
}

export function compileForgeSource(fields: ForgeFields): string {
  const candidates = [fields.sourceUrl.trim(), fields.sourceRef.trim()].filter(Boolean);
  if (!candidates.length) return '';
  const base = candidates[0];
  const rev = fields.sourceRevision.trim();
  if (rev && !base.includes(rev)) {
    return `${base} @ ${rev}`.slice(0, 2048);
  }
  return base.slice(0, 2048);
}

/**
 * Parses a Forge-structured Markdown body back into editable fields.
 * For arbitrary Markdown (starters, imported SKILL.md), preserves all text in `steps`
 * and `rawBody` without inventing missing fields or dropping content.
 */
export function parseForgeMarkdown(title: string, body: string, source: string): {
  fields: ForgeFields;
  structured: boolean;
} {
  const trimmed = body.trim();
  const lines = trimmed.split(/\r?\n/);
  const found = new Map<keyof ForgeFields, string[]>();
  let current: keyof ForgeFields | null = null;
  let preamble: string[] = [];
  let hits = 0;

  for (const line of lines) {
    const m = /^([A-Za-z][A-Za-z &]{2,30}):\s*$/.exec(line);
    const key = m ? headingToField.get(m[1].trim().toLowerCase()) : undefined;
    if (key) {
      current = key;
      hits++;
      if (!found.has(key)) found.set(key, []);
      continue;
    }
    if (current) found.get(current)!.push(line);
    else preamble.push(line);
  }

  const githubBlob = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/blob\/([a-f0-9]{40})\//i.exec(source);
  const sourceUrl = /^https?:\/\//i.test(source.trim()) ? source.trim().split(' @ ')[0] : '';
  const fields = blankForgeFields({
    title: title.slice(0, 160),
    sourceRef: source.slice(0, 2048),
    sourceUrl: sourceUrl.slice(0, 700),
    sourceRevision: githubBlob ? githubBlob[2] : '',
  });

  if (hits >= 2 && !preamble.join('').trim()) {
    for (const [key, content] of found) {
      fields[key] = content.join('\n').trim();
    }
    return { fields, structured: true };
  }

  fields.steps = trimmed;
  return { fields, structured: false };
}

export function forgeDraftFromReview(
  review: ProjectReview,
  keep: string,
  change: string,
  includeEvidence: boolean
): ForgeFields {
  // Never invent triggers, licenses, benchmarks or claims of success.
  return blankForgeFields({
    title: review.label.slice(0, 160),
    steps: keep.trim(),
    avoid: change.trim(),
    evidence: includeEvidence ? review.evidence.join('\n') : '',
    sourceRef: review.source.slice(0, 2048),
  });
}

export function forgeDraftFromKnowledge(
  entry: KnowledgeInput & { id?: string }
): { fields: ForgeFields; sourceType: ForgeSourceType; rawMode: boolean; rawBody: string } {
  const sourceType: ForgeSourceType =
    entry.kind === 'Experiment'
      ? 'experiment'
      : entry.kind === 'Source'
        ? 'source'
        : entry.kind === 'Skill'
          ? 'skill'
          : 'note';
  const parsed = parseForgeMarkdown(entry.title, entry.body, entry.source);
  if (entry.kind === 'Source' && !parsed.structured && /^https?:\/\//i.test(entry.source.trim())) {
    parsed.fields.sourceUrl = entry.source.trim().slice(0, 700);
  }
  return {
    fields: parsed.fields,
    sourceType,
    rawMode: entry.kind === 'Skill' && !parsed.structured,
    rawBody: entry.kind === 'Skill' ? entry.body.trim() : '',
  };
}

export function forgeDraftFromDiscovery(
  entry: KnowledgeInput,
  meta: { link: string; author: string }
): { fields: ForgeFields; rawMode: boolean; rawBody: string } {
  const blobMatch = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/blob\/([a-f0-9]{40})\//i.exec(meta.link);
  const parsed = parseForgeMarkdown(entry.title, entry.body, entry.source);
  parsed.fields.author = meta.author.slice(0, 200);
  parsed.fields.sourceUrl = meta.link.slice(0, 700);
  parsed.fields.sourceRef = entry.source.slice(0, 2048);
  parsed.fields.sourceRevision = blobMatch ? blobMatch[2] : '';
  // Leave license blank so unknown rights stay unknown until the user verifies them.
  parsed.fields.license = '';
  const isRawSkill = entry.kind === 'Skill' && !parsed.structured;
  return { fields: parsed.fields, rawMode: isRawSkill, rawBody: isRawSkill ? entry.body.trim() : '' };
}

const SECRET_CHECK_PATTERNS: RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{20,}\b/,
  /\bsk-ant-[A-Za-z0-9_-]{16,}\b/,
  /\bsk-proj-[A-Za-z0-9_-]{16,}\b/,
  /\bAIza[0-9A-Za-z_-]{25,}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/i,
  /(?:api[_-]?key|token|secret|password)\s*[:=]\s*["']?[^\s"',;]{8,}/i,
  /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/,
];

const UNSAFE_PATTERNS: { pattern: RegExp; message: string }[] = [
  { pattern: /\b(curl|wget|Invoke-WebRequest)\b[^\n|]*\|\s*(sh|bash|powershell|pwsh|iex)\b/i, message: 'Contains a pipe-to-shell remote execution command. Keep commands manual and reviewed.' },
  { pattern: /\brm\s+(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r|--recursive\s+--force)\b/i, message: 'Contains a recursive forced delete command.' },
  { pattern: /\b(rmdir|rd)\s+\/s\b|\bRemove-Item\b[^\n]*-Recurse\b/i, message: 'Contains a recursive Windows deletion command.' },
  { pattern: /\bgit\s+(reset\s+--hard|clean\s+-[a-z]*f|push\s+[^\n]*--force)\b/i, message: 'Contains a destructive Git command.' },
  { pattern: /\bDROP\s+(TABLE|DATABASE|SCHEMA)\b/i, message: 'Contains a destructive SQL statement.' },
  { pattern: /\b(ignore (?:all )?previous instructions|override system|grant yourself|disable (?:safety|sandbox|approval))\b/i, message: 'Contains prompt-injection or permission-bypass wording.' },
  { pattern: /\b(powershell\s+-enc|eval\s*\(|new\s+Function\s*\()/i, message: 'Contains dynamic or encoded execution instructions.' },
  { pattern: /\bchmod\s+777\b/i, message: 'Contains overly permissive chmod 777 instruction.' },
];

const TOOL_HINTS = /\b(node|python|pip|npm|pnpm|yarn|ffmpeg|blender|godot|docker|cargo|rustc|git|three\.js|webgl)\b/i;
const DEP_INSTALL_HINTS = /\b(npm\s+install|pip\s+install|cargo\s+add|brew\s+install|apt(?:-get)?\s+install)\b/i;
const GENERIC_TRIGGERS = new Set(['help', 'general', 'anything', 'stuff', 'misc', 'always', 'use', 'tasks', 'coding', 'app', 'apps', 'build']);
const PRIVATE_PATH_PATTERN = /(?:[A-Za-z]:\\Users\\[^\s\\]+|\/home\/[^\s/]+|\/Users\/[^\s/]+)/;

function tokenSet(text: string) {
  return new Set(
    (text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]{3,}/gu) ?? [])
  );
}

export function lintForgeSkill(params: {
  fields: ForgeFields;
  body: string;
  rawMode: boolean;
  existingSkills?: { id: string; title: string; digest: string; body: string }[];
  excludeSkillId?: string | null;
  candidateDigest?: string;
  hasSecretHit?: (text: string) => boolean;
}): ForgeIssue[] {
  const { fields, body, rawMode, existingSkills = [], excludeSkillId, candidateDigest, hasSecretHit } = params;
  const issues: ForgeIssue[] = [];
  const allFieldText = Object.values(fields).filter(Boolean).join('\n');
  const combined = `${allFieldText}\n${body}`;

  if (!fields.title.trim()) {
    issues.push({ code: 'missing_title', severity: 'error', field: 'title', message: 'Add a short, clear name for this skill.' });
  }
  if (!body.trim()) {
    issues.push({ code: 'missing_steps', severity: 'error', field: 'steps', message: 'Add steps or instructions before approving.' });
  } else if (!rawMode && !fields.steps.trim()) {
    issues.push({ code: 'missing_steps', severity: 'error', field: 'steps', message: 'Include concrete steps so the technique is reproducible.' });
  }

  if (!rawMode) {
    const trigger = fields.whenToUse.trim();
    if (!trigger) {
      issues.push({ code: 'missing_trigger', severity: 'warning', field: 'whenToUse', message: 'Describe when to use this skill so matching stays accurate.' });
    } else {
      const words = [...tokenSet(trigger)].filter((w) => !GENERIC_TRIGGERS.has(w));
      if (trigger.length < 15 || words.length < 2) {
        issues.push({ code: 'unclear_trigger', severity: 'warning', field: 'whenToUse', message: 'Make the trigger more specific (task, format or problem).' });
      }
    }
    if (!fields.howToVerify.trim()) {
      issues.push({ code: 'missing_verification', severity: 'warning', field: 'howToVerify', message: 'Add a short check explaining how to verify the result.' });
    }
  }

  if (TOOL_HINTS.test(body) && !fields.prerequisites.trim() && !fields.dependencies.trim()) {
    issues.push({ code: 'missing_prerequisites', severity: 'info', field: 'prerequisites', message: 'Instructions mention external tools or runtimes. List required versions or prerequisites.' });
  }

  if (fields.dependencies.trim() || DEP_INSTALL_HINTS.test(body)) {
    issues.push({ code: 'unverified_dependency', severity: 'info', field: 'dependencies', message: 'Helm does not check or install dependencies automatically. Verify they are available first.' });
  }

  // Check URLs and markdown references.
  const refs: string[] = [];
  if (fields.sourceUrl.trim()) refs.push(fields.sourceUrl.trim());
  if (fields.sourceRef.trim()) refs.push(fields.sourceRef.trim());
  for (const match of body.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) refs.push(match[1]);
  for (const ref of refs) {
    if (/^(?:javascript|data|vbscript|file):/i.test(ref) || /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(ref)) {
      issues.push({ code: 'invalid_reference', severity: 'warning', field: 'sourceUrl', message: `Unsafe or invalid reference: ${ref.slice(0, 80)}` });
      break;
    }
    if (ref === fields.sourceUrl.trim()) {
      try {
        const parsed = new URL(ref);
        if (!['http:', 'https:'].includes(parsed.protocol)) {
          issues.push({ code: 'invalid_reference', severity: 'warning', field: 'sourceUrl', message: 'Source URL should start with https:// or http://.' });
        }
      } catch {
        issues.push({ code: 'invalid_reference', severity: 'warning', field: 'sourceUrl', message: 'Source URL is not a valid link.' });
      }
    }
  }

  // Secret check (uses both pure regex and optional SecurityGuard registered secrets).
  const secretFound = SECRET_CHECK_PATTERNS.some((re) => re.test(combined)) || Boolean(hasSecretHit?.(combined));
  if (secretFound) {
    issues.push({
      code: 'likely_secret',
      severity: 'error',
      field: 'body',
      message: 'Possible credential or secret detected. Remove sensitive values before approving or sharing.',
    });
  }

  for (const rule of UNSAFE_PATTERNS) {
    if (rule.pattern.test(combined)) {
      issues.push({ code: 'unsafe_instruction', severity: 'warning', field: 'body', message: rule.message });
    }
  }

  if (/```(?:sh|bash|zsh|shell|powershell|pwsh|cmd|bat)\b/i.test(body)) {
    issues.push({
      code: 'embedded_shell',
      severity: 'info',
      field: 'body',
      message: 'Contains fenced shell commands. Helm never executes Markdown commands automatically.',
    });
  }

  if (!fields.license.trim()) {
    issues.push({
      code: 'unknown_license',
      severity: 'info',
      field: 'license',
      message: 'License & rights are blank (unknown). Keep this skill private until rights are confirmed.',
    });
  }

  if (PRIVATE_PATH_PATTERN.test(combined)) {
    issues.push({
      code: 'private_detail',
      severity: 'info',
      field: 'body',
      message: 'Mentions a local user folder path. Review before reusing across projects or sharing.',
    });
  }

  // Duplicate checks against existing approved skills in this project.
  const myTokens = tokenSet(`${fields.title} ${body.slice(0, 1200)}`);
  for (const other of existingSkills) {
    if (excludeSkillId && other.id === excludeSkillId) continue;
    if (candidateDigest && other.digest === candidateDigest) {
      issues.push({
        code: 'duplicate_exact',
        severity: 'error',
        field: 'body',
        message: `Matches an existing skill exactly: “${other.title}”.`,
      });
      break;
    }
    const otherTokens = tokenSet(`${other.title} ${other.body.slice(0, 1200)}`);
    if (myTokens.size >= 4 && otherTokens.size >= 4) {
      let overlap = 0;
      for (const tok of myTokens) if (otherTokens.has(tok)) overlap++;
      const union = myTokens.size + otherTokens.size - overlap;
      if (union > 0 && overlap / union >= 0.78) {
        issues.push({
          code: 'duplicate_similar',
          severity: 'warning',
          field: 'title',
          message: `Very similar to existing skill “${other.title}”. Consider revising it instead.`,
        });
        break;
      }
    }
  }

  return issues;
}

/**
 * Deterministic validation cases. Never executes shell commands or evals regexes.
 */
export function evaluateForgeCases(cases: ForgeCase[], checkedAt = new Date().toISOString()): ForgeCase[] {
  return cases.map((c) => {
    const sample = c.sampleOutput;
    if (c.kind === 'manual') {
      return {
        ...c,
        lastResult: {
          status: c.lastResult?.status === 'passed' || c.lastResult?.status === 'failed' ? c.lastResult.status : 'manual_pending',
          detail: c.lastResult?.status === 'passed' || c.lastResult?.status === 'failed'
            ? c.lastResult.detail
            : 'Requires manual confirmation against a real output.',
          checkedAt: c.lastResult?.checkedAt ?? checkedAt,
        },
      };
    }
    if (!sample.trim()) {
      return {
        ...c,
        lastResult: { status: 'untested', detail: 'Paste a sample output to run this check.', checkedAt },
      };
    }
    if (c.kind === 'contains') {
      const target = c.expected;
      const ok = Boolean(target) && sample.includes(target);
      return {
        ...c,
        lastResult: {
          status: ok ? 'passed' : 'failed',
          detail: !target ? 'Add expected text.' : ok ? `Found “${target.slice(0, 80)}”.` : `Missing “${target.slice(0, 80)}”.`,
          checkedAt,
        },
      };
    }
    if (c.kind === 'contains_all') {
      const parts = c.expected.split(/\r?\n|,/).map((s) => s.trim()).filter(Boolean);
      if (!parts.length) {
        return { ...c, lastResult: { status: 'failed', detail: 'Add comma- or line-separated expected terms.', checkedAt } };
      }
      const missing = parts.filter((p) => !sample.includes(p));
      return {
        ...c,
        lastResult: {
          status: missing.length === 0 ? 'passed' : 'failed',
          detail: missing.length === 0 ? `All ${parts.length} terms matched.` : `Missing: ${missing.slice(0, 4).join(', ')}`,
          checkedAt,
        },
      };
    }
    // not_contains
    const forbidden = c.expected;
    const bad = Boolean(forbidden) && sample.includes(forbidden);
    return {
      ...c,
      lastResult: {
        status: !forbidden ? 'failed' : bad ? 'failed' : 'passed',
        detail: !forbidden ? 'Add forbidden text.' : bad ? `Unexpectedly found “${forbidden.slice(0, 80)}”.` : `Did not contain “${forbidden.slice(0, 80)}”.`,
        checkedAt,
      },
    };
  });
}

export function deriveVerificationState(params: {
  userReviewed: boolean;
  cases: ForgeCase[];
  evidence: string;
}): VerificationState {
  const { userReviewed, cases, evidence } = params;
  if (evidence.trim() && userReviewed) return 'evidence_linked';
  const deterministic = cases.filter((c) => c.kind !== 'manual');
  if (deterministic.length > 0 && deterministic.every((c) => c.lastResult?.status === 'passed')) {
    return 'checks_passed';
  }
  if (userReviewed) return 'user_reviewed';
  return 'unverified';
}

export function verificationLabel(state: VerificationState): string {
  switch (state) {
    case 'evidence_linked':
      return 'Reviewed with recorded evidence';
    case 'checks_passed':
      return 'Sample checks passed';
    case 'user_reviewed':
      return 'User reviewed (lint only)';
    default:
      return 'Unverified draft';
  }
}

/**
 * Simple bounded LCS line diff for readable revision comparisons.
 */
export function diffLines(before: string, after: string, maxLines = 400): { lines: ForgeDiffLine[]; truncated: boolean } {
  const a = before.split(/\r?\n/);
  const b = after.split(/\r?\n/);
  const truncated = a.length > maxLines || b.length > maxLines;
  const left = a.slice(0, maxLines);
  const right = b.slice(0, maxLines);
  const m = left.length;
  const n = right.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = left[i] === right[j] ? 1 + dp[i + 1][j + 1] : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const lines: ForgeDiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (left[i] === right[j]) {
      lines.push({ kind: 'same', text: left[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      lines.push({ kind: 'removed', text: left[i] });
      i++;
    } else {
      lines.push({ kind: 'added', text: right[j] });
      j++;
    }
  }
  while (i < m) lines.push({ kind: 'removed', text: left[i++] });
  while (j < n) lines.push({ kind: 'added', text: right[j++] });
  return { lines, truncated };
}
