import type {
  AgentConfig,
  ApprovalRequest,
  PreflightEstimate,
  ProjectSnapshotState,
  StartWorkflowInput,
  StructuredHandoff,
  TaskRecord,
  TimelineEvent,
  WorkflowRunRecord,
} from '../shared/types';
import { estimateCostUsd } from '../shared/pricing';
import { HelmDB, newId } from './db';
import { estimateTokens, TokenEfficiencyEngine } from './efficiency';
import { OrchestrationEventBus } from './event-bus';
import { getBlockedByFailure, getReadyTasks, isRunSettled, validateTaskDag } from './scheduler';
import { SecurityGuard } from './security';
import { WorkspaceManager } from './workspace';
import type { ProviderRegistry } from './providers/registry';

interface PendingApprovalResolver {
  resolve: (approved: boolean) => void;
}

interface ActiveRunControl {
  paused: boolean;
  cancelled: boolean;
  controllers: Map<string, AbortController>;
  resumeWaiters: Array<() => void>;
}

export class OrchestrationEngine {
  private readonly activeControls = new Map<string, ActiveRunControl>();
  private readonly pendingApprovals = new Map<string, PendingApprovalResolver>();

  constructor(
    private readonly db: HelmDB,
    private readonly bus: OrchestrationEventBus,
    private readonly security: SecurityGuard,
    private readonly workspace: WorkspaceManager,
    private readonly efficiency: TokenEfficiencyEngine,
    private readonly providers: ProviderRegistry
  ) {}

  private emitEvent(event: Omit<TimelineEvent, 'id' | 'createdAt'>): TimelineEvent {
    const cleanMsg = this.security.redact(event.message).text;
    const saved = this.db.insertEvent({ ...event, message: cleanMsg });
    this.bus.emit(saved);
    return saved;
  }

  private notifyState(projectId: string): void {
    this.bus.emitStateChanged(projectId);
  }

  async getProjectState(projectId: string): Promise<ProjectSnapshotState> {
    const project = this.db.getProject(projectId);
    if (!project) throw new Error(`Project not found: ${projectId}`);
    const agents = this.db.listAgents(projectId);
    const runs = this.db.listRuns(projectId);
    const activeRun = runs[0] ?? null;
    const tasks = activeRun ? this.db.listTasksForRun(activeRun.id) : [];
    const handoffs = activeRun ? this.db.listHandoffsForRun(activeRun.id) : [];
    const events = this.db.listEvents(projectId, activeRun?.id, 250);
    const memory = this.db.listMemory(projectId);
    const approvals = this.db.listApprovals(projectId);
    const usage = this.db.getUsageSummary(projectId);
    const snapshots = this.db.listSnapshots(projectId);
    const locks = this.db.listFileLocks(projectId);
    const git = await this.workspace.getGitStatus(project.workspacePath);
    const auditLogs = this.db.listAuditLogs(projectId, 100);

    return {
      project,
      agents,
      runs,
      activeRun,
      tasks,
      handoffs,
      events,
      memory,
      approvals,
      usage,
      snapshots,
      locks,
      git,
      auditLogs,
    };
  }

  estimateWorkflow(input: StartWorkflowInput): PreflightEstimate {
    const project = this.db.getProject(input.projectId);
    if (!project) throw new Error(`Project not found: ${input.projectId}`);
    const allAgents = this.db.listAgents(project.id);
    const agents = input.agentIds?.length
      ? allAgents.filter((a) => input.agentIds!.includes(a.id))
      : allAgents;
    const files = this.workspace.scanFiles(project.workspacePath, 200);
    const memory = this.db.listMemory(project.id);
    return this.efficiency.estimatePreflight({
      objective: input.objective,
      workflowMode: input.mode,
      operationMode: input.operationMode ?? project.operationMode,
      agents,
      files,
      memory,
    });
  }

