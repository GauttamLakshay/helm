import fs from 'node:fs';
import { LocalRelay } from './providers/relay';
import path from 'node:path';
import type {
  CreateProjectInput,
  SaveAgentInput,
  SaveMemoryInput,
  SaveProviderConfigInput,
} from '../shared/ipc';
import type {
  AgentConfig,
  ApprovalRequest,
  ArtifactScanResult,
  AuditLogEntry,
  BenchmarkRunRecord,
  CollaborationMode,
  CompiledContextPacket,
  ContextLevel,
  DelegationDecision,
  EvidenceRef,
  GitStatusInfo,
  HeadStateSnapshot,
  HeadTurnInput,
  HeadTurnResult,
  HostSetupStatus,
  HostVerifyResult,
  MemoryEntry,
  NativeAgentSession,
  NativeHostId,
  NativeQueueTask,
  OptimizerOverview,
  PreflightEstimate,
  ProjectRecord,
  ProjectSnapshotState,
  ProviderConnectionResult,
  ProviderCredentialStatus,
  ProviderId,
  SnapshotRecord,
  StartWorkflowInput,
  SupervisorComparisonRecord,
  SupervisorMessageRecord,
  SupervisorMode,
  SupervisorReport,
  SupervisorStateSnapshot,
  TaskCategory,
  TaskTestResult,
  VerificationReport,
  WorkflowRunRecord,
} from '../shared/types';
import { ROLE_BY_ID } from '../shared/roles';
import { ActivityIndex } from './activity-index';
import { AdaptiveCollaborationEngine } from './adaptive-engine';
import { ArtifactScanner } from './artifact-scanner';
import { BenchmarkLab } from './benchmark';
import { BudgetManager } from './budget-manager';
import { ContextCompiler } from './context-compiler';
import { HelmDB } from './db';
import { estimateTokens, TokenEfficiencyEngine } from './efficiency';
import { OrchestrationEventBus } from './event-bus';
import { HeadController } from './head-controller';
import { connectHost, disconnectHost, getHostStatuses, verifyHost } from './host-setup';
import { OrchestrationEngine } from './orchestrator';
import { ProviderRegistry } from './providers/registry';
import { AdaptiveModelRouter, analyzeMemoryHealth } from './router';
import { SecurityGuard } from './security';
import { SupervisorController, type ReviewRequest } from './supervisor-controller';
import { EvidenceVerifier } from './verification';
import { WorkspaceManager } from './workspace';

export interface SecretVaultBackend {
  getStatus(providerId: ProviderId): ProviderCredentialStatus;
  listStatuses(): ProviderCredentialStatus[];
  save(input: SaveProviderConfigInput): Promise<ProviderCredentialStatus>;
  revoke(providerId: ProviderId): ProviderCredentialStatus;
  getDecrypted(providerId: ProviderId): { apiKey: string | null; baseUrl: string | null };
  readonly encryptionBackend: 'os-safestorage' | 'memory-only' | 'unavailable';
}

export class HelmService {
  public readonly db: HelmDB;
  public readonly bus: OrchestrationEventBus;
  public readonly security: SecurityGuard;
  public readonly workspace: WorkspaceManager;
  public readonly efficiency: TokenEfficiencyEngine;
  public readonly compiler: ContextCompiler;
  public readonly router: AdaptiveModelRouter;
  public readonly adaptive: AdaptiveCollaborationEngine;
  public readonly verifier: EvidenceVerifier;
  public readonly budget: BudgetManager;
  public readonly benchmarkLab: BenchmarkLab;
  public readonly relay: LocalRelay;
  public readonly providers: ProviderRegistry;
  public readonly orchestrator: OrchestrationEngine;
  public readonly head: HeadController;
  public readonly activity: ActivityIndex;
  public readonly artifacts: ArtifactScanner;
  public readonly supervisor: SupervisorController;
  private readonly lastDecisions = new Map<string, DelegationDecision>();
  private readonly lastVerifications = new Map<string, VerificationReport>();

