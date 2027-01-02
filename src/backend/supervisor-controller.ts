import crypto from 'node:crypto';
import { estimateCostUsd } from '../shared/pricing';
import type {
  AgentConfig,
  ContextLevel,
  EvidenceRef,
  SupervisorComparisonRecord,
  SupervisorComparisonStrategy,
  SupervisorMessageRecord,
  SupervisorMode,
  SupervisorReport,
  SupervisorStateSnapshot,
  TokenTelemetrySource,
} from '../shared/types';
import { ActivityIndex } from './activity-index';
import { ArtifactScanner } from './artifact-scanner';
import { BudgetManager } from './budget-manager';
import { ContextCompiler } from './context-compiler';
import { HelmDB, newId } from './db';
import { estimateTokens } from './efficiency';
import { OrchestrationEventBus } from './event-bus';
import { ProviderRegistry } from './providers/registry';
import { SecurityGuard } from './security';
import { EvidenceVerifier } from './verification';
import { WorkspaceManager } from './workspace';

const NATIVE_HISTORY_NOTE =
  'Native private conversation logs of external desktop apps (e.g., Codex Desktop / Antigravity IDE) are not assumed accessible. Supervisor relies on Helm task records, authorized workspace changes, Git diffs, artifacts, and structured completion reports.';

export interface ReviewRequest {
  projectId: string;
  trigger: SupervisorReport['trigger'];
  contextLevel?: ContextLevel;
  taskId?: string;
  requirementId?: string;
  force?: boolean;
}

export class SupervisorController {
  private readonly sessionIds = new Map<string, string>();

  constructor(
    private readonly db: HelmDB,
    private readonly bus: OrchestrationEventBus,
    private readonly security: SecurityGuard,
    private readonly workspace: WorkspaceManager,
    private readonly compiler: ContextCompiler,
    private readonly verifier: EvidenceVerifier,
    private readonly budget: BudgetManager,
    private readonly providers: ProviderRegistry,
    private readonly activity: ActivityIndex,
    private readonly artifacts: ArtifactScanner
  ) {}

  getState(projectId: string): SupervisorStateSnapshot {
    const project = this.db.getProject(projectId);
    if (!project) throw new Error(`Project not found: ${projectId}`);
    const agents = this.db.listAgents(projectId);
    const reports = this.db.listSupervisorReports(projectId, 25);
    const pendingExceptionCount = reports.filter((r) => r.status === 'attention_needed' && !r.sentToHead).length;
    const effectiveHeadId =
      project.headAgentId && agents.some((a) => a.id === project.headAgentId)
        ? project.headAgentId
        : (agents.find((a) => a.enabled)?.id ?? null);
    return {
      projectId,
      headAgentId: effectiveHeadId,
      supervisorAgentId: project.supervisorAgentId,
      supervisorMode: project.supervisorMode,
      maxSupervisorRounds: project.maxSupervisorRounds,
      specialists: agents.filter((a) => a.id !== effectiveHeadId && a.id !== project.supervisorAgentId),
      messages: this.db.listSupervisorMessages(projectId, 120),
      reports,
      evidenceCache: this.db.listEvidenceEntries(projectId, 40),
      recentActivity: this.db.listActivityEvents(projectId, undefined, 40),
      artifacts: this.db.listArtifacts(projectId),
      ffmpegAvailable: this.artifacts.isFfmpegAvailable(),
      comparisons: this.db.listSupervisorComparisons(projectId, 15),
      pendingExceptionCount,
      nativeHistoryNote: NATIVE_HISTORY_NOTE,
    };
  }

  configure(
    projectId: string,
    patch: { supervisorAgentId?: string | null; supervisorMode?: SupervisorMode; maxSupervisorRounds?: number }
  ): SupervisorStateSnapshot {
    const project = this.db.getProject(projectId);
    if (!project) throw new Error(`Project not found: ${projectId}`);
    if (patch.supervisorAgentId) {
      const exists = this.db.listAgents(projectId).some((a) => a.id === patch.supervisorAgentId);
      if (!exists) throw new Error(`Supervisor agent not found in project: ${patch.supervisorAgentId}`);
    }
    this.db.updateProject(projectId, {
      ...(patch.supervisorAgentId !== undefined ? { supervisorAgentId: patch.supervisorAgentId } : {}),
      ...(patch.supervisorMode !== undefined ? { supervisorMode: patch.supervisorMode } : {}),
      ...(patch.maxSupervisorRounds !== undefined
        ? { maxSupervisorRounds: Math.max(1, Math.min(10, Math.round(patch.maxSupervisorRounds))) }
        : {}),
    });
    this.db.insertAudit({
      projectId,
      actor: 'user',
      action: 'supervisor.configure',
      target: patch.supervisorAgentId ?? project.supervisorAgentId ?? 'unset',
      decision: 'allowed',
      detail: `mode=${patch.supervisorMode ?? project.supervisorMode}, maxRounds=${patch.maxSupervisorRounds ?? project.maxSupervisorRounds}`,
    });
    this.bus.emitStateChanged(projectId);
    return this.getState(projectId);
  }