  async startWorkflow(input: StartWorkflowInput): Promise<WorkflowRunRecord> {
    const project = this.db.getProject(input.projectId);
    if (!project) throw new Error(`Project not found: ${input.projectId}`);

    const allAgents = this.db.listAgents(project.id).filter((a) => a.enabled);
    const selectedAgents = input.agentIds?.length
      ? allAgents.filter((a) => input.agentIds!.includes(a.id))
      : allAgents;

    if (selectedAgents.length === 0) {
      throw new Error('Configure and enable at least one agent before starting a workflow.');
    }

    const operationMode = input.operationMode ?? project.operationMode;
    const policy = this.efficiency.getPolicy(operationMode);
    const files = this.workspace.scanFiles(project.workspacePath, 200);
    const relevantFiles = this.efficiency.selectRelevantFiles(files, input.objective, [], operationMode);
    const gitSnapshotRef = await this.workspace.createGitSnapshotRef(project.workspacePath, `pre-${input.mode}`);

    // Save a lightweight recovery manifest snapshot (non-sensitive text files).
    const manifest = this.workspace.createManifestSnapshot(project.workspacePath, 40 * 1024, 60);
    this.db.insertSnapshot({
      projectId: project.id,
      runId: null,
      label: `Pre-run: ${input.objective.slice(0, 40)}`,
      gitRef: gitSnapshotRef,
      manifest,
    });

    const criteria = (input.acceptanceCriteria?.length
      ? input.acceptanceCriteria
      : ['Produce a concrete scoped plan or diff addressing the objective', 'Verify outputs and pass handoff review']
    ).map((label) => ({ id: newId('crit'), label, satisfied: false }));

    const run = this.db.insertRun({
      projectId: project.id,
      objective: input.objective.trim(),
      mode: input.mode,
      operationMode,
      status: 'running',
      acceptanceCriteria: criteria,
      maxIterations: input.maxIterations ?? Math.max(8, selectedAgents.length * 4),
      maxCommRounds: input.maxCommRounds ?? policy.maxCommRounds,
      timeoutMs: input.timeoutMs ?? (project.relayOnly ? 45 : 5) * 60 * 1000,
      iterationCount: 0,
      commRoundCount: 0,
      baselineEstimatedTokens: 0,
      actualContextTokensEst: 0,
      gitSnapshotRef,
      summary: null,
      error: null,
      startedAt: new Date().toISOString(),
      completedAt: null,
    });

    // Build task DAG according to workflow mode or custom task list.
    const plannedTasks = this.planTasksForMode(run, input, selectedAgents, relevantFiles.map((f) => f.path));
    const dagCheck = validateTaskDag(plannedTasks.map((t) => ({ id: t.id, dependsOn: t.dependsOn })));
    if (!dagCheck.valid) {
      this.db.updateRun(run.id, { status: 'failed', error: dagCheck.error ?? 'Invalid DAG', completedAt: new Date().toISOString() });
      throw new Error(dagCheck.error ?? 'Invalid task dependency graph.');
    }

    for (const task of plannedTasks) {
      this.db.insertTask(task);
      this.emitEvent({
        projectId: project.id,
        runId: run.id,
        taskId: task.id,
        agentId: task.agentId,
        type: 'task_scheduled',
        message: `Scheduled "${task.title}" (${task.dependsOn.length ? `depends on ${task.dependsOn.length}` : 'ready'})`,
        data: { dependsOn: task.dependsOn, targetFiles: task.targetFiles },
      });
    }

    this.db.insertAudit({
      projectId: project.id,
      actor: 'user',
      action: 'workflow.start',
      target: run.id,
      decision: 'allowed',
      detail: `Started ${input.mode} workflow (${operationMode}) with ${selectedAgents.length} agent(s)`,
    });

    this.emitEvent({
      projectId: project.id,
      runId: run.id,
      taskId: null,
      agentId: null,
      type: 'run_started',
      message: `Started ${input.mode} workflow in ${operationMode} mode with ${selectedAgents.length} agent(s) and ${plannedTasks.length} task(s).`,
      data: { mode: input.mode, operationMode, selectedFiles: relevantFiles.map((f) => f.path) },
    });
    this.notifyState(project.id);

    // Execute loop asynchronously so IPC returns immediately while events stream live.
    const control: ActiveRunControl = {
      paused: false,
      cancelled: false,
      controllers: new Map(),
      resumeWaiters: [],
    };
    this.activeControls.set(run.id, control);

    void this.driveRunLoop(run.id, Boolean(input.useIsolatedWorktrees));

    return run;
  }