  constructor(dbPath: string, private readonly vault: SecretVaultBackend) {
    this.db = new HelmDB(dbPath);
    this.bus = new OrchestrationEventBus();
    this.security = new SecurityGuard();
    this.workspace = new WorkspaceManager(this.security);
    this.efficiency = new TokenEfficiencyEngine(this.security);
    this.compiler = new ContextCompiler(this.security, {
      getIndexedSymbols: (fp, fh) => this.db.getIndexedSymbols(fp, fh),
      saveIndexedSymbols: (fp, fh, syms) => this.db.saveIndexedSymbols(fp, fh, syms),
      deleteIndexedSymbols: (fp) => this.db.deleteIndexedSymbols(fp),
    });
    this.router = new AdaptiveModelRouter(this.db);
    this.adaptive = new AdaptiveCollaborationEngine(this.router);
    this.verifier = new EvidenceVerifier(this.workspace, this.security);
    this.budget = new BudgetManager(this.db);
    this.relay = new LocalRelay(path.join(path.dirname(dbPath), 'relay'), this.security, this.db);
    this.providers = new ProviderRegistry((providerId) => this.vault.getDecrypted(providerId), this.relay);
    this.benchmarkLab = new BenchmarkLab(
      this.compiler,
      this.adaptive,
      this.workspace,
      this.security,
      this.providers
    );
    this.orchestrator = new OrchestrationEngine(
      this.db,
      this.bus,
      this.security,
      this.workspace,
      this.efficiency,
      this.providers
    );
    this.head = new HeadController(
      this.db,
      this.bus,
      this.security,
      this.workspace,
      this.compiler,
      this.router,
      this.adaptive,
      this.verifier,
      this.budget,
      this.providers,
      (projectId, title, content, category) =>
        this.saveMemory({ projectId, title, content, category, pinned: false })
    );
    this.activity = new ActivityIndex(this.db, this.bus, this.security);
    this.artifacts = new ArtifactScanner(this.db, this.security);
    this.supervisor = new SupervisorController(
      this.db,
      this.bus,
      this.security,
      this.workspace,
      this.compiler,
      this.verifier,
      this.budget,
      this.providers,
      this.activity,
      this.artifacts
    );
  }

  getEncryptionBackend(): string {
    return this.vault.encryptionBackend;
  }

  availability(projectId:string) {
    return this.db.availability.list(projectId, this.relay.knownWorkers(projectId).map(w=>w.host));
  }

  setAvailability(projectId:string, scope:import('../shared/availability').AvailabilityScope, target:string, off:boolean) {
    this.db.availability.set(projectId,scope,target,off);
    if (off) this.providers.revokeBlocked();
    this.relay.onChange();
    this.bus.emitStateChanged(projectId);
    return this.availability(projectId);
  }

  listProjects(): ProjectRecord[] {
    return this.db.listProjects();
  }

  async createProject(input: CreateProjectInput): Promise<ProjectSnapshotState> {
    const cleanPath = path.resolve(input.workspacePath);
    if (!fs.existsSync(cleanPath) || !fs.statSync(cleanPath).isDirectory()) {
      throw new Error(`Workspace folder does not exist or is not a directory: ${cleanPath}`);
    }

    const project = this.db.insertProject({
      name: input.name.trim() || path.basename(cleanPath),
      workspacePath: cleanPath,
      relayOnly: input.preset === 'relay',
      operationMode: input.operationMode ?? 'balanced',
      defaultWorkflowMode: input.defaultWorkflowMode ?? 'sequential',
      budgetTokens: input.budgetTokens ?? 250_000,
      budgetUsd: input.budgetUsd ?? 10,
      testCommand: input.testCommand ?? detectDefaultTestCommand(cleanPath),
    });

    const preset = input.preset ?? 'mock-pair';
    this.seedAgentPreset(project.id, preset);

    this.db.insertAudit({
      projectId: project.id,
      actor: 'user',
      action: 'project.create',
      target: cleanPath,
      decision: 'allowed',
      detail: `Created project "${project.name}" with preset ${preset}`,
    });

    return this.orchestrator.getProjectState(project.id);
  }