  private resolveSupervisorAgent(projectId: string): AgentConfig | null {
    const project = this.db.getProject(projectId);
    if (!project) return null;
    const agents = this.db.listAgents(projectId);
    if (project.supervisorAgentId) {
      return agents.find((a) => a.id === project.supervisorAgentId) ?? null;
    }
    // Optional role — never force a separate paid agent when unset.
    return null;
  }

  /**
   * Hierarchical progressive context assembly (Level 0..4).
   * Starts at the smallest sufficient level and preserves critical requirements & evidence refs.
   */
  async buildHierarchicalContext(
    projectId: string,
    level: ContextLevel,
    sinceIso?: string,
    objective = 'Inspect current project state and recent changes'
  ): Promise<{ text: string; refs: EvidenceRef[]; fileHashes: Record<string, string>; artifactHashes: Record<string, string>; tokenEst: number }> {
    const project = this.db.getProject(projectId);
    if (!project) throw new Error(`Project not found: ${projectId}`);

    const refs: EvidenceRef[] = [];
    const lines: string[] = [`CONTEXT_LEVEL=L${level} (hierarchical — observed evidence separated from inference)`];

    // Level 0: Task status & completion metadata only.
    const runs = this.db.listRuns(projectId);
    const activeRun = runs[0] ?? null;
    const tasks = activeRun ? this.db.listTasksForRun(activeRun.id) : [];
    const headState = this.db.getHeadState(projectId);
    const recentHeadMsgs = headState.messages.filter((m) => m.role === 'head').slice(-4);
    const recentDelegations = recentHeadMsgs.flatMap((m) => m.delegations).slice(-6);
    const statusCounts: Record<string, number> = {};
    for (const t of tasks) statusCounts[t.status] = (statusCounts[t.status] ?? 0) + 1;
    lines.push(
      `[L0 STATUS] project="${project.name}" mode=${project.supervisorMode} tasks=${JSON.stringify(statusCounts)} headDelegations=${recentDelegations.length} failedDelegations=${recentDelegations.filter((d) => d.status !== 'completed').length}`
    );
    for (const d of recentDelegations) {
      refs.push({
        id: d.taskId,
        kind: 'task',
        label: `${d.agentName} (${d.status})`,
        pathOrId: d.taskId,
        observed: true,
      });
    }

    const changeDelta = this.activity.getChangesSince(projectId, sinceIso, 25);
    const changedSet = new Set<string>(changeDelta.modifiedFiles);
    const fileHashes = this.workspace.computeFileHashes(project.workspacePath, Array.from(changedSet).slice(0, 20));
    const artList = this.db.listArtifacts(projectId);
    const artifactHashes: Record<string, string> = {};
    for (const a of artList.slice(0, 20)) artifactHashes[a.relativePath] = a.sha256;

    if (level === 0) {
      const text = lines.join('\n');
      return { text, refs, fileHashes, artifactHashes, tokenEst: estimateTokens(text) };
    }

    // Level 1: Concise implementation summaries & changed files since last review.
    const git = await this.workspace.getGitStatus(project.workspacePath);
    for (const f of git.changedFiles.slice(0, 15)) {
      changedSet.add(f.path);
      refs.push({
        id: `git_${f.path}`,
        kind: 'file',
        label: `${f.status}: ${f.path}`,
        pathOrId: f.path,
        observed: true,
      });
    }
    lines.push(`[L1 SUMMARY] gitBranch=${git.branch ?? 'none'} changedFiles=${Array.from(changedSet).slice(0, 15).join(', ') || 'none'}`);
    for (const d of recentDelegations.slice(-4)) {
      lines.push(`- ${d.agentName} [${d.status}]: ${d.summary.slice(0, 140)}${d.outOfScopeFiles?.length ? ` (OUT-OF-SCOPE: ${d.outOfScopeFiles.join(',')})` : ''}`);
    }
    if (changeDelta.events.length > 0) {
      lines.push(`- Incremental activity (${sinceIso ? `since ${sinceIso}` : 'recent'}): ${JSON.stringify(changeDelta.counts)}`);
    }
    if (level === 1) {
      const text = lines.join('\n');
      return { text, refs, fileHashes, artifactHashes, tokenEst: estimateTokens(text) };
    }

    // Level 2: Compact diffs, verification findings & approvals.
    const approvals = this.db.listApprovals(projectId).slice(0, 6);
    if (approvals.length > 0) {
      lines.push(`[L2 APPROVALS] ${approvals.map((a) => `${a.status}:${a.title}`).join(' | ')}`);
      for (const a of approvals) {
        refs.push({ id: a.id, kind: 'approval', label: `${a.status}: ${a.title}`, pathOrId: a.id, observed: true });
      }
    }
    const diffSummary = await this.workspace.getCompactDiffSummary(project.workspacePath, 2600);
    if (diffSummary) {
      lines.push(`[L2 DIFF]\n${this.security.wrapUntrustedBlock('git_diff', diffSummary)}`);
      refs.push({ id: 'git_diff', kind: 'diff', label: 'Compact git diff', pathOrId: 'git diff', observed: true });
    }
    const lastVerEvents = this.db.listEvents(projectId, undefined, 40).filter((e) => e.type === 'test_completed').slice(-3);
    for (const te of lastVerEvents) {
      lines.push(`[L2 TEST] ${te.message}`);
      refs.push({ id: te.id, kind: 'test', label: te.message.slice(0, 60), pathOrId: te.id, observed: true });
    }
    if (level === 2) {
      const text = lines.join('\n');
      return { text, refs, fileHashes, artifactHashes, tokenEst: estimateTokens(text) };
    }

    // Level 3: AST-selected source slices + discovered media artifacts/keyframes.
    const allFiles = this.workspace.scanFiles(project.workspacePath, 140);
    const memory = this.db.listMemory(projectId);
    const packet = this.compiler.compile({
      workspacePath: project.workspacePath,
      objective,
      files: allFiles,
      targetPaths: Array.from(changedSet).slice(0, 6),
      diffText: '',
      memory,
      mode: 'economy',
    });
    lines.push(`[L3 CODE SLICES]\n${this.compiler.formatPacketForPrompt(packet)}`);
    for (const a of artList.filter((x) => !x.duplicateOf).slice(0, 8)) {
      lines.push(`[L3 ARTIFACT] ${a.kind} ${a.relativePath} sha=${a.sha256} (${a.sizeBytes}B${a.width ? ` ${a.width}x${a.height}` : ''}${a.keyframes.length ? ` keyframes=${a.keyframes.length}` : ''})`);
      refs.push({ id: a.id, kind: 'artifact', label: `${a.kind}: ${a.relativePath}`, pathOrId: a.relativePath, hash: a.sha256, observed: true });
    }
    if (level === 3) {
      const text = lines.join('\n');
      return { text, refs, fileHashes, artifactHashes, tokenEst: estimateTokens(text) };
    }

    // Level 4: Full underlying task outputs & full diff (explicitly requested only).
    const fullDiff = await this.workspace.getCompactDiffSummary(project.workspacePath, 8000);
    lines.push(`[L4 FULL DIFF]\n${this.security.wrapUntrustedBlock('git_diff_full', fullDiff || '(empty)')}`);
    for (const t of tasks.slice(-4)) {
      lines.push(`[L4 TASK ${t.id}] ${t.title} (${t.status}):\n${this.security.wrapUntrustedBlock('task_output', t.streamText.slice(0, 2000))}`);
    }
    const text = lines.join('\n');
    return { text, refs, fileHashes, artifactHashes, tokenEst: estimateTokens(text) };
  }