  private planTasksForMode(
    run: WorkflowRunRecord,
    input: StartWorkflowInput,
    agents: AgentConfig[],
    relevantFilePaths: string[]
  ): Array<Omit<TaskRecord, 'createdAt'>> {
    const baseTask = (
      id: string,
      title: string,
      description: string,
      agentId: string,
      dependsOn: string[],
      priority: number,
      targetFiles: string[]
    ): Omit<TaskRecord, 'createdAt'> => ({
      id,
      runId: run.id,
      projectId: run.projectId,
      title,
      description,
      agentId,
      dependsOn,
      status: 'pending',
      priority,
      attempts: 0,
      maxRetries: 1,
      targetFiles,
      outputSummary: '',
      streamText: '',
      handoff: null,
      fingerprint: null,
      reusedFromTaskId: null,
      testResult: null,
      sessionId: null,
      worktreePath: null,
      branchName: null,
      error: null,
      startedAt: null,
      completedAt: null,
    });

    if (input.customTasks && input.customTasks.length > 0) {
      const keyToId = new Map<string, string>();
      for (const ct of input.customTasks) keyToId.set(ct.key, newId('task'));
      return input.customTasks.map((ct, idx) =>
        baseTask(
          keyToId.get(ct.key)!,
          ct.title,
          ct.description,
          ct.agentId,
          (ct.dependsOnKeys ?? []).map((k) => keyToId.get(k) ?? k),
          input.customTasks!.length - idx,
          ct.targetFiles ?? relevantFilePaths.slice(0, 4)
        )
      );
    }

    const mode = input.mode;
    const obj = input.objective;

    if (mode === 'sequential') {
      const out: Array<Omit<TaskRecord, 'createdAt'>> = [];
      let prevId: string | null = null;
      agents.forEach((agent, idx) => {
        const id = newId('task');
        const label =
          idx === 0 ? `Plan & scope: ${agent.name}` :
          idx === agents.length - 1 && agents.length > 1 ? `Finalize & review: ${agent.name}` :
          `Execute step ${idx + 1}: ${agent.name}`;
        out.push(
          baseTask(
            id,
            label,
            idx === 0
              ? `Analyze relevant files and create a minimal actionable plan for: ${obj}`
              : `Continue from upstream structured handoff to advance: ${obj}`,
            agent.id,
            prevId ? [prevId] : [],
            agents.length - idx,
            relevantFilePaths.slice(0, 4)
          )
        );
        prevId = id;
      });
      return out;
    }

    if (mode === 'parallel') {
      // Split target files across agents where possible so concurrent agents avoid write conflicts.
      return agents.map((agent, idx) => {
        const slice = relevantFilePaths.filter((_, fileIdx) => fileIdx % agents.length === idx);
        return baseTask(
          newId('task'),
          `Parallel track ${idx + 1}: ${agent.name}`,
          `Work independently on your assigned role slice for: ${obj}. Keep modifications strictly within your target files.`,
          agent.id,
          [],
          10 - idx,
          slice.length > 0 ? slice : relevantFilePaths.slice(0, 2)
        );
      });
    }

    if (mode === 'review') {
      const implAgent = this.efficiency.selectBestAgent(agents, 'implement code', run.operationMode) ?? agents[0];
      const reviewAgent =
        agents.find((a) => a.id !== implAgent.id && a.role === 'reviewer') ??
        agents.find((a) => a.id !== implAgent.id) ??
        implAgent;
      const implId = newId('task');
      const revId = newId('task');
      return [
        baseTask(
          implId,
          `Implement: ${implAgent.name}`,
          `Implement minimal, clean solution for: ${obj}`,
          implAgent.id,
          [],
          10,
          relevantFilePaths.slice(0, 4)
        ),
        baseTask(
          revId,
          `Review diff & handoff: ${reviewAgent.name}`,
          `Review strictly the diffs, test output, and structured handoff produced by ${implAgent.name} for: ${obj}`,
          reviewAgent.id,
          [implId],
          5,
          relevantFilePaths.slice(0, 4)
        ),
      ];
    }

    if (mode === 'consensus') {
      const proposerTasks = agents.map((agent, idx) =>
        baseTask(
          newId('task'),
          `Independent proposal: ${agent.name}`,
          `Independently propose the best technical solution and trade-offs for: ${obj}. Do not assume peer agreement.`,
          agent.id,
          [],
          10 - idx,
          relevantFilePaths.slice(0, 3)
        )
      );
      const arbiter =
        this.efficiency.selectBestAgent(agents, 'architect review coordinate', run.operationMode) ?? agents[0];
      const synthTask = baseTask(
        newId('task'),
        `Synthesize consensus: ${arbiter.name}`,
        `Compare all independent proposals from structured handoffs, call out disagreements, and select the highest-value plan for: ${obj}`,
        arbiter.id,
        proposerTasks.map((t) => t.id),
        1,
        relevantFilePaths.slice(0, 3)
      );
      return [...proposerTasks, synthTask];
    }

    // smart_delegation: route each canonical engineering phase to the best-fit agent + budget policy.
    const phases = [
      { key: 'plan', hint: 'plan architect breakdown', title: 'Scope & architecture plan', desc: `Produce a minimal plan and target file list for: ${obj}` },
      { key: 'exec', hint: 'implement code build', title: 'Focused implementation', desc: `Execute the scoped plan cleanly for: ${obj}` },
      { key: 'verify', hint: 'review audit test verify', title: 'Diff & quality verification', desc: `Verify diffs, edge cases, and acceptance criteria for: ${obj}` },
    ];
    const usedIds = new Set<string>();
    const out: Array<Omit<TaskRecord, 'createdAt'>> = [];
    let prev: string | null = null;
    for (let i = 0; i < phases.length; i++) {
      const ph = phases[i];
      // Prefer distinct agents when available, otherwise reuse best-fit.
      const candidates = agents.filter((a) => !usedIds.has(a.id));
      const pool = candidates.length > 0 ? candidates : agents;
      const picked = this.efficiency.selectBestAgent(pool, ph.hint, run.operationMode) ?? agents[0];
      usedIds.add(picked.id);
      const id = newId('task');
      out.push(baseTask(id, `${ph.title} → ${picked.name}`, ph.desc, picked.id, prev ? [prev] : [], phases.length - i, relevantFilePaths.slice(0, 4)));
      prev = id;
    }
    return out;
  }