  private seedAgentPreset(projectId: string, preset: NonNullable<CreateProjectInput['preset']>): void {
    const defs: Array<Omit<SaveAgentInput, 'projectId'>> = (() => {
      switch (preset) {
        case 'relay':
          return (['architect', 'developer', 'reviewer'] as const).map((role, i) => ({
            name: ['Lead', 'Builder', 'Reviewer'][i],
            providerId: 'relay' as const,
            model: ['lead', 'builder', 'reviewer'][i],
            role,
            instructions: ROLE_BY_ID[role].defaultInstructions,
            reasoningLevel: ROLE_BY_ID[role].defaultReasoning,
            tokenBudget: 60_000,
            permissions: { ...ROLE_BY_ID[role].defaultPermissions, writeWorkspace: false,
              runCommands: false, runTests: false, gitWrite: false, networkAccess: false },
            tools: [],
            enabled: true,
          }));
        case 'codex-claude':
          return [
            {
              name: 'Claude Architect',
              providerId: 'claude-agent',
              model: 'claude-sonnet-4-5',
              role: 'architect',
              instructions: ROLE_BY_ID.architect.defaultInstructions,
              reasoningLevel: 'high',
              tokenBudget: 60_000,
              permissions: ROLE_BY_ID.architect.defaultPermissions,
              tools: ROLE_BY_ID.architect.defaultTools,
              enabled: true,
              accentColor: '#38bdf8',
            },
            {
              name: 'Codex Builder',
              providerId: 'codex',
              model: 'gpt-5.3-codex',
              role: 'developer',
              instructions: ROLE_BY_ID.developer.defaultInstructions,
              reasoningLevel: 'medium',
              tokenBudget: 90_000,
              permissions: ROLE_BY_ID.developer.defaultPermissions,
              tools: ROLE_BY_ID.developer.defaultTools,
              enabled: true,
              accentColor: '#2dd4bf',
            },
            {
              name: 'Claude Reviewer',
              providerId: 'claude-api',
              model: 'claude-sonnet-4-5-20250929',
              role: 'reviewer',
              instructions: ROLE_BY_ID.reviewer.defaultInstructions,
              reasoningLevel: 'high',
              tokenBudget: 40_000,
              permissions: ROLE_BY_ID.reviewer.defaultPermissions,
              tools: ROLE_BY_ID.reviewer.defaultTools,
              enabled: true,
              accentColor: '#f59e0b',
            },
          ];
        case 'antigravity-claude':
          return [
            {
              name: 'Antigravity Planner',
              providerId: 'antigravity',
              model: 'gemini-2.5-pro',
              role: 'architect',
              instructions: ROLE_BY_ID.architect.defaultInstructions,
              reasoningLevel: 'high',
              tokenBudget: 60_000,
              permissions: ROLE_BY_ID.architect.defaultPermissions,
              tools: ROLE_BY_ID.architect.defaultTools,
              enabled: true,
              accentColor: '#38bdf8',
            },
            {
              name: 'Claude Agent',
              providerId: 'claude-agent',
              model: 'claude-sonnet-4-5',
              role: 'developer',
              instructions: ROLE_BY_ID.developer.defaultInstructions,
              reasoningLevel: 'medium',
              tokenBudget: 80_000,
              permissions: ROLE_BY_ID.developer.defaultPermissions,
              tools: ROLE_BY_ID.developer.defaultTools,
              enabled: true,
              accentColor: '#2dd4bf',
            },
          ];
        case 'gemini-openai':
          return [
            {
              name: 'Gemini Strategist',
              providerId: 'gemini-api',
              model: 'gemini-2.5-flash',
              role: 'architect',
              instructions: ROLE_BY_ID.architect.defaultInstructions,
              reasoningLevel: 'medium',
              tokenBudget: 50_000,
              permissions: ROLE_BY_ID.architect.defaultPermissions,
              tools: ROLE_BY_ID.architect.defaultTools,
              enabled: true,
              accentColor: '#38bdf8',
            },
            {
              name: 'OpenAI Engineer',
              providerId: 'openai-api',
              model: 'gpt-4.1',
              role: 'developer',
              instructions: ROLE_BY_ID.developer.defaultInstructions,
              reasoningLevel: 'medium',
              tokenBudget: 70_000,
              permissions: ROLE_BY_ID.developer.defaultPermissions,
              tools: ROLE_BY_ID.developer.defaultTools,
              enabled: true,
              accentColor: '#2dd4bf',
            },
          ];
        case 'local-cloud':
          return [
            {
              name: 'Local Scout',
              providerId: 'local-openai',
              model: 'qwen2.5-coder:7b',
              role: 'researcher',
              instructions: ROLE_BY_ID.researcher.defaultInstructions,
              reasoningLevel: 'none',
              tokenBudget: 80_000,
              permissions: ROLE_BY_ID.researcher.defaultPermissions,
              tools: ROLE_BY_ID.researcher.defaultTools,
              enabled: true,
              accentColor: '#60a5fa',
            },
            {
              name: 'Cloud Reviewer',
              providerId: 'openai-api',
              model: 'gpt-4.1-mini',
              role: 'reviewer',
              instructions: ROLE_BY_ID.reviewer.defaultInstructions,
              reasoningLevel: 'medium',
              tokenBudget: 40_000,
              permissions: ROLE_BY_ID.reviewer.defaultPermissions,
              tools: ROLE_BY_ID.reviewer.defaultTools,
              enabled: true,
              accentColor: '#f59e0b',
            },
          ];
        case 'empty':
          return [];
        case 'mock-pair':
        default:
          return [
            {
              name: 'Atlas (Architect)',
              providerId: 'mock',
              model: 'mock-architect-v1',
              role: 'architect',
              instructions: ROLE_BY_ID.architect.defaultInstructions,
              reasoningLevel: 'high',
              tokenBudget: 60_000,
              permissions: ROLE_BY_ID.architect.defaultPermissions,
              tools: ROLE_BY_ID.architect.defaultTools,
              enabled: true,
              accentColor: '#38bdf8',
            },
            {
              name: 'Forge (Developer)',
              providerId: 'mock',
              model: 'mock-developer-v1',
              role: 'developer',
              instructions: ROLE_BY_ID.developer.defaultInstructions,
              reasoningLevel: 'medium',
              tokenBudget: 80_000,
              permissions: ROLE_BY_ID.developer.defaultPermissions,
              tools: ROLE_BY_ID.developer.defaultTools,
              enabled: true,
              accentColor: '#2dd4bf',
            },
            {
              name: 'Vigil (Reviewer)',
              providerId: 'mock',
              model: 'mock-reviewer-v1',
              role: 'reviewer',
              instructions: ROLE_BY_ID.reviewer.defaultInstructions,
              reasoningLevel: 'high',
              tokenBudget: 40_000,
              permissions: ROLE_BY_ID.reviewer.defaultPermissions,
              tools: ROLE_BY_ID.reviewer.defaultTools,
              enabled: true,
              accentColor: '#f59e0b',
            },
          ];
      }
    })();

    defs.forEach((def, idx) => {
      this.db.upsertAgent({
        ...def,
        projectId,
        maxOutputTokens: def.maxOutputTokens ?? 2048,
        sortOrder: idx,
        accentColor: def.accentColor ?? ROLE_BY_ID[def.role].accentColor,
      });
    });
  }

