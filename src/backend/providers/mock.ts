import type { ProviderConnectionResult } from '../../shared/types';
import { estimateTokens } from '../efficiency';
import type { ProviderAdapter, ProviderCredentials, ProviderRunRequest, ProviderRunResult } from './types';

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Cancelled', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Cancelled', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Deterministic Mock Provider Adapter for development, automated testing, and demos.
 * Strictly marks `simulated: true` so timelines and usage charts never confuse
 * simulated runs with live provider API calls.
 */
export class MockProviderAdapter implements ProviderAdapter {
  readonly id = 'mock' as const;

  async testConnection(_credentials: ProviderCredentials): Promise<ProviderConnectionResult> {
    return {
      providerId: 'mock',
      connected: true,
      status: 'connected',
      authMethod: 'Local deterministic simulator (no credentials required)',
      message: 'Mock provider ready for development, end-to-end orchestration demos, and automated tests.',
      discoveredModels: ['mock-architect-v1', 'mock-developer-v1', 'mock-reviewer-v1', 'mock-fast-v1'],
      supportsUsage: true,
      supportsCost: false,
      supportsResume: true,
      supportsCaching: true,
      latencyMs: 2,
    };
  }

  async discoverModels(): Promise<string[]> {
    return ['mock-architect-v1', 'mock-developer-v1', 'mock-reviewer-v1', 'mock-fast-v1'];
  }

  async run(request: ProviderRunRequest): Promise<ProviderRunResult> {
    const startDelayMs = process.env.VITEST ? 5 : 45;
    const role = request.agent.role;
    const files = request.relevantFiles.length > 0 ? request.relevantFiles.slice(0, 4) : ['src/index.ts'];
    const promptLower = request.userPrompt.toLowerCase();

    // Support explicit approval testing when user objective asks for destructive action / approval check.
    if (
      request.onApprovalNeeded &&
      (promptLower.includes('[require-approval]') || promptLower.includes('rm -rf'))
    ) {
      request.onToolCall('approval_gate', 'Requesting approval before elevated action');
      const approved = await request.onApprovalNeeded({
        category: 'destructive_command',
        title: `Simulated approval check (${request.agent.name})`,
        detail: 'Mock task triggered a destructive-action gate to verify human-in-the-loop approval handling.',
        commandOrPath: 'rm -rf ./temp-cache',
        riskLevel: 'high',
      });
      if (!approved) {
        throw new Error('Action denied by user approval gate.');
      }
    }

    request.onToolCall('read_workspace_index', `Selected ${files.length} high-signal file(s)`);
    await sleepAbortable(startDelayMs, request.signal);

    // Supervisor AI protocols (review & dedicated chat — leaves existing paths untouched).
    if (request.systemPrompt.includes('SUPERVISOR_AI_PROTOCOL') || request.systemPrompt.includes('SUPERVISOR_CHAT_PROTOCOL')) {
      const supReply = buildMockSupervisorReply(request);
      const chunkSize = process.env.VITEST ? 200 : 36;
      for (let i = 0; i < supReply.length; i += chunkSize) {
        if (request.signal.aborted) {
          throw new DOMException('Cancelled', 'AbortError');
        }
        request.onDelta(supReply.slice(i, i + chunkSize));
        await sleepAbortable(startDelayMs, request.signal);
      }
      const inputTokens = estimateTokens(request.systemPrompt) + estimateTokens(request.userPrompt);
      const outputTokens = estimateTokens(supReply);
      return {
        text: supReply,
        sessionId: request.sessionId ?? `mock-sup-${request.agent.id.slice(-6)}`,
        inputTokens,
        outputTokens,
        cachedInputTokens: request.enablePromptCaching ? Math.round(estimateTokens(request.systemPrompt) * 0.5) : 0,
        cacheWriteTokens: 0,
        reasoningTokens: 0,
        reportedCostUsd: null,
        usageAvailable: true,
        simulated: true,
        rawMetadata: { provider: 'mock', supervisorProtocol: true },
      };
    }

    // Head AI Architecture protocol (used only by HeadController — leaves workflow/MCP tests unchanged).
    if (request.systemPrompt.includes('HEAD_AI_PROTOCOL')) {
      const headReply = buildMockHeadReply(request, files);
      const chunkSize = process.env.VITEST ? 180 : 32;
      for (let i = 0; i < headReply.length; i += chunkSize) {
        if (request.signal.aborted) {
          throw new DOMException('Cancelled', 'AbortError');
        }
        request.onDelta(headReply.slice(i, i + chunkSize));
        await sleepAbortable(startDelayMs, request.signal);
      }
      const inputTokens = estimateTokens(request.systemPrompt) + estimateTokens(request.userPrompt);
      const outputTokens = estimateTokens(headReply);
      const cachedInputTokens = request.enablePromptCaching
        ? Math.round(estimateTokens(request.systemPrompt) * 0.65)
        : 0;
      return {
        text: headReply,
        sessionId: request.sessionId ?? `mock-head-${request.agent.id.slice(-6)}`,
        inputTokens,
        outputTokens,
        cachedInputTokens,
        cacheWriteTokens:
          request.enablePromptCaching && !request.sessionId ? Math.round(estimateTokens(request.systemPrompt) * 0.35) : 0,
        reasoningTokens: request.agent.reasoningLevel === 'high' ? Math.round(outputTokens * 0.3) : 0,
        reportedCostUsd: null,
        usageAvailable: true,
        simulated: true,
        rawMetadata: { provider: 'mock', headProtocol: true },
      };
    }

    const handoffObj = buildRoleHandoff(role, request.taskId, files, request.agent.name);
    const prose = buildRoleProse(role, request.agent.name, request.agent.model, files, request.userPrompt);
    const fullText = `${prose}\n\n\`\`\`handoff\n${JSON.stringify(handoffObj, null, 2)}\n\`\`\``;

    // Stream smoothly in readable chunks.
    const chunkSize = process.env.VITEST ? 120 : 28;
    for (let i = 0; i < fullText.length; i += chunkSize) {
      if (request.signal.aborted) {
        throw new DOMException('Cancelled', 'AbortError');
      }
      const chunk = fullText.slice(i, i + chunkSize);
      request.onDelta(chunk);
      await sleepAbortable(startDelayMs, request.signal);
    }

    const inputTokens = estimateTokens(request.systemPrompt) + estimateTokens(request.userPrompt);
    const outputTokens = estimateTokens(fullText);
    const cachedInputTokens = request.enablePromptCaching
      ? Math.round(estimateTokens(request.systemPrompt) * 0.65)
      : 0;

    return {
      text: fullText,
      sessionId: request.sessionId ?? `mock-session-${request.agent.id.slice(-6)}`,
      inputTokens,
      outputTokens,
      cachedInputTokens,
      cacheWriteTokens: request.enablePromptCaching && !request.sessionId ? Math.round(estimateTokens(request.systemPrompt) * 0.35) : 0,
      reasoningTokens: request.agent.reasoningLevel === 'high' ? Math.round(outputTokens * 0.4) : 0,
      reportedCostUsd: null, // Mock uses clearly labeled estimated ref cost only.
      usageAvailable: true,
      simulated: true,
      rawMetadata: { provider: 'mock', mode: request.agent.model },
    };
  }
}