  private async driveRunLoop(runId: string, useIsolatedWorktrees: boolean): Promise<void> {
    const control = this.activeControls.get(runId);
    if (!control) return;
    const run = this.db.getRun(runId);
    if (!run) return;
    const project = this.db.getProject(run.projectId);
    if (!project) return;

    const deadline = Date.now() + run.timeoutMs;
    const maxConcurrent = run.mode === 'parallel' || run.mode === 'consensus' ? 3 : 1;
    const inFlight = new Set<Promise<void>>();

    try {
      while (!control.cancelled) {
        if (Date.now() > deadline) {
          this.cancelInternal(runId, `Workflow timed out after ${Math.round(run.timeoutMs / 1000)}s.`);
          break;
        }

        // Wait cleanly if paused.
        if (control.paused) {
          await new Promise<void>((resolve) => control.resumeWaiters.push(resolve));
          if (control.cancelled) break;
        }

        const currentRun = this.db.getRun(runId)!;
        const tasks = this.db.listTasksForRun(runId);

        if (currentRun.iterationCount >= currentRun.maxIterations && inFlight.size === 0) {
          this.emitEvent({
            projectId: project.id,
            runId,
            taskId: null,
            agentId: null,
            type: 'warning',
            message: `Reached maxIterations guard (${currentRun.maxIterations}). Stopping loop safely.`,
            data: null,
          });
          this.cancelRemainingPending(runId, 'Max iterations limit reached');
          break;
        }

        // Cancel tasks blocked by failed/cancelled dependencies.
        for (const blocked of getBlockedByFailure(tasks)) {
          this.db.updateTask(blocked.id, {
            status: 'cancelled',
            error: 'Upstream dependency failed or was cancelled.',
            completedAt: new Date().toISOString(),
          });
          this.emitEvent({
            projectId: project.id,
            runId,
            taskId: blocked.id,
            agentId: blocked.agentId,
            type: 'task_cancelled',
            message: `Cancelled "${blocked.title}" because an upstream task did not complete.`,
            data: null,
          });
        }

        const refreshed = this.db.listTasksForRun(runId);
        if (isRunSettled(refreshed) && inFlight.size === 0) {
          break;
        }

        const ready = getReadyTasks(refreshed, maxConcurrent);
        if (ready.length > 0) {
          for (const task of ready) {
            this.db.updateRun(runId, { iterationCount: (this.db.getRun(runId)?.iterationCount ?? 0) + 1 });
            const p = this.executeTask(runId, task.id, control, useIsolatedWorktrees).finally(() => {
              inFlight.delete(p);
            });
            inFlight.add(p);
          }
        }

        if (inFlight.size > 0) {
          await Promise.race(inFlight);
        } else {
          break;
        }
      }

      if (inFlight.size > 0) {
        await Promise.allSettled(inFlight);
      }

      this.db.releaseRunLocks(runId);
      const finalTasks = this.db.listTasksForRun(runId);
      const anyFailed = finalTasks.some((t) => t.status === 'failed');
      const allCompleted = finalTasks.length > 0 && finalTasks.every((t) => t.status === 'completed');

      const finalRun = this.db.getRun(runId)!;
      const status = control.cancelled
        ? 'cancelled'
        : allCompleted
          ? 'completed'
          : anyFailed
            ? 'failed'
            : 'completed';

      const criteria = finalRun.acceptanceCriteria.map((c) => ({
        ...c,
        satisfied: allCompleted,
        evidence: allCompleted ? `Verified by ${finalTasks.length} completed task(s).` : undefined,
      }));

      const summary = allCompleted
        ? `Completed ${finalTasks.length}/${finalTasks.length} tasks. Context sent: ~${finalRun.actualContextTokensEst.toLocaleString()} tokens (baseline est: ~${finalRun.baselineEstimatedTokens.toLocaleString()}).`
        : control.cancelled
          ? finalRun.error ?? 'Workflow cancelled by user.'
          : `Finished with ${finalTasks.filter((t) => t.status === 'failed').length} failed task(s).`;

      this.db.updateRun(runId, {
        status,
        acceptanceCriteria: criteria,
        summary,
        completedAt: new Date().toISOString(),
      });

      this.emitEvent({
        projectId: project.id,
        runId,
        taskId: null,
        agentId: null,
        type: status === 'completed' ? 'run_completed' : status === 'cancelled' ? 'run_cancelled' : 'run_failed',
        message: summary,
        data: { status, taskCount: finalTasks.length },
      });
    } finally {
      this.activeControls.delete(runId);
      this.notifyState(project.id);
    }
  }