  updateProject(
    projectId: string,
    patch: Partial<Pick<ProjectRecord, 'name' | 'operationMode' | 'defaultWorkflowMode' | 'maxDelegationRounds' | 'budgetTokens' | 'budgetUsd' | 'testCommand'>>
  ): ProjectRecord {
    const updated = this.db.updateProject(projectId, patch);
    this.bus.emitStateChanged(projectId);
    return updated;
  }

  deleteProject(projectId: string): void {
    this.relay.cancelProject(projectId);
    this.db.deleteProject(projectId);
  }

  getProjectState(projectId: string): Promise<ProjectSnapshotState> {
    return this.orchestrator.getProjectState(projectId);
  }

  saveAgent(input: SaveAgentInput): AgentConfig {
    const existingCount = this.db.listAgents(input.projectId).length;
    const saved = this.db.upsertAgent({
      id: input.id,
      projectId: input.projectId,
      name: input.name.trim() || 'Unnamed Agent',
      providerId: input.providerId,
      model: input.model.trim(),
      role: input.role,
      customRoleLabel: input.customRoleLabel,
      instructions: input.instructions,
      reasoningLevel: input.reasoningLevel,
      tokenBudget: Math.max(1000, input.tokenBudget),
      maxOutputTokens: Math.max(256, input.maxOutputTokens ?? 2048),
      permissions: input.permissions,
      tools: input.tools,
      enabled: input.enabled,
      sortOrder: input.id ? (this.db.getAgent(input.id)?.sortOrder ?? existingCount) : existingCount,
      accentColor: input.accentColor ?? ROLE_BY_ID[input.role].accentColor,
    });
    this.bus.emitStateChanged(input.projectId);
    return saved;
  }

  deleteAgent(agentId: string): void {
    const existing = this.db.getAgent(agentId);
    this.db.deleteAgent(agentId);
    if (existing) this.bus.emitStateChanged(existing.projectId);
  }

  estimateWorkflow(input: StartWorkflowInput): PreflightEstimate {
    return this.orchestrator.estimateWorkflow(input);
  }

  startWorkflow(input: StartWorkflowInput): Promise<WorkflowRunRecord> {
    return this.orchestrator.startWorkflow(input);
  }

  pauseWorkflow(runId: string): WorkflowRunRecord {
    return this.orchestrator.pauseWorkflow(runId);
  }

  resumeWorkflow(runId: string): WorkflowRunRecord {
    return this.orchestrator.resumeWorkflow(runId);
  }

