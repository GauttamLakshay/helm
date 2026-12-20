import { z } from 'zod';

export const PROTOCOL_VERSION = 'abp/2.0' as const;

export const ArtifactRefSchema = z.object({
  path: z.string().min(1),
  symbol: z.string().optional(),
  lines: z.tuple([z.number().int().min(1), z.number().int().min(1)]).optional(),
  hash: z.string().optional(),
  kind: z.enum(['file', 'symbol', 'diff', 'memory', 'test']).default('file'),
});

export const TaskHandoffV2Schema = z.object({
  protocol: z.literal(PROTOCOL_VERSION).default(PROTOCOL_VERSION),
  taskId: z.string().min(1),
  objective: z.string().min(1).max(1200),
  artifacts: z.array(ArtifactRefSchema).max(24).default([]),
  constraints: z.array(z.string().max(300)).max(12).default([]),
  acceptanceCriteria: z.array(z.string().max(300)).max(10).default([]),
  budget: z.object({
    maxInputTokens: z.number().int().positive(),
    maxOutputTokens: z.number().int().positive(),
    maxUsd: z.number().nonnegative().nullable(),
  }),
  outputFormat: z.enum(['abp2-json', 'compact-diff', 'findings-list', 'plan-steps']).default('abp2-json'),
});

export const VerificationEvidenceSchema = z.object({
  kind: z.enum(['compile', 'lint', 'unit_test', 'integration_test', 'diff_check', 'criterion']),
  target: z.string().max(200),
  passed: z.boolean(),
  summary: z.string().max(400),
});

export const TaskResultV2Schema = z.object({
  protocol: z.literal(PROTOCOL_VERSION).default(PROTOCOL_VERSION),
  taskId: z.string().min(1),
  status: z.enum(['completed', 'needs_context', 'needs_revision', 'blocked', 'failed']),
  summary: z.string().max(1500),
  changedArtifacts: z.array(z.string().max(260)).max(40).default([]),
  verificationEvidence: z.array(VerificationEvidenceSchema).max(16).default([]),
  unresolvedIssues: z.array(z.string().max(300)).max(12).default([]),
  additionalContextNeeded: z.array(z.string().max(200)).max(10).default([]),
  decisions: z.array(z.string().max(300)).max(10).default([]),
  fullOutputId: z.string().nullable().default(null),
});

export type ArtifactRef = z.infer<typeof ArtifactRefSchema>;
export type TaskHandoffV2 = z.infer<typeof TaskHandoffV2Schema>;
export type VerificationEvidence = z.infer<typeof VerificationEvidenceSchema>;
export type TaskResultV2 = z.infer<typeof TaskResultV2Schema>;

/**
 * Formats a compact, fluff-free ABP/2.0 task handoff payload for wire transmission.
 */
export function formatTaskHandoffV2(handoff: TaskHandoffV2): string {
  const validated = TaskHandoffV2Schema.parse(handoff);
  return JSON.stringify(validated);
}

/**
 * Extracts and validates a structured ABP/2.0 result from an agent response.
 * Falls back cleanly from ```abp2 -> ```handoff -> compact deterministic summary.
 */
export function parseTaskResultV2(
  taskId: string,
  rawOutput: string,
  fallbackArtifacts: string[] = [],
  fullOutputId: string | null = null
): TaskResultV2 {
  const abpMatch = rawOutput.match(/```abp2\s*([\s\S]*?)```/i);
  if (abpMatch) {
    try {
      const parsed = JSON.parse(abpMatch[1]) as Record<string, unknown>;
      return TaskResultV2Schema.parse({
        ...parsed,
        protocol: PROTOCOL_VERSION,
        taskId,
        fullOutputId,
      });
    } catch {
      // Fall through to v1 handoff block.
    }
  }

  const v1Match = rawOutput.match(/```handoff\s*([\s\S]*?)```/i);
  if (v1Match) {
    try {
      const parsed = JSON.parse(v1Match[1]) as {
        results?: string;
        relevantFiles?: string[];
        decisions?: string[];
        unresolvedIssues?: string[];
      };
      return TaskResultV2Schema.parse({
        protocol: PROTOCOL_VERSION,
        taskId,
        status: 'completed',
        summary: String(parsed.results ?? stripFences(rawOutput)).slice(0, 1200),
        changedArtifacts: Array.isArray(parsed.relevantFiles) ? parsed.relevantFiles.map(String) : fallbackArtifacts,
        verificationEvidence: [],
        unresolvedIssues: Array.isArray(parsed.unresolvedIssues) ? parsed.unresolvedIssues.map(String) : [],
        additionalContextNeeded: [],
        decisions: Array.isArray(parsed.decisions) ? parsed.decisions.map(String) : [],
        fullOutputId,
      });
    } catch {
      // Fall through to deterministic summary.
    }
  }

  const stripped = stripFences(rawOutput);
  const needsContext = /\b(need more context|missing file|cannot see|not provided)\b/i.test(stripped);
  return {
    protocol: PROTOCOL_VERSION,
    taskId,
    status: needsContext ? 'needs_context' : 'completed',
    summary: stripped.length > 700 ? `${stripped.slice(0, 700).trim()}…` : stripped,
    changedArtifacts: fallbackArtifacts,
    verificationEvidence: [],
    unresolvedIssues: [],
    additionalContextNeeded: [],
    decisions: [],
    fullOutputId,
  };
}

function stripFences(raw: string): string {
  return raw
    .replace(/```(?:abp2|handoff)[\s\S]*?```/gi, '')
    .replace(/^(sure|certainly|hello|hi|great question)[!,.:\s-]*/i, '')
    .trim();
}