  private async executeTask(
    runId: string,
    taskId: string,
    control: ActiveRunControl,
    useIsolatedWorktrees: boolean
  ): Promise<void> {
    const run = this.db.getRun(runId);
    const task = this.db.getTask(taskId);
    if (!run || !task) return;
    const project = this.db.getProject(run.projectId);
    const agent = this.db.getAgent(task.agentId);
    if (!project || !agent || agent.projectId !== run.projectId || (project.relayOnly && agent.providerId !== 'relay')) {
      this.db.updateTask(taskId, { status: 'failed', error: 'Project or agent missing.', completedAt: new Date().toISOString() });
      return;
    }

    const policy = this.efficiency.getPolicy(run.operationMode);

    // Compute duplicate-task cache fingerprint using current file hashes.
    const allFiles = this.workspace.scanFiles(project.workspacePath, 200);
    const selectedFiles = this.efficiency.selectRelevantFiles(allFiles, `${run.objective} ${task.description}`, task.targetFiles, run.operationMode);
    const targetPaths = task.targetFiles.length > 0 ? task.targetFiles : selectedFiles.map((f) => f.path);
    const fileHashes = this.workspace.computeFileHashes(project.workspacePath, targetPaths);
    const fingerprint = this.efficiency.fingerprintTask(task.title, task.description, targetPaths, fileHashes);

    // Reusable task result cache check (Economy / Balanced modes).
    if (policy.allowTaskReuse) {
      const cached = this.db.getCachedTask(fingerprint);
      const hashesMatch =
        cached &&
        JSON.stringify(cached.fileHashes) === JSON.stringify(fileHashes) &&
        cached.outputSummary.length > 0;
      if (cached && hashesMatch && cached.taskId !== taskId) {
        this.db.updateTask(taskId, {
          status: 'completed',
          fingerprint,
          reusedFromTaskId: cached.taskId,
          outputSummary: `[Reused cached result from ${cached.taskId}] ${cached.outputSummary}`,
          streamText: cached.outputSummary,
          handoff: cached.handoff,
          completedAt: new Date().toISOString(),
        });
        this.emitEvent({
          projectId: project.id,
          runId,
          taskId,
          agentId: agent.id,
          type: 'task_reused',
          message: `Reused verified result from prior task ${cached.taskId} (matching file hashes) to avoid redundant tokens.`,
          data: { reusedFromTaskId: cached.taskId, fingerprint },
        });
        this.notifyState(project.id);
        return;
      }
    }

    // File-level write lock coordination for mutating agents.
    let activeWorkspace = project.workspacePath;
    let worktreePath: string | null = null;
    let branchName: string | null = null;

    if (agent.permissions.writeWorkspace && targetPaths.length > 0) {
      const conflicts: string[] = [];
      for (const rel of targetPaths) {
        const res = this.db.acquireFileLock({
          filePath: rel,
          projectId: project.id,
          runId,
          taskId,
          agentId: agent.id,
        });
        if (!res.acquired) conflicts.push(rel);
      }

      if (conflicts.length > 0) {
        if (useIsolatedWorktrees) {
          const wt = await this.workspace.createAgentWorktree(project.workspacePath, runId, agent.name).catch(() => null);
          if (wt) {
            activeWorkspace = wt.worktreePath;
            worktreePath = wt.worktreePath;
            branchName = wt.branchName;
            this.emitEvent({
              projectId: project.id,
              runId,
              taskId,
              agentId: agent.id,
              type: 'efficiency_note',
              message: `Isolated ${agent.name} into Git worktree branch ${wt.branchName} to prevent file conflict on ${conflicts.join(', ')}.`,
              data: wt,
            });
          }
        }
        if (!worktreePath) {
          const approved = await this.requestApproval(run, task, agent, {
            category: 'write_conflict',
            title: `File write conflict: ${conflicts[0]}`,
            detail: `Another concurrent task holds a write lock on ${conflicts.join(', ')}. Allow ${agent.name} to proceed anyway?`,
            commandOrPath: conflicts.join(', '),
            riskLevel: 'high',
          });
          if (!approved) {
            this.db.updateTask(taskId, {
              status: 'cancelled',
              error: `Aborted due to concurrent write lock on ${conflicts.join(', ')}`,
              completedAt: new Date().toISOString(),
            });
            this.notifyState(project.id);
            return;
          }
        }
      }
    }

    // Budget enforcement check (token budget).
    const usageBefore = this.db.getUsageSummary(project.id);
    if (
      project.budgetTokens > 0 &&
      usageBefore.totalInputTokens + usageBefore.totalOutputTokens >= project.budgetTokens
    ) {
      this.db.updateTask(taskId, {
        status: 'failed',
        error: `Project token budget (${project.budgetTokens.toLocaleString()}) exhausted.`,
        completedAt: new Date().toISOString(),
      });
      this.emitEvent({
        projectId: project.id,
        runId,
        taskId,
        agentId: agent.id,
        type: 'warning',
        message: `Skipped "${task.title}" because project token budget is exhausted.`,
        data: null,
      });
      this.db.releaseTaskLocks(taskId);
      this.notifyState(project.id);
      return;
    }

    // Gather structured upstream handoffs (never raw peer conversation logs!).
    const upstreamTasks = task.dependsOn
      .map((id) => this.db.getTask(id))
      .filter((t): t is TaskRecord => Boolean(t && t.handoff));
    const upstreamHandoffs = upstreamTasks.map((t) => t.handoff!);

    // Reviewers receive diffs + handoffs, not full developer files.
    const diffSummary = await this.workspace.getCompactDiffSummary(activeWorkspace, policy.maxContextTokens * 2);
    const shouldIncludeSnippets = agent.role !== 'reviewer' && (!policy.preferDiffOnly || !diffSummary);
    const fileSnippets: Array<{ path: string; content: string }> = [];
    if (shouldIncludeSnippets) {
      for (const f of selectedFiles.slice(0, policy.maxContextFiles)) {
        try {
          fileSnippets.push({
            path: f.path,
            content: this.workspace.readFileSafe(activeWorkspace, f.path, 10_000),
          });
        } catch {
          // Skip sensitive or unreadable files cleanly.
        }
      }
    }

    const memory = this.db.listMemory(project.id);
    const envelope = this.efficiency.buildPromptEnvelope({
      agent,
      task,
      objective: run.objective,
      operationMode: run.operationMode,
      upstreamHandoffs,
      relevantFiles: selectedFiles,
      diffSummary,
      memory,
      fileSnippets,
    });

    // Update run baseline & context consumption estimates.
    const refreshedRun = this.db.getRun(runId)!;
    this.db.updateRun(runId, {
      baselineEstimatedTokens: refreshedRun.baselineEstimatedTokens + envelope.baselineTokensEst,
      actualContextTokensEst: refreshedRun.actualContextTokensEst + envelope.contextTokensEst,
    });

    const controller = new AbortController();
    control.controllers.set(taskId, controller);

    this.db.updateTask(taskId, {
      status: 'running',
      attempts: task.attempts + 1,
      fingerprint,
      worktreePath,
      branchName,
      startedAt: new Date().toISOString(),
      error: null,
    });

    this.emitEvent({
      projectId: project.id,
      runId,
      taskId,
      agentId: agent.id,
      type: 'task_started',
      message: `${agent.name} started "${task.title}" (context ~${envelope.contextTokensEst.toLocaleString()} tok vs ~${envelope.baselineTokensEst.toLocaleString()} naive baseline).`,
      data: {
        providerId: agent.providerId,
        model: agent.model,
        contextTokensEst: envelope.contextTokensEst,
        baselineTokensEst: envelope.baselineTokensEst,
        filesSelected: selectedFiles.map((f) => f.path),
      },
    });
    this.notifyState(project.id);

    const adapter = this.providers.get(agent.providerId);
    const credentials = this.providers.getCredentials(agent.providerId);
    if (credentials.apiKey) this.security.registerSecret(credentials.apiKey);

    let streamedBuffer = '';
    let lastFlush = Date.now();

    try {
      const result = await adapter.run({
        runId,
        taskId,
        agent,
        workspacePath: activeWorkspace,
        systemPrompt: envelope.stableSystemPrefix,
        userPrompt: envelope.dynamicTaskPrompt,
        enablePromptCaching: envelope.enableCaching,
        maxOutputTokens: Math.max(256, Math.round(agent.maxOutputTokens * policy.maxOutputTokensMultiplier)),
        sessionId: task.sessionId,
        relevantFiles: selectedFiles.map((f) => f.path),
        signal: controller.signal,
        credentials,
        onDelta: (chunk) => {
          const clean = this.security.redact(chunk).text;
          streamedBuffer += clean;
          if (Date.now() - lastFlush > 120) {
            this.db.updateTask(taskId, { streamText: streamedBuffer });
            this.emitEvent({
              projectId: project.id,
              runId,
              taskId,
              agentId: agent.id,
              type: 'stream_delta',
              message: clean,
              data: null,
            });
            lastFlush = Date.now();
          } else {
            this.bus.emit({
              id: newId('tmp'),
              projectId: project.id,
              runId,
              taskId,
              agentId: agent.id,
              type: 'stream_delta',
              message: clean,
              data: null,
              createdAt: new Date().toISOString(),
            });
          }
        },
        onToolCall: (name, detail) => {
          this.emitEvent({
            projectId: project.id,
            runId,
            taskId,
            agentId: agent.id,
            type: 'tool_call',
            message: `${agent.name} → ${name}: ${this.security.redact(detail).text}`,
            data: { tool: name },
          });
        },
        onApprovalNeeded: async (req) => this.requestApproval(run, task, agent, req),
      });

      const cleanText = this.security.redact(result.text).text;
      const handoff = this.efficiency.extractHandoff(
        task,
        cleanText,
        selectedFiles.map((f) => f.path),
        'Pass verified results to downstream task.'
      );

      // Record usage honestly (null stays null — never fabricated!).
      const estCost =
        result.reportedCostUsd === null && result.usageAvailable
          ? estimateCostUsd(agent.providerId, agent.model, {
              inputTokens: result.inputTokens,
              outputTokens: result.outputTokens,
              cachedInputTokens: result.cachedInputTokens,
              cacheWriteTokens: result.cacheWriteTokens,
            })
          : null;

      this.db.insertUsage({
        projectId: project.id,
        runId,
        taskId,
        agentId: agent.id,
        providerId: agent.providerId,
        model: agent.model,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        cachedInputTokens: result.cachedInputTokens,
        cacheWriteTokens: result.cacheWriteTokens,
        reasoningTokens: result.reasoningTokens,
        contextTokensEst: envelope.contextTokensEst,
        reportedCostUsd: result.reportedCostUsd,
        estimatedCostUsd: estCost,
        costSource:
          result.reportedCostUsd !== null
            ? 'reported'
            : estCost !== null
              ? 'estimated'
              : 'unavailable',
        usageAvailable: result.usageAvailable,
        simulated: result.simulated,
      });

      this.db.updateTask(taskId, {
        status: 'completed',
        outputSummary: handoff.results,
        streamText: cleanText,
        handoff,
        sessionId: result.sessionId,
        completedAt: new Date().toISOString(),
      });

      // Cache result for future identical task fingerprints.
      this.db.setCachedTask({
        fingerprint,
        projectId: project.id,
        taskId,
        fileHashes,
        outputSummary: handoff.results,
        handoff,
      });

      // Persist structured handoffs to downstream dependent tasks.
      const dependents = this.db.listTasksForRun(runId).filter((t) => t.dependsOn.includes(taskId));
      const commRounds = (this.db.getRun(runId)?.commRoundCount ?? 0) + (dependents.length > 0 ? 1 : 0);
      this.db.updateRun(runId, { commRoundCount: commRounds });

      for (const dep of dependents) {
        const hoffTokens = estimateTokens(JSON.stringify(handoff));
        this.db.insertHandoff({
          runId,
          taskId,
          fromAgentId: agent.id,
          toAgentId: dep.agentId,
          payload: handoff,
          contextTokensEst: hoffTokens,
          baselineTokensEst: estimateTokens(cleanText) + 1200,
        });
        this.emitEvent({
          projectId: project.id,
          runId,
          taskId,
          agentId: agent.id,
          type: 'handoff_sent',
          message: `Structured handoff sent from ${agent.name} → "${dep.title}" (~${hoffTokens} tok)`,
          data: { handoff: handoff as unknown as Record<string, unknown>, toTaskId: dep.id },
        });
      }

      // Extract compressed architectural decision memory automatically when present.
      if (handoff.decisions.length > 0) {
        const memContent = handoff.decisions.slice(0, 3).join(' | ');
        this.db.upsertMemory({
          projectId: project.id,
          category: agent.role === 'architect' ? 'architecture' : 'decision',
          title: `${agent.name}: ${task.title.slice(0, 48)}`,
          content: memContent,
          sourceTaskId: taskId,
          pinned: false,
          tokenEst: estimateTokens(memContent),
        });
      }

      this.emitEvent({
        projectId: project.id,
        runId,
        taskId,
        agentId: agent.id,
        type: 'task_completed',
        message: `${agent.name} completed "${task.title}"${result.simulated ? ' [simulated]' : ''}.`,
        data: { usageAvailable: result.usageAvailable, simulated: result.simulated },
      });
    } catch (err) {
      const cancelled = controller.signal.aborted || control.cancelled || (err instanceof Error && err.name === 'AbortError');
      const errMsg = this.security.redact(err instanceof Error ? err.message : String(err)).text;
      this.db.updateTask(taskId, {
        status: cancelled ? 'cancelled' : 'failed',
        streamText: streamedBuffer,
        error: cancelled ? 'Cancelled' : errMsg,
        completedAt: new Date().toISOString(),
      });
      this.emitEvent({
        projectId: project.id,
        runId,
        taskId,
        agentId: agent.id,
        type: cancelled ? 'task_cancelled' : 'task_failed',
        message: cancelled ? `${agent.name} cancelled "${task.title}".` : `${agent.name} failed "${task.title}": ${errMsg}`,
        data: null,
      });
    } finally {
      control.controllers.delete(taskId);
      this.db.releaseTaskLocks(taskId);
      this.notifyState(project.id);
    }
  }