  cancelWorkflow(runId: string): WorkflowRunRecord {
    return this.orchestrator.cancelWorkflow(runId);
  }

  resolveApproval(approvalId: string, decision: 'approved' | 'denied'): ApprovalRequest {
    return this.orchestrator.resolveApproval(approvalId, decision);
  }

  getGitStatus(projectId: string): Promise<GitStatusInfo> {
    const p = this.db.getProject(projectId);
    if (!p) throw new Error(`Project not found: ${projectId}`);
    return this.workspace.getGitStatus(p.workspacePath);
  }

  getFileDiff(projectId: string, relativePath: string): Promise<string> {
    const p = this.db.getProject(projectId);
    if (!p) throw new Error(`Project not found: ${projectId}`);
    return this.workspace.getFileDiff(p.workspacePath, relativePath);
  }

  async createSnapshot(projectId: string, label: string): Promise<SnapshotRecord> {
    const p = this.db.getProject(projectId);
    if (!p) throw new Error(`Project not found: ${projectId}`);
    const gitRef = await this.workspace.createGitSnapshotRef(p.workspacePath, label);
    const manifest = this.workspace.createManifestSnapshot(p.workspacePath);
    const snap = this.db.insertSnapshot({ projectId, runId: null, label: label || 'Manual snapshot', gitRef, manifest });
    this.db.insertAudit({
      projectId,
      actor: 'user',
      action: 'workspace.snapshot',
      target: snap.id,
      decision: 'allowed',
      detail: `Captured ${snap.fileCount} files${gitRef ? ` (git ${gitRef})` : ''}`,
    });
    this.bus.emitStateChanged(projectId);
    return snap;
  }

  rollbackSnapshot(projectId: string, snapshotId: string): { restoredFiles: string[]; message: string } {
    const p = this.db.getProject(projectId);
    if (!p) throw new Error(`Project not found: ${projectId}`);
    const snap = this.db.getSnapshotWithManifest(snapshotId);
    if (!snap || snap.record.projectId !== projectId) throw new Error('Snapshot not found for project.');
    const restored = this.workspace.restoreManifestSnapshot(p.workspacePath, snap.manifest);
    this.db.insertAudit({
      projectId,
      actor: 'user',
      action: 'workspace.rollback',
      target: snapshotId,
      decision: 'approved',
      detail: `Restored ${restored.length} modified file(s) from "${snap.record.label}"`,
    });
    this.bus.emitStateChanged(projectId);
    return {
      restoredFiles: restored,
      message: restored.length > 0 ? `Restored ${restored.length} file(s).` : 'Workspace already matches snapshot hashes.',
    };
  }

  async runProjectTests(projectId: string, command?: string): Promise<TaskTestResult> {
    const p = this.db.getProject(projectId);
    if (!p) throw new Error(`Project not found: ${projectId}`);
    const cmd = (command?.trim() || p.testCommand.trim());
    if (!cmd) {
      throw new Error('No test command configured. Set a test command in project settings or input field.');
    }
    const risk = this.security.assessCommand(cmd);
    if (risk.requiresApproval) {
      throw new Error(`Blocked potentially risky test command (${risk.reasons.join(', ')}).`);
    }
    const res = await this.workspace.runCommand(p.workspacePath, cmd, 120_000);
    const savedEvt = this.db.insertEvent({
      projectId,
      runId: this.db.listRuns(projectId)[0]?.id ?? null,
      taskId: null,
      agentId: null,
      type: 'test_completed',
      message: `Test "${cmd}" → ${res.summary}`,
      data: { testResult: res as unknown as Record<string, unknown> },
    });
    this.activity.record(projectId, 'test_completed', `Test "${cmd}" → ${res.summary}`, {
      data: { passed: res.passed, exitCode: res.exitCode },
    });
    this.bus.emit(savedEvt);
    this.db.insertAudit({
      projectId,
      actor: 'user',
      action: 'workspace.test',
      target: cmd,
      decision: 'allowed',
      detail: res.summary,
    });
    this.bus.emitStateChanged(projectId);
    return res;
  }