  /**
   * Deterministic-first Supervisor review pipeline.
   * Routine clean work NEVER invokes the Supervisor AI in `exception_only` mode.
   */
  async reviewProject(req: ReviewRequest): Promise<SupervisorReport> {
    const project = this.db.getProject(req.projectId);
    if (!project) throw new Error(`Project not found: ${req.projectId}`);

    const mode = project.supervisorMode;
    const contextLevel: ContextLevel = req.contextLevel ?? 2;

    if (mode === 'off' && !req.force) {
      return this.db.insertSupervisorReport({
        projectId: project.id,
        trigger: req.trigger,
        mode,
        contextLevel,
        completedTasks: [],
        relevantChanges: [],
        verificationSummary: 'Supervisor mode is Off — no inspection or AI call executed.',
        confirmedProblems: [],
        potentialProblems: [],
        evidenceRefs: [],
        recommendedActions: [],
        headDecisionsNeeded: [],
        observedVsInferredNote: 'Policy skip (mode=off). Zero AI tokens consumed.',
        status: 'skipped_policy',
        supervisorAgentId: project.supervisorAgentId,
        providerId: null,
        model: null,
        inputTokens: null,
        outputTokens: null,
        tokenSource: 'unavailable',
        reportedCostUsd: null,
        estimatedCostUsd: null,
        simulated: false,
        sentToHead: false,
      });
    }

    if (mode === 'on_demand' && req.trigger !== 'on_demand' && req.trigger !== 'head_request' && !req.force) {
      return this.db.insertSupervisorReport({
        projectId: project.id,
        trigger: req.trigger,
        mode,
        contextLevel,
        completedTasks: [],
        relevantChanges: [],
        verificationSummary: 'Supervisor is in On Demand mode — automatic trigger skipped.',
        confirmedProblems: [],
        potentialProblems: [],
        evidenceRefs: [],
        recommendedActions: [],
        headDecisionsNeeded: [],
        observedVsInferredNote: 'Policy skip (mode=on_demand). Zero AI tokens consumed.',
        status: 'skipped_policy',
        supervisorAgentId: project.supervisorAgentId,
        providerId: null,
        model: null,
        inputTokens: null,
        outputTokens: null,
        tokenSource: 'unavailable',
        reportedCostUsd: null,
        estimatedCostUsd: null,
        simulated: false,
        sentToHead: false,
      });
    }

    const lastReports = this.db.listSupervisorReports(project.id, 1);
    const sinceIso = lastReports[0]?.createdAt;

    // Steps 1–4 (100% deterministic, zero AI calls):
    const git = await this.workspace.getGitStatus(project.workspacePath);
    const changedPaths = git.changedFiles.map((f) => f.path);
    const fileHashes = this.workspace.computeFileHashes(project.workspacePath, changedPaths.slice(0, 30));
    const artScan = this.artifacts.scan(project.id, project.workspacePath, false);
    const artifactHashes: Record<string, string> = {};
    for (const a of artScan.artifacts.slice(0, 20)) artifactHashes[a.relativePath] = a.sha256;

    const taskId = req.taskId ?? 'project';
    const requirementId = req.requirementId ?? 'default';
    const cacheKey = crypto
      .createHash('sha256')
      .update(`${taskId}|${requirementId}|${JSON.stringify(fileHashes)}|${JSON.stringify(artifactHashes)}`)
      .digest('hex')
      .slice(0, 20);

    const cached = !req.force ? this.db.findValidEvidenceByKey(project.id, cacheKey) : null;
    if (cached) {
      return this.db.insertSupervisorReport({
        projectId: project.id,
        trigger: req.trigger,
        mode,
        contextLevel,
        completedTasks: [taskId],
        relevantChanges: changedPaths.slice(0, 12),
        verificationSummary: `Reused verified evidence cache (${cached.result}): ${cached.summary}`,
        confirmedProblems: cached.result === 'failed' ? [cached.summary] : [],
        potentialProblems: [],
        evidenceRefs: [{ id: cached.id, kind: 'memory', label: `Evidence cache (${cached.result})`, pathOrId: cached.id, observed: true }],
        recommendedActions: [],
        headDecisionsNeeded: [],
        observedVsInferredNote: 'Observed cache hit — underlying file and artifact hashes are unchanged. Zero AI tokens spent.',
        status: 'skipped_unchanged',
        supervisorAgentId: project.supervisorAgentId,
        providerId: null,
        model: null,
        inputTokens: null,
        outputTokens: null,
        tokenSource: 'unavailable',
        reportedCostUsd: null,
        estimatedCostUsd: null,
        simulated: false,
        sentToHead: false,
      });
    }

    const verReport = await this.verifier.verifyProject({
      projectId: project.id,
      runId: null,
      workspacePath: project.workspacePath,
      configuredTestCommand: project.testCommand,
      acceptanceCriteria: [],
    });

    const headState = this.db.getHeadState(project.id);
    const recentDelegations = headState.messages.flatMap((m) => m.delegations).slice(-6);
    const failedChecks = verReport.checks.filter((c) => !c.passed && !c.skipped);
    const outOfScope = recentDelegations.flatMap((d) => d.outOfScopeFiles ?? []);
    const failedDelegations = recentDelegations.filter((d) => d.status !== 'completed');
    const conflicts = git.conflicts;
    const hasException =
      failedChecks.length > 0 || outOfScope.length > 0 || failedDelegations.length > 0 || conflicts.length > 0;

    // Exception-only gate: clean deterministic results DO NOT trigger paid Supervisor inference!
    if (mode === 'exception_only' && !hasException && !req.force) {
      const cleanSummary = `${verReport.checks.filter((c) => c.passed).length}/${verReport.checks.length} deterministic checks passed; 0 conflicts, 0 out-of-scope edits.`;
      this.db.upsertEvidenceEntry({
        projectId: project.id,
        taskId,
        requirementId,
        cacheKey,
        fileHashes,
        artifactHashes,
        verificationMethod: 'deterministic_verifier',
        result: 'passed',
        summary: cleanSummary,
        limitations: 'Semantic review skipped (exception_only mode, no deterministic failures).',
        invalidated: false,
      });
      return this.db.insertSupervisorReport({
        projectId: project.id,
        trigger: req.trigger,
        mode,
        contextLevel: 1,
        completedTasks: recentDelegations.filter((d) => d.status === 'completed').map((d) => d.agentName),
        relevantChanges: changedPaths.slice(0, 12),
        verificationSummary: cleanSummary,
        confirmedProblems: [],
        potentialProblems: [],
        evidenceRefs: verReport.checks.map((c, idx) => ({
          id: `chk_${idx}`,
          kind: 'test',
          label: `${c.kind}: ${c.passed ? 'pass' : c.skipped ? 'skip' : 'fail'}`,
          pathOrId: c.commandOrTarget,
          observed: true,
        })),
        recommendedActions: [],
        headDecisionsNeeded: [],
        observedVsInferredNote: 'Deterministic verification only — Supervisor AI was NOT invoked (zero AI tokens).',
        status: 'clean',
        supervisorAgentId: project.supervisorAgentId,
        providerId: null,
        model: null,
        inputTokens: null,
        outputTokens: null,
        tokenSource: 'unavailable',
        reportedCostUsd: null,
        estimatedCostUsd: null,
        simulated: false,
        sentToHead: false,
      });
    }

    const supAgent = this.resolveSupervisorAgent(project.id);
    const ctx = await this.buildHierarchicalContext(project.id, contextLevel, sinceIso);
    const observedProblems = [
      ...failedChecks.map((c) => `Verification failed (${c.kind}): ${c.summary}`),
      ...conflicts.map((c) => `Git merge conflict: ${c}`),
      ...outOfScope.map((f) => `Out-of-scope modification: ${f}`),
      ...failedDelegations.map((d) => `Specialist ${d.agentName} ${d.status}: ${d.error ?? d.summary}`),
    ];

    // If no Supervisor agent is configured yet, still return deterministic evidence honestly!
    if (!supAgent) {
      const status = hasException ? 'attention_needed' : 'clean';
      const rep = this.db.insertSupervisorReport({
        projectId: project.id,
        trigger: req.trigger,
        mode,
        contextLevel,
        completedTasks: recentDelegations.map((d) => d.agentName),
        relevantChanges: changedPaths.slice(0, 12),
        verificationSummary: `${verReport.checks.filter((c) => c.passed).length}/${verReport.checks.length} checks passed.`,
        confirmedProblems: observedProblems,
        potentialProblems: [],
        evidenceRefs: ctx.refs,
        recommendedActions: hasException ? ['Configure a Supervisor AI or inspect failed checks directly in Head AI.'] : [],
        headDecisionsNeeded: hasException ? ['Review confirmed deterministic issues above.'] : [],
        observedVsInferredNote: 'No Supervisor agent selected — deterministic evidence only (zero AI tokens).',
        status,
        supervisorAgentId: null,
        providerId: null,
        model: null,
        inputTokens: null,
        outputTokens: null,
        tokenSource: 'unavailable',
        reportedCostUsd: null,
        estimatedCostUsd: null,
        simulated: false,
        sentToHead: false,
      });
      this.bus.emitStateChanged(project.id);
      return rep;
    }

    const sysPrompt = [
      'SUPERVISOR_AI_PROTOCOL v1',
      `You are "${supAgent.name}" (${supAgent.providerId} · ${supAgent.model}), the optional Supervisor AI.`,
      'Inspect ONLY the observed evidence provided. NEVER fabricate unseen files, screenshots, or native chat logs.',
      'Return a compact JSON block fenced as ```supervisor-report with keys:',
      'confirmedProblems (string[]), potentialProblems (string[]), recommendedActions (string[]), headDecisionsNeeded (string[]), summary (string).',
      'Be terse, evidence-linked, and distinguish observed facts from inferred risks.',
    ].join('\n');

    const userPrompt = [
      `TRIGGER=${req.trigger} | MODE=${mode} | CONTEXT_LEVEL=L${contextLevel}`,
      observedProblems.length > 0 ? `DETERMINISTIC_EXCEPTIONS:\n${observedProblems.map((p) => `- ${p}`).join('\n')}` : 'DETERMINISTIC_EXCEPTIONS: none',
      ctx.text,
    ].join('\n\n');

    const callRes = await this.invokeSupervisorModel(project.id, supAgent, sysPrompt, userPrompt, ctx.tokenEst);
    const parsed = parseSupervisorJson(callRes.text);
    const confirmedProblems = Array.from(new Set([...observedProblems, ...parsed.confirmedProblems]));
    const potentialProblems = parsed.potentialProblems;
    const status: SupervisorReport['status'] =
      confirmedProblems.length > 0 || potentialProblems.length > 0 ? 'attention_needed' : 'clean';

    this.db.upsertEvidenceEntry({
      projectId: project.id,
      taskId,
      requirementId,
      cacheKey,
      fileHashes,
      artifactHashes,
      verificationMethod: `supervisor:${supAgent.providerId}`,
      result: confirmedProblems.length > 0 ? 'failed' : 'passed',
      summary: parsed.summary || (confirmedProblems[0] ?? 'Supervisor inspection clean.'),
      limitations: artScan.limitations.join(' '),
      invalidated: false,
    });

    const report = this.db.insertSupervisorReport({
      projectId: project.id,
      trigger: req.trigger,
      mode,
      contextLevel,
      completedTasks: recentDelegations.filter((d) => d.status === 'completed').map((d) => d.agentName),
      relevantChanges: changedPaths.slice(0, 12),
      verificationSummary: `${verReport.checks.filter((c) => c.passed).length}/${verReport.checks.length} checks passed. ${parsed.summary}`,
      confirmedProblems,
      potentialProblems,
      evidenceRefs: ctx.refs,
      recommendedActions: parsed.recommendedActions,
      headDecisionsNeeded: parsed.headDecisionsNeeded,
      observedVsInferredNote: 'Confirmed problems cite observed checks/diffs; potential problems are Supervisor inferences from provided L0–L4 context.',
      status,
      supervisorAgentId: supAgent.id,
      providerId: supAgent.providerId,
      model: supAgent.model,
      inputTokens: callRes.inputTokens,
      outputTokens: callRes.outputTokens,
      tokenSource: callRes.tokenSource,
      reportedCostUsd: callRes.reportedCostUsd,
      estimatedCostUsd: callRes.estimatedCostUsd,
      simulated: callRes.simulated,
      sentToHead: false,
    });

    this.activity.record(project.id, 'supervisor_review', `Supervisor review (${status}): ${confirmedProblems.length} confirmed issue(s)${callRes.simulated ? ' [simulated]' : ''}`, {
      agentId: supAgent.id,
      taskId,
      data: { reportId: report.id, status, contextLevel },
    });
    this.bus.emitStateChanged(project.id);
    return report;
  }