  private async requestApproval(
    run: WorkflowRunRecord,
    task: TaskRecord,
    agent: AgentConfig,
    req: {
      category: ApprovalRequest['category'];
      title: string;
      detail: string;
      commandOrPath: string;
      riskLevel: ApprovalRequest['riskLevel'];
    }
  ): Promise<boolean> {
    const approval = this.db.insertApproval({
      projectId: run.projectId,
      runId: run.id,
      taskId: task.id,
      agentId: agent.id,
      category: req.category,
      title: this.security.redact(req.title).text,
      detail: this.security.redact(req.detail).text,
      commandOrPath: this.security.redact(req.commandOrPath).text,
      riskLevel: req.riskLevel,
      status: 'pending',
    });
    this.db.updateTask(task.id, { status: 'awaiting_approval' });
    this.db.updateRun(run.id, { status: 'awaiting_approval' });
    this.emitEvent({
      projectId: run.projectId,
      runId: run.id,
      taskId: task.id,
      agentId: agent.id,
      type: 'approval_requested',
      message: `Approval requested: ${approval.title} (${approval.riskLevel} risk)`,
      data: { approvalId: approval.id, category: approval.category },
    });
    this.notifyState(run.projectId);

    const approved = await new Promise<boolean>((resolve) => {
      this.pendingApprovals.set(approval.id, { resolve });
    });

    this.db.updateTask(task.id, { status: 'running' });
    this.db.updateRun(run.id, { status: 'running' });
    this.notifyState(run.projectId);
    return approved;
  }