  saveMemory(input: SaveMemoryInput): MemoryEntry {
    const content = this.security.redact(input.content).text;
    const saved = this.db.upsertMemory({
      id: input.id,
      projectId: input.projectId,
      category: input.category,
      title: input.title.trim(),
      content,
      sourceTaskId: null,
      pinned: Boolean(input.pinned),
      tokenEst: estimateTokens(content),
    });
    const project = this.db.getProject(input.projectId);
    if (project) {
      const fileRefs = Array.from(
        new Set((content.match(/[A-Za-z0-9_./\\-]+\.(?:ts|tsx|js|jsx|py|go|rs|json|md|css|yml)/g) ?? []).map((m) => m.replace(/\\/g, '/')))
      ).slice(0, 8);
      const fileHashes = this.workspace.computeFileHashes(project.workspacePath, fileRefs);
      this.db.upsertMemoryMeta(saved.id, 'user', fileRefs, fileHashes);
    }
    this.bus.emitStateChanged(input.projectId);
    return saved;
  }

  deleteMemory(memoryId: string): void {
    this.db.deleteMemory(memoryId);
  }

  // ---------------- Helm 2.0 Optimizer Facade ----------------

  async compileContextPreview(projectId: string, objective: string, mode: CollaborationMode): Promise<CompiledContextPacket> {
    const p = this.db.getProject(projectId);
    if (!p) throw new Error(`Project not found: ${projectId}`);
    const files = this.workspace.scanFiles(p.workspacePath, 160);
    const diffText = await this.workspace.getCompactDiffSummary(p.workspacePath, 6000);
    const memory = this.db.listMemory(projectId);
    const packet = this.compiler.compile({
      workspacePath: p.workspacePath,
      objective,
      files,
      diffText,
      memory,
      mode,
    });
    this.db.saveContextPacket(projectId, packet);
    return packet;
  }

  async evaluateDelegation(projectId: string, objective: string, mode: CollaborationMode): Promise<DelegationDecision> {
    const p = this.db.getProject(projectId);
    if (!p) throw new Error(`Project not found: ${projectId}`);
    const packet = await this.compileContextPreview(projectId, objective, mode);
    const usage = this.db.getUsageSummary(projectId);
    const decision = this.adaptive.evaluate({
      objective,
      requestedMode: mode,
      agents: this.db.listAgents(projectId),
      packet,
      remainingBudgetTokens: usage.tokensRemaining,
      remainingBudgetUsd: usage.budgetUsdRemaining,
      hasCachedResult: false,
      freshMemoryHits: packet.memoryIds.length,
    });
    this.lastDecisions.set(projectId, decision);
    return decision;
  }

  async runVerification(projectId: string): Promise<VerificationReport> {
    const p = this.db.getProject(projectId);
    if (!p) throw new Error(`Project not found: ${projectId}`);
    const activeRun = this.db.listRuns(projectId)[0] ?? null;
    const report = await this.verifier.verifyProject({
      projectId,
      runId: activeRun?.id ?? null,
      workspacePath: p.workspacePath,
      configuredTestCommand: p.testCommand,
      acceptanceCriteria: activeRun?.acceptanceCriteria.map((c) => c.label) ?? [],
    });
    this.lastVerifications.set(projectId, report);
    this.activity.record(
      projectId,
      report.allPassed ? 'build_completed' : 'regression_detected',
      `Verification ${report.allPassed ? 'passed' : 'failed'} (${report.checks.filter((c) => c.passed).length}/${report.checks.length} checks)`,
      { data: { allPassed: report.allPassed } }
    );
    this.db.insertAudit({
      projectId,
      actor: 'verifier',
      action: 'evidence.verify',
      target: p.workspacePath,
      decision: report.allPassed ? 'allowed' : 'error',
      detail: `${report.checks.filter((c) => c.passed).length}/${report.checks.length} checks passed`,
    });
    this.bus.emitStateChanged(projectId);
    return report;
  }

  recordRoutingFeedback(
    projectId: string,
    providerId: ProviderId,
    model: string,
    category: TaskCategory,
    accepted: boolean
  ): void {
    this.router.recordUserFeedback(providerId, model, category, accepted);
    this.db.insertAudit({
      projectId,
      actor: 'user',
      action: accepted ? 'router.accept' : 'router.reject',
      target: `${providerId}:${model} (${category})`,
      decision: accepted ? 'approved' : 'denied',
      detail: 'User feedback recorded for adaptive model routing.',
    });
    this.bus.emitStateChanged(projectId);
  }

  setProviderTokenLimit(providerId: ProviderId, maxTokens: number): void {
    this.db.setProviderTokenLimit(providerId, maxTokens);
  }