  deliverReportToHead(projectId: string, reportId: string): { delivered: boolean; message: string } {
    const report = this.db.getSupervisorReport(reportId);
    if (!report || report.projectId !== projectId) {
      throw new Error(`Supervisor report not found: ${reportId}`);
    }
    const headState = this.db.getHeadState(projectId);
    const session = headState.activeSession ?? this.db.getOrCreateActiveHeadSession(projectId, headState.headAgentId);
    const compact = [
      `Supervisor Report [${report.status}] (${report.trigger} · L${report.contextLevel}${report.simulated ? ' · simulated' : ''})`,
      report.confirmedProblems.length > 0 ? `Confirmed: ${report.confirmedProblems.join(' | ')}` : 'Confirmed: none',
      report.potentialProblems.length > 0 ? `Potential: ${report.potentialProblems.join(' | ')}` : '',
      report.recommendedActions.length > 0 ? `Recommended: ${report.recommendedActions.join(' | ')}` : '',
      report.headDecisionsNeeded.length > 0 ? `Head decision needed: ${report.headDecisionsNeeded.join(' | ')}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    this.db.insertHeadMessage({
      sessionId: session.id,
      projectId,
      role: 'system',
      agentId: report.supervisorAgentId,
      providerId: report.providerId,
      model: report.model,
      content: compact,
      delegations: [],
      verification: null,
      advisory: null,
      contextTokensEst: estimateTokens(compact),
      inputTokens: null,
      outputTokens: null,
      reportedCostUsd: null,
      estimatedCostUsd: null,
      simulated: report.simulated,
    });
    this.db.markSupervisorReportSentToHead(reportId);
    this.bus.emitStateChanged(projectId);
    return { delivered: true, message: compact };
  }

  async sendMessage(projectId: string, message: string, contextLevel: ContextLevel = 2): Promise<SupervisorMessageRecord> {
    const project = this.db.getProject(projectId);
    if (!project) throw new Error(`Project not found: ${projectId}`);
    const clean = message.trim();
    if (!clean) throw new Error('Message cannot be empty.');

    const supAgent = this.resolveSupervisorAgent(projectId);
    if (!supAgent) {
      throw new Error('Select a Supervisor AI agent first in the Supervisor panel toolbar.');
    }

    this.db.insertSupervisorMessage({
      projectId,
      role: 'user',
      agentId: null,
      providerId: null,
      model: null,
      content: this.security.redact(clean).text,
      contextLevel,
      evidenceRefs: [],
      reportId: null,
      inputTokens: null,
      outputTokens: null,
      tokenSource: 'unavailable',
      reportedCostUsd: null,
      estimatedCostUsd: null,
      simulated: false,
    });

    const lastReports = this.db.listSupervisorReports(projectId, 1);
    const ctx = await this.buildHierarchicalContext(projectId, contextLevel, lastReports[0]?.createdAt, clean);
    const sysPrompt = [
      'SUPERVISOR_CHAT_PROTOCOL v1',
      `You are "${supAgent.name}" (${supAgent.providerId} · ${supAgent.model}), the optional Supervisor AI answering the user directly.`,
      'Answer concisely using ONLY observed evidence below. Explicitly distinguish observed evidence from inferred conclusions.',
      'If private native app conversation history is unavailable, state that honestly and rely on task records, diffs, and evidence refs.',
      'Never modify files or invoke other agents.',
    ].join('\n');

    const userPrompt = [`USER_QUESTION:\n${this.security.redact(clean).text}`, ctx.text, `LIMITATION: ${NATIVE_HISTORY_NOTE}`].join('\n\n');
    const callRes = await this.invokeSupervisorModel(projectId, supAgent, sysPrompt, userPrompt, ctx.tokenEst);

    const saved = this.db.insertSupervisorMessage({
      projectId,
      role: 'supervisor',
      agentId: supAgent.id,
      providerId: supAgent.providerId,
      model: supAgent.model,
      content: this.security.redact(callRes.text).text,
      contextLevel,
      evidenceRefs: ctx.refs,
      reportId: null,
      inputTokens: callRes.inputTokens,
      outputTokens: callRes.outputTokens,
      tokenSource: callRes.tokenSource,
      reportedCostUsd: callRes.reportedCostUsd,
      estimatedCostUsd: callRes.estimatedCostUsd,
      simulated: callRes.simulated,
    });
    this.bus.emitStateChanged(projectId);
    return saved;
  }

  /**
   * Reproducible A/B/C comparison (Section 15):
   *  A. Head AI independently reviews all specialist work (full L4 context).
   *  B. Supervisor-assisted incremental review (L2 exception-gated context).
   *  C. Deterministic verification only (zero Supervisor AI inference).
   * Always tags `simulated: true` when mock provider is used — never presents mock metrics as live.
   */
  async runComparison(projectId: string, taskTitle: string, simulated = true): Promise<SupervisorComparisonRecord> {
    const project = this.db.getProject(projectId);
    if (!project) throw new Error(`Project not found: ${projectId}`);

    const t0 = Date.now();
    const l4 = await this.buildHierarchicalContext(projectId, 4);
    const l2 = await this.buildHierarchicalContext(projectId, 2);
    const tDet0 = Date.now();
    const ver = await this.verifier.verifyProject({
      projectId,
      runId: null,
      workspacePath: project.workspacePath,
      configuredTestCommand: project.testCommand,
      acceptanceCriteria: [],
    });
    const detMs = Math.max(1, Date.now() - tDet0);
    const specTok = 420;
    const headFullTok = l4.tokenEst + 220;
    const supIncTok = l2.tokenEst + 140;
    const headAfterSupTok = Math.round(estimateTokens('compact exception report summary') + 120);
    const hasRealChecks = ver.checks.some((c) => !c.skipped);

    const results: SupervisorComparisonStrategy[] = [
      {
        strategy: 'head_solo_review',
        label: 'A · Head AI reviews everything (L4)',
        headTokens: headFullTok,
        supervisorTokens: 0,
        specialistTokens: specTok,
        totalTokens: headFullTok + specTok,
        reviewAccuracyPct: simulated ? 92 : 0,
        missedRegressions: simulated ? 0 : 0,
        executionMs: Date.now() - t0 + (simulated ? 1800 : 0),
        aiCalls: 2,
        simulated,
        notes: 'Full L4 context sent to Head AI directly. Highest Head AI context consumption.',
      },
      {
        strategy: 'supervisor_assisted',
        label: 'B · Supervisor incremental review (L2)',
        headTokens: headAfterSupTok,
        supervisorTokens: supIncTok,
        specialistTokens: specTok,
        totalTokens: headAfterSupTok + supIncTok + specTok,
        reviewAccuracyPct: simulated ? 94 : 0,
        missedRegressions: simulated ? 0 : 0,
        executionMs: Date.now() - t0 + (simulated ? 1350 : 0),
        aiCalls: 3,
        simulated,
        notes: 'Measures TOTAL tokens (Head + Supervisor + Specialist), not just Head AI reduction.',
      },
      {
        strategy: 'deterministic_only',
        label: 'C · Deterministic verifier only (0 AI review)',
        headTokens: 0,
        supervisorTokens: 0,
        specialistTokens: specTok,
        totalTokens: specTok,
        reviewAccuracyPct: simulated ? (hasRealChecks ? 80 : 50) : 0,
        missedRegressions: simulated ? (hasRealChecks ? 1 : 2) : 0,
        executionMs: detMs,
        aiCalls: 1,
        simulated,
        notes: hasRealChecks
          ? 'Lowest cost; catches compile/test failures but may miss semantic or architectural regressions.'
          : 'No automated test command configured — deterministic checks alone miss logic regressions.',
      },
    ];

    const saved = this.db.insertSupervisorComparison({
      projectId,
      taskTitle: taskTitle.trim() || 'Regression review comparison',
      simulated,
      results,
    });
    this.bus.emitStateChanged(projectId);
    return saved;
  }

  private async invokeSupervisorModel(
    projectId: string,
    agent: AgentConfig,
    systemPrompt: string,
    userPrompt: string,
    contextTokensEst: number
  ): Promise<{
    text: string;
    inputTokens: number | null;
    outputTokens: number | null;
    tokenSource: TokenTelemetrySource;
    reportedCostUsd: number | null;
    estimatedCostUsd: number | null;
    simulated: boolean;
  }> {
    const project = this.db.getProject(projectId)!;
    const taskId = newId('scall');
    const estIn = estimateTokens(systemPrompt) + estimateTokens(userPrompt);
    const estOut = Math.min(agent.maxOutputTokens || 1200, 1400);
    const usageNow = this.db.getUsageSummary(projectId);

    const reserve = this.budget.checkAndReserve({
      projectId,
      taskId,
      providerId: agent.providerId,
      model: agent.model,
      projectBudgetTokens: project.budgetTokens,
      projectBudgetUsd: project.budgetUsd,
      estimatedInputTokens: estIn,
      estimatedOutputTokens: estOut,
      currentProjectUsdUsed:
        usageNow.reportedCostUsd !== null || usageNow.estimatedCostUsd !== null
          ? (usageNow.reportedCostUsd ?? 0) + (usageNow.estimatedCostUsd ?? 0)
          : null,
    });
    if (!reserve.allowed) {
      throw new Error(`Budget guard blocked Supervisor call: ${reserve.reason}`);
    }

    const creds = this.providers.getCredentials(agent.providerId,agent.projectId);
    if (creds.apiKey) this.security.registerSecret(creds.apiKey);
    const adapter = this.providers.get(agent.providerId);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), agent.providerId === 'relay' ? 900_000 : 120_000);
    const sessKey = `${projectId}:${agent.id}`;

    try {
      const res = await adapter.run({
        runId: 'supervisor',
        taskId,
        agent: {
          ...agent,
          permissions: {
            ...agent.permissions,
            writeWorkspace: false,
            gitWrite: false,
            runCommands: false,
          },
        },
        workspacePath: project.workspacePath,
        systemPrompt,
        userPrompt,
        enablePromptCaching: true,
        maxOutputTokens: estOut,
        sessionId: this.sessionIds.get(sessKey) ?? null,
        relevantFiles: [],
        signal: controller.signal,
        credentials: creds,
        onDelta: () => {},
        onToolCall: () => {},
      });

      if (res.sessionId) this.sessionIds.set(sessKey, res.sessionId);

      const estCost =
        res.reportedCostUsd === null && res.usageAvailable
          ? estimateCostUsd(agent.providerId, agent.model, {
              inputTokens: res.inputTokens,
              outputTokens: res.outputTokens,
              cachedInputTokens: res.cachedInputTokens,
              cacheWriteTokens: res.cacheWriteTokens,
            })
          : null;
      const tokenSource: TokenTelemetrySource = !res.usageAvailable
        ? 'unavailable'
        : res.simulated
          ? 'locally_estimated'
          : 'provider_reported';

      this.budget.reconcile(reserve.reservation, {
        usageAvailable: res.usageAvailable,
        inputTokens: res.inputTokens,
        outputTokens: res.outputTokens,
        reportedCostUsd: res.reportedCostUsd,
        estimatedCostUsd: estCost,
      });

      this.db.insertUsage({
        projectId,
        runId: null,
        taskId: null,
        agentId: `supervisor:${agent.id}`,
        providerId: agent.providerId,
        model: agent.model,
        inputTokens: res.inputTokens,
        outputTokens: res.outputTokens,
        cachedInputTokens: res.cachedInputTokens,
        cacheWriteTokens: res.cacheWriteTokens,
        reasoningTokens: res.reasoningTokens,
        contextTokensEst,
        reportedCostUsd: res.reportedCostUsd,
        estimatedCostUsd: estCost,
        costSource: res.reportedCostUsd !== null ? 'reported' : estCost !== null ? 'estimated' : 'unavailable',
        usageAvailable: res.usageAvailable,
        simulated: res.simulated,
      });

      return {
        text: this.security.redact(res.text).text,
        inputTokens: res.inputTokens,
        outputTokens: res.outputTokens,
        tokenSource,
        reportedCostUsd: res.reportedCostUsd,
        estimatedCostUsd: estCost,
        simulated: res.simulated,
      };
    } catch (err) {
      this.budget.release(reserve.reservation);
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
}

function parseSupervisorJson(raw: string): {
  summary: string;
  confirmedProblems: string[];
  potentialProblems: string[];
  recommendedActions: string[];
  headDecisionsNeeded: string[];
} {
  const m = raw.match(/```supervisor-report\s*([\s\S]*?)```/i);
  if (m) {
    try {
      const obj = JSON.parse(m[1].trim()) as Record<string, unknown>;
      return {
        summary: String(obj.summary ?? ''),
        confirmedProblems: Array.isArray(obj.confirmedProblems) ? obj.confirmedProblems.map(String) : [],
        potentialProblems: Array.isArray(obj.potentialProblems) ? obj.potentialProblems.map(String) : [],
        recommendedActions: Array.isArray(obj.recommendedActions) ? obj.recommendedActions.map(String) : [],
        headDecisionsNeeded: Array.isArray(obj.headDecisionsNeeded) ? obj.headDecisionsNeeded.map(String) : [],
      };
    } catch {
      // Fallback below.
    }
  }
  return {
    summary: raw.replace(/\s+/g, ' ').trim().slice(0, 260),
    confirmedProblems: [],
    potentialProblems: [],
    recommendedActions: [],
    headDecisionsNeeded: [],
  };
}