  resolveApproval(approvalId: string, decision: 'approved' | 'denied'): ApprovalRequest {
    const updated = this.db.resolveApproval(approvalId, decision);
    this.db.insertAudit({
      projectId: updated.projectId,
      actor: 'user',
      action: `approval.${decision}`,
      target: updated.commandOrPath,
      decision: decision === 'approved' ? 'approved' : 'denied',
      detail: updated.title,
    });
    this.emitEvent({
      projectId: updated.projectId,
      runId: updated.runId,
      taskId: updated.taskId,
      agentId: updated.agentId,
      type: 'approval_resolved',
      message: `Approval ${decision}: ${updated.title}`,
      data: { approvalId, decision },
    });
    const waiter = this.pendingApprovals.get(approvalId);
    if (waiter) {
      this.pendingApprovals.delete(approvalId);
      waiter.resolve(decision === 'approved');
    }
    this.notifyState(updated.projectId);
    return updated;
  }

  pauseWorkflow(runId: string): WorkflowRunRecord {
    const control = this.activeControls.get(runId);
    const run = this.db.getRun(runId);
    if (!run) throw new Error(`Run not found: ${runId}`);
    if (control) {
      control.paused = true;
    }
    const updated = this.db.updateRun(runId, { status: 'paused' });
    this.emitEvent({
      projectId: run.projectId,
      runId,
      taskId: null,
      agentId: null,
      type: 'run_paused',
      message: 'Workflow paused. Running tasks finish safely at checkpoint before next task starts.',
      data: null,
    });
    this.notifyState(run.projectId);
    return updated;
  }