function buildRoleProse(
  role: string,
  agentName: string,
  model: string,
  files: string[],
  userPrompt: string
): string {
  const objLine = userPrompt.match(/Global objective:\s*(.+)/)?.[1]?.trim() ?? 'Requested objective';
  const fileList = files.map((f) => `\`${f}\``).join(', ');
  switch (role) {
    case 'architect':
      return [
        `### ${agentName} (Simulated Architect Plan · ${model})`,
        `Analyzed compact context for **"${objLine}"** across ${fileList}.`,
        `- **Scope**: Keep edits minimal and confined to targeted modules.`,
        `- **Design decision**: Reuse existing boundaries, avoid duplicating state, and pass structured handoffs downstream instead of raw conversation logs.`,
        `- **Verification**: Validate changes with targeted unit checks and diff review.`,
      ].join('\n');
    case 'developer':
      return [
        `### ${agentName} (Simulated Implementation Brief · ${model})`,
        `Executed scoped plan for **"${objLine}"** targeting ${fileList}.`,
        `- Note: Mock adapter does not mutate real repository files; switch to **Codex SDK**, **Claude Agent SDK**, or a configured live API adapter for real file writes.`,
        `- Prepared structured diff handoff and acceptance checklist for downstream review.`,
      ].join('\n');
    case 'reviewer':
      return [
        `### ${agentName} (Simulated Diff Review · ${model})`,
        `Reviewed compact handoff and diff slice for ${fileList} (without ingesting full developer chat).`,
        `- **Status**: Pass — scope is clean, boundary checks respected, no secrets exposed.`,
        `- **Observation**: Confirm real tests execute via the Changes & Tests tab before merging.`,
      ].join('\n');
    case 'tester':
      return [
        `### ${agentName} (Simulated QA Verification · ${model})`,
        `Checked acceptance criteria against handoff targets (${fileList}).`,
        `- Recommended suite: run unit & integration tests covering happy path, cancellation, and boundary guards.`,
      ].join('\n');
    default:
      return [
        `### ${agentName} (Simulated ${role} Output · ${model})`,
        `Processed compact task context for **"${objLine}"** referencing ${fileList}.`,
        `- Synthesized concise findings into the structured handoff block below.`,
      ].join('\n');
  }
}