  async runBenchmark(projectId: string, taskTitle: string, objective: string, simulated: boolean): Promise<BenchmarkRunRecord> {
    const p = this.db.getProject(projectId);
    if (!p) throw new Error(`Project not found: ${projectId}`);
    const run = await this.benchmarkLab.runBenchmark({
      projectId,
      workspacePath: p.workspacePath,
      taskTitle,
      objective,
      agents: this.db.listAgents(projectId),
      simulated,
    });
    this.db.insertBenchmarkRun(run);
    this.bus.emitStateChanged(projectId);
    return run;
  }

  getHostStatuses(): HostSetupStatus[] {
    const sessions = this.db.listNativeSessions();
    const pendingTasks = this.db.listNativeTasks({ status: 'pending', limit: 100 });
    const pendingByApp: Record<string, number> = {};
    for (const t of pendingTasks) pendingByApp[t.toAgent] = (pendingByApp[t.toAgent] ?? 0) + 1;
    return getHostStatuses(sessions, pendingByApp);
  }

  connectHost(host: NativeHostId, workspacePath: string): HostSetupStatus {
    const res = connectHost(host, workspacePath);
    this.db.insertAudit({
      projectId: null,
      actor: 'user',
      action: `host.connect.${host}`,
      target: res.configPath,
      decision: 'allowed',
      detail: `${res.detail} (backup: ${res.backupPath ?? 'n/a'})`,
    });
    return this.getHostStatuses().find((h) => h.host === host) ?? res;
  }

  disconnectHost(host: NativeHostId): HostSetupStatus {
    const res = disconnectHost(host);
    this.db.insertAudit({
      projectId: null,
      actor: 'user',
      action: `host.disconnect.${host}`,
      target: res.configPath,
      decision: 'allowed',
      detail: 'Removed Helm MCP registration cleanly (backup preserved).',
    });
    return this.getHostStatuses().find((h) => h.host === host) ?? res;
  }

  verifyHost(host: NativeHostId, workspacePath: string): Promise<HostVerifyResult> {
    return verifyHost(host, workspacePath);
  }

  listNativeSessions(): NativeAgentSession[] {
    return this.db.listNativeSessions();
  }

  listNativeTasks(projectId?: string): NativeQueueTask[] {
    return this.db.listNativeTasks({ projectId, limit: 40 });
  }

  reorderAgents(projectId: string, orderedIds: string[]): void {
    this.db.reorderAgents(projectId, orderedIds);
    this.bus.emitStateChanged(projectId);
  }

  // ---------------- Head AI Architecture Facade ----------------

  getHeadState(projectId: string): HeadStateSnapshot {
    return this.head.getHeadState(projectId);
  }

  setHeadAgent(projectId: string, agentId: string): HeadStateSnapshot {
    return this.head.setHeadAgent(projectId, agentId);
  }

  sendHeadMessage(input: HeadTurnInput): Promise<HeadTurnResult> {
    return this.head.sendMessage(input);
  }

  newHeadSession(projectId: string, title?: string): HeadStateSnapshot {
    return this.head.newSession(projectId, title);
  }

  // ---------------- Supervisor AI & Cross-Agent Intelligence Facade ----------------

  getSupervisorState(projectId: string): SupervisorStateSnapshot {
    const p = this.db.getProject(projectId);
    if (p) this.activity.watchProject(p.id, p.workspacePath);
    return this.supervisor.getState(projectId);
  }

  configureSupervisor(
    projectId: string,
    patch: { supervisorAgentId?: string | null; supervisorMode?: SupervisorMode; maxSupervisorRounds?: number }
  ): SupervisorStateSnapshot {
    return this.supervisor.configure(projectId, patch);
  }

  reviewWithSupervisor(req: ReviewRequest): Promise<SupervisorReport> {
    return this.supervisor.reviewProject(req);
  }

  sendSupervisorMessage(projectId: string, message: string, contextLevel: ContextLevel = 2): Promise<SupervisorMessageRecord> {
    return this.supervisor.sendMessage(projectId, message, contextLevel);
  }

  deliverSupervisorReportToHead(projectId: string, reportId: string): { delivered: boolean; message: string } {
    return this.supervisor.deliverReportToHead(projectId, reportId);
  }

  scanArtifacts(projectId: string, extractVideoKeyframes = true): ArtifactScanResult {
    const p = this.db.getProject(projectId);
    if (!p) throw new Error(`Project not found: ${projectId}`);
    const result = this.artifacts.scan(projectId, p.workspacePath, extractVideoKeyframes);
    this.activity.record(
      projectId,
      'artifact_created',
      `Scanned ${result.artifacts.length} artifact(s), eliminated ${result.duplicatesEliminated} duplicate(s), extracted ${result.keyframesExtracted} keyframe(s)`,
      { data: { ffmpegAvailable: result.ffmpegAvailable } }
    );
    this.bus.emitStateChanged(projectId);
    return result;
  }