  resumeWorkflow(runId: string): WorkflowRunRecord {
    const run = this.db.getRun(runId);
    if (!run) throw new Error(`Run not found: ${runId}`);
    const control = this.activeControls.get(runId);
    const updated = this.db.updateRun(runId, { status: 'running', error: null });
    this.emitEvent({
      projectId: run.projectId,
      runId,
      taskId: null,
      agentId: null,
      type: 'run_resumed',
      message: 'Workflow resumed from persisted SQLite task state.',
      data: null,
    });
    if (control) {
      control.paused = false;
      const waiters = control.resumeWaiters.splice(0);
      for (const w of waiters) w();
    } else {
      // Restart loop after application restart without losing completed task history!
      const freshControl: ActiveRunControl = {
        paused: false,
        cancelled: false,
        controllers: new Map(),
        resumeWaiters: [],
      };
      this.activeControls.set(runId, freshControl);
      void this.driveRunLoop(runId, false);
    }
    this.notifyState(run.projectId);
    return updated;
  }

  cancelWorkflow(runId: string): WorkflowRunRecord {
    return this.cancelInternal(runId, 'Cancelled by user.');
  }

  private cancelInternal(runId: string, reason: string): WorkflowRunRecord {
    const run = this.db.getRun(runId);
    if (!run) throw new Error(`Run not found: ${runId}`);
    const control = this.activeControls.get(runId);
    if (control) {
      control.cancelled = true;
      control.paused = false;
      for (const w of control.resumeWaiters.splice(0)) w();
      for (const controller of control.controllers.values()) {
        controller.abort();
      }
    }
    for (const appr of this.db.listApprovals(run.projectId)) {
      if (appr.runId === runId && appr.status === 'pending') {
        this.resolveApproval(appr.id, 'denied');
      }
    }
    this.cancelRemainingPending(runId, reason);
    this.db.releaseRunLocks(runId);
    const updated = this.db.updateRun(runId, {
      status: 'cancelled',
      error: reason,
      completedAt: new Date().toISOString(),
    });
    this.emitEvent({
      projectId: run.projectId,
      runId,
      taskId: null,
      agentId: null,
      type: 'run_cancelled',
      message: reason,
      data: null,
    });
    this.notifyState(run.projectId);
    return updated;
  }

  private cancelRemainingPending(runId: string, reason: string): void {
    for (const t of this.db.listTasksForRun(runId)) {
      if (t.status === 'pending' || t.status === 'awaiting_approval') {
        this.db.updateTask(t.id, {
          status: 'cancelled',
          error: reason,
          completedAt: new Date().toISOString(),
        });
      }
    }
  }

  async waitForRunIdle(runId: string, timeoutMs = 15_000): Promise<WorkflowRunRecord> {
    const start = Date.now();
    while (this.activeControls.has(runId) && Date.now() - start < timeoutMs) {
      await new Promise((r) => setTimeout(r, 25));
    }
    return this.db.getRun(runId)!;
  }

  async shutdown(): Promise<void> {
    const activeIds = Array.from(this.activeControls.keys());
    for (const runId of activeIds) {
      this.cancelInternal(runId, 'Application shutting down.');
    }
    await Promise.all(activeIds.map((id) => this.waitForRunIdle(id, 3000)));
    await this.providers.shutdown();
  }
}