function buildRoleHandoff(role: string, taskId: string, files: string[], agentName: string) {
  return {
    taskId,
    objective: `${agentName} contribution`,
    relevantFiles: files,
    decisions: [
      `Scoped context strictly to ${files.length} selected file(s) instead of full workspace transfer.`,
      `[Simulated] Structured handoff generated by mock provider.`,
    ],
    results: `Completed simulated ${role} step cleanly across ${files.join(', ')}.`,
    unresolvedIssues: role === 'developer' ? ['Switch to a real coding-agent adapter to apply edits on disk.'] : [],
    nextAction:
      role === 'architect'
        ? 'Execute minimal scoped changes using the listed target files.'
        : role === 'developer'
          ? 'Review structured handoff, git diff, and test output.'
          : 'Complete workflow and verify acceptance criteria.',
  };
}

interface MockRosterEntry {
  id: string;
  name: string;
  providerId: string;
  role: string;
}

function buildMockHeadReply(request: ProviderRunRequest, files: string[]): string {
  const prompt = request.userPrompt;
  // Turn 2: Head AI synthesizes final answer after receiving specialist handoffs.
  if (prompt.includes('SPECIALIST_RESULTS_DIGEST')) {
    const snippet = prompt
      .split('\n')
      .filter((l) => l.includes('· completed]') || l.includes('· blocked]') || l.includes('· failed]') || l.startsWith('- verify:'))
      .slice(0, 4)
      .map((l) => l.replace(/<[^>]+>/g, '').trim());
    return [
      `### ${request.agent.name} — Final Synthesis (Simulated)`,
      `Reviewed the scoped specialist handoff${snippet.length > 1 ? 's' : ''} without re-reading the entire repository:`,
      ...(snippet.length > 0 ? snippet.map((s) => `- ${s}`) : ['- Specialist context integrated cleanly.']),
      '',
      'Recommended next step: verify real edits on disk after switching to a live provider (Codex, Claude, Gemini, OpenAI, or Antigravity with key).',
    ].join('\n');
  }

  const userMsg = prompt.match(/USER_MESSAGE:\s*([\s\S]*?)(?:\n\n<untrusted_data|\n\nCompiled Context|$)/i)?.[1]?.trim() ?? prompt;
  const lower = userMsg.toLowerCase();

  const rosterLine = prompt.match(/SPECIALIST_ROSTER_JSON:(\[[^\n]*\])/)?.[1];
  let roster: MockRosterEntry[] = [];
  if (rosterLine) {
    try {
      roster = JSON.parse(rosterLine) as MockRosterEntry[];
    } catch {
      roster = [];
    }
  }

  const wantsVerify = /\b(verify|run tests|check compile|check lint)\b/.test(lower);
  const wantsParallel = /\b(parallel|fanout|concurrent)\b/.test(lower);
  const wantsDelegate =
    roster.length > 0 &&
    /\b(delegate|review|architect|security|parallel|fanout|specialist|audit|refactor|rm -rf)\b/.test(lower);

  if (wantsDelegate) {
    if (wantsParallel && roster.length >= 2) {
      const action = {
        action: 'fanout',
        tasks: roster.slice(0, 2).map((s) => ({
          target: s.id,
          role: s.role,
          objective: `Focused ${s.role} pass for: ${userMsg.slice(0, 120)}`,
          files: files.slice(0, 2),
          includeDiff: true,
        })),
      };
      return [
        `Delegating two independent subtasks in parallel to ${roster.slice(0, 2).map((s) => s.name).join(' and ')} (simulated Head AI).`,
        '',
        '```abp-action',
        JSON.stringify(action, null, 2),
        '```',
      ].join('\n');
    }

    // Honor explicit specialist name mention in user prompt so override tests work deterministically.
    const mentioned = roster.find(
      (s) => lower.includes(s.name.toLowerCase()) || lower.includes(s.id.toLowerCase())
    );
    const chosen = mentioned ?? roster.find((s) => s.role === 'reviewer') ?? roster[0];
    const action = {
      action: 'delegate',
      target: chosen.id,
      role: chosen.role,
      objective: lower.includes('rm -rf')
        ? userMsg.slice(0, 180)
        : `Scoped ${chosen.role} review for: ${userMsg.slice(0, 120)}`,
      files: files.slice(0, 2),
      includeDiff: true,
    };
    const extraVerify = wantsVerify ? '\n\n```abp-action\n{"action":"verify"}\n```' : '';
    return [
      `Calling specialist **${chosen.name}** with compiled context slices instead of full-repo transfer (simulated Head AI).`,
      '',
      '```abp-action',
      JSON.stringify(action, null, 2),
      '```',
      extraVerify,
    ]
      .filter(Boolean)
      .join('\n');
  }

  if (wantsVerify) {
    return [
      `Handling this directly without calling another specialist — running workspace verification checks.`,
      '',
      '```abp-action',
      JSON.stringify({ action: 'verify' }),
      '```',
    ].join('\n');
  }

  // Solo smart path — 1 call total, zero wasted specialist overhead.
  return [
    `### ${request.agent.name} — Direct Answer (Simulated · Solo)`,
    `Handled **"${userMsg.slice(0, 100)}"** directly without unnecessary specialist delegation across ${files.slice(0, 2).map((f) => `\`${f}\``).join(', ')}.`,
    `- **Why solo**: Context footprint is small and does not require a second AI pass.`,
    `- Note: This is a deterministic simulated reply from the Mock provider.`,
  ].join('\n');
}

function buildMockSupervisorReply(request: ProviderRunRequest): string {
  const prompt = request.userPrompt;
  const isReview = request.systemPrompt.includes('SUPERVISOR_AI_PROTOCOL');
  const exceptions = prompt
    .split('\n')
    .filter((l) => l.startsWith('- Verification failed') || l.startsWith('- Out-of-scope') || l.startsWith('- Git merge conflict') || l.startsWith('- Specialist '));
  const hasDiffRegression = /throw new Error|TODO: regression|REGRESSION|broken/i.test(prompt);

  if (isReview) {
    const confirmed = exceptions.map((e) => e.slice(2).trim());
    const potential = hasDiffRegression
      ? ['Observed diff text contains regression indicator (inferred risk — verify target file directly).']
      : [];
    const obj = {
      summary:
        confirmed.length > 0
          ? `[Simulated Supervisor] Found ${confirmed.length} confirmed issue(s) requiring Head AI review.`
          : hasDiffRegression
            ? '[Simulated Supervisor] Flagged potential regression in diff for Head AI inspection.'
            : '[Simulated Supervisor] No regressions or scope violations found in provided context.',
      confirmedProblems: confirmed,
      potentialProblems: potential,
      recommendedActions:
        confirmed.length > 0 || potential.length > 0
          ? ['Issue a targeted correction task to the responsible specialist with only the failing diff slice.']
          : ['No corrective action required; continue to next milestone.'],
      headDecisionsNeeded:
        confirmed.length > 0 || potential.length > 0
          ? ['Approve targeted fix or rollback the affected change.']
          : [],
    };
    return `\`\`\`supervisor-report\n${JSON.stringify(obj, null, 2)}\n\`\`\``;
  }

  const question = prompt.match(/USER_QUESTION:\s*([\s\S]*?)(?:\n\nCONTEXT_LEVEL=|$)/)?.[1]?.trim() ?? '';
  const statusLine = prompt.match(/\[L0 STATUS\][^\n]*/)?.[0] ?? '[L0 STATUS] unavailable';
  const summaryLine = prompt.match(/\[L1 SUMMARY\][^\n]*/)?.[0] ?? '';
  return [
    `### ${request.agent.name} — Supervisor Response (Simulated)`,
    `**Observed evidence:**`,
    `- ${statusLine}`,
    ...(summaryLine ? [`- ${summaryLine}`] : []),
    ...(exceptions.length > 0 ? exceptions.map((e) => `- Exception ${e}`) : ['- No active deterministic exceptions in current context window.']),
    '',
    `**Question answered:** "${question.slice(0, 120)}"`,
    `- Note: Native external app private chat logs are not accessible; this answer uses only Helm task records, Git state, and indexed evidence.`,
  ].join('\n');
}