  runSupervisorComparison(projectId: string, taskTitle: string, simulated = true): Promise<SupervisorComparisonRecord> {
    return this.supervisor.runComparison(projectId, taskTitle, simulated);
  }

  getHierarchicalEvidence(
    projectId: string,
    level: ContextLevel,
    sinceIso?: string
  ): Promise<{ text: string; refs: EvidenceRef[]; fileHashes: Record<string, string>; artifactHashes: Record<string, string>; tokenEst: number }> {
    return this.supervisor.buildHierarchicalContext(projectId, level, sinceIso);
  }

  async getOptimizerOverview(projectId: string): Promise<OptimizerOverview> {
    const p = this.db.getProject(projectId);
    if (!p) throw new Error(`Project not found: ${projectId}`);
    const files = this.workspace.scanFiles(p.workspacePath, 160);
    const memory = this.db.listMemory(projectId);
    const meta = this.db.listMemoryMeta(projectId);
    return {
      lastPacket: this.db.getLatestContextPacket(projectId),
      lastDecision: this.lastDecisions.get(projectId) ?? null,
      lastVerification: this.lastVerifications.get(projectId) ?? null,
      routingStats: this.db.listRoutingStats(),
      reservations: this.db.listReservations(projectId),
      memoryHealth: analyzeMemoryHealth(memory, files, meta),
      benchmarks: this.db.listBenchmarkRuns(projectId),
      hosts: this.getHostStatuses(),
      providerTokenLimits: this.db.listProviderTokenLimits(),
    };
  }

  listCredentialStatuses(): ProviderCredentialStatus[] {
    return this.vault.listStatuses();
  }

  async saveProviderConfig(input: SaveProviderConfigInput): Promise<ProviderCredentialStatus> {
    if (input.apiKey) this.security.registerSecret(input.apiKey);
    const status = await this.vault.save(input);
    this.db.insertAudit({
      projectId: null,
      actor: 'user',
      action: 'credential.update',
      target: input.providerId,
      decision: 'allowed',
      detail: input.clearApiKey
        ? 'Cleared stored API credential'
        : input.apiKey
          ? `Stored encrypted credential (${status.encryptionBackend})`
          : 'Updated endpoint configuration',
    });
    return status;
  }

  revokeProviderCredential(providerId: ProviderId): ProviderCredentialStatus {
    const old = this.vault.getDecrypted(providerId);
    this.security.unregisterSecret(old.apiKey);
    const status = this.vault.revoke(providerId);
    this.db.insertAudit({
      projectId: null,
      actor: 'user',
      action: 'credential.revoke',
      target: providerId,
      decision: 'allowed',
      detail: 'Revoked and wiped stored credential',
    });
    return status;
  }

  async testProviderConnection(providerId: ProviderId, project = ''): Promise<ProviderConnectionResult> {
    const creds = this.providers.getCredentials(providerId,project);
    if (creds.apiKey) this.security.registerSecret(creds.apiKey);
    const res = await this.providers.testConnection(providerId,project);
    this.db.insertAudit({
      projectId: null,
      actor: 'system',
      action: 'provider.test',
      target: providerId,
      decision: res.connected ? 'allowed' : 'error',
      detail: this.security.redact(res.message).text,
    });
    return res;
  }

  listAuditLogs(projectId?: string): AuditLogEntry[] {
    return this.db.listAuditLogs(projectId, 150);
  }

  async shutdown(): Promise<void> {
    this.relay.shutdown();
    this.activity.stopAll();
    await this.orchestrator.shutdown();
    this.db.close();
  }
}

function detectDefaultTestCommand(workspacePath: string): string {
  const pkgPath = path.join(workspacePath, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { scripts?: Record<string, string> };
      if (pkg.scripts?.test && !pkg.scripts.test.includes('no test specified')) {
        return 'npm test';
      }
    } catch {
      // Ignore invalid package.json.
    }
  }
  if (fs.existsSync(path.join(workspacePath, 'pyproject.toml')) || fs.existsSync(path.join(workspacePath, 'pytest.ini'))) {
    return 'pytest';
  }
  if (fs.existsSync(path.join(workspacePath, 'Cargo.toml'))) {
    return 'cargo test';
  }
  return '';
}
