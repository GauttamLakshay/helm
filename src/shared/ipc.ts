import type { ForgeAPI } from './forge';
import type { DiscoveryAPI } from './discovery';
import type { SkillsAPI } from './skills';
import type { ExperienceAPI } from './experience';
import type { EvolveAPI } from './evolve';
import type { BuildRequest, AppBuild, BuildState, Appearance } from './build';
import type { CodeMap, LocalUsage, UsageHost, LogPreview } from './toolbox';
import type { CanvasBoard, CanvasCard, CanvasTask, WebFormat } from './canvas';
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
  OperationMode,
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
  TimelineEvent,
  VerificationReport,
  WorkflowMode,
  WorkflowRunRecord,
} from './types';

export interface CreateProjectInput {
  name: string;
  workspacePath: string;
  operationMode?: OperationMode;
  defaultWorkflowMode?: WorkflowMode;
  budgetTokens?: number;
  budgetUsd?: number;
  testCommand?: string;
  preset?: 'relay' | 'mock-pair' | 'codex-claude' | 'antigravity-claude' | 'gemini-openai' | 'local-cloud' | 'empty';
}

export interface SaveAgentInput {
  id?: string;
  projectId: string;
  name: string;
  providerId: ProviderId;
  model: string;
  role: AgentConfig['role'];
  customRoleLabel?: string;
  instructions: string;
  reasoningLevel: AgentConfig['reasoningLevel'];
  tokenBudget: number;
  maxOutputTokens?: number;
  permissions: AgentConfig['permissions'];
  tools: string[];
  enabled: boolean;
  accentColor?: string;
}

export interface SaveProviderConfigInput {
  providerId: ProviderId;
  apiKey?: string;
  clearApiKey?: boolean;
  baseUrl?: string;
}

export interface SaveMemoryInput {
  id?: string;
  projectId: string;
  category: MemoryEntry['category'];
  title: string;
  content: string;
  pinned?: boolean;
}

export interface HelmAPI extends EvolveAPI, ExperienceAPI, SkillsAPI, ForgeAPI, DiscoveryAPI {
  availability(id:string): Promise<import('./availability').Availability[]>;
  setAvailability(id:string,scope:import('./availability').AvailabilityScope,target:string,off:boolean): Promise<import('./availability').Availability[]>;
  codeMap(projectId: string): Promise<CodeMap>;
  localUsage(host: UsageHost): Promise<LocalUsage>;
  summarizeLog(input: string): Promise<LogPreview>;
  checkFeature(id:string,index:number,done:boolean):Promise<void>;
  buildState(projectId:string): Promise<BuildState>;
  buildLimit(projectId:string,limit:number|null):Promise<void>;
  previewDraft(projectId:string,id:string,design:Appearance,phone:boolean):Promise<void>;
  renderBuild(projectId:string,id:string,design?:Appearance,phone?:boolean):Promise<string>;
  buildApp(projectId:string, request:BuildRequest): Promise<AppBuild>;
  stopBuild(projectId:string): Promise<void>;
  openBuild(projectId:string, id:string, action:'preview'|'folder'|'launch'|'stop'|'export'): Promise<void>;
  loadCanvas(projectId: string): Promise<{board: CanvasBoard; hasObscura: boolean}>;
  saveCanvas(projectId: string, board: CanvasBoard): Promise<void>;
  capturePage(projectId: string, url: string, format: WebFormat): Promise<NonNullable<CanvasCard['result']>>;
  runCanvasAgent(projectId: string, task: CanvasTask): Promise<NonNullable<CanvasCard['result']>>;
  launchAccess(projectId: string, access: import('./types').LaunchAccess): Promise<void>;
  addLauncher(projectId: string, spec: import('./types').LaunchSpec): Promise<void>;
  removeLauncher(projectId: string, id: string): Promise<void>;
  agentActivity(projectId: string): Promise<import('./types').AgentActivity[]>;
  pairPanel(projectId: string, enabled: boolean): Promise<string>;
  relayState(projectId: string): Promise<{folder: string; jobs: import('./types').RelayJob[]; worker: string; gguf: string;
    detected:string[]; settings: import('./types').LaunchSettings; extension: string; paired: boolean;
    workers: import('./types').RelayWorker[]; client: string; dataDir: string}>;
  replyRelay(projectId: string, id: string, reply: string | null): Promise<void>;
  onRelayChange(listener: () => void): () => void;
  // Dialog / Workspace helpers
  pickDirectory(): Promise<string | null>;
  getAppInfo(): Promise<{ version: string; platform: string; dataDir: string; encryptionBackend: string }>;

  // Projects
  listProjects(): Promise<ProjectRecord[]>;
  createProject(input: CreateProjectInput): Promise<ProjectSnapshotState>;
  updateProject(
    projectId: string,
    patch: Partial<Pick<ProjectRecord, 'name' | 'operationMode' | 'defaultWorkflowMode' | 'maxDelegationRounds' | 'budgetTokens' | 'budgetUsd' | 'testCommand'>>
  ): Promise<ProjectRecord>;
  deleteProject(projectId: string): Promise<void>;
  getProjectState(projectId: string): Promise<ProjectSnapshotState>;

  // Agents
  saveAgent(input: SaveAgentInput): Promise<AgentConfig>;
  deleteAgent(agentId: string): Promise<void>;

  // Workflows
  estimateWorkflow(input: StartWorkflowInput): Promise<PreflightEstimate>;
  startWorkflow(input: StartWorkflowInput): Promise<WorkflowRunRecord>;
  pauseWorkflow(runId: string): Promise<WorkflowRunRecord>;
  resumeWorkflow(runId: string): Promise<WorkflowRunRecord>;
  cancelWorkflow(runId: string): Promise<WorkflowRunRecord>;
  resolveApproval(approvalId: string, decision: 'approved' | 'denied'): Promise<ApprovalRequest>;

  // Workspace, Diffs, Snapshots, Tests
  getGitStatus(projectId: string): Promise<GitStatusInfo>;
  getFileDiff(projectId: string, relativePath: string): Promise<string>;
  createSnapshot(projectId: string, label: string): Promise<SnapshotRecord>;
  rollbackSnapshot(projectId: string, snapshotId: string): Promise<{ restoredFiles: string[]; message: string }>;
  runProjectTests(projectId: string, command?: string): Promise<TaskTestResult>;

  // Memory
  saveMemory(input: SaveMemoryInput): Promise<MemoryEntry>;
  deleteMemory(memoryId: string): Promise<void>;

  // Providers & Security
  listCredentialStatuses(): Promise<ProviderCredentialStatus[]>;
  saveProviderConfig(input: SaveProviderConfigInput): Promise<ProviderCredentialStatus>;
  revokeProviderCredential(providerId: ProviderId): Promise<ProviderCredentialStatus>;
  testProviderConnection(providerId: ProviderId,projectId?:string): Promise<ProviderConnectionResult>;
  listAuditLogs(projectId?: string): Promise<AuditLogEntry[]>;

  // Real-time event subscriptions
  onEvent(listener: (event: TimelineEvent) => void): () => void;
  onStateChanged(listener: (payload: { projectId: string }) => void): () => void;

  // Helm 2.0 Optimizer, Context Compiler, Router, Benchmarks & Official Host Setup
  getOptimizerOverview(projectId: string): Promise<OptimizerOverview>;
  compileContextPreview(projectId: string, objective: string, mode: CollaborationMode): Promise<CompiledContextPacket>;
  evaluateDelegation(projectId: string, objective: string, mode: CollaborationMode): Promise<DelegationDecision>;
  runVerification(projectId: string): Promise<VerificationReport>;
  recordRoutingFeedback(
    projectId: string,
    providerId: ProviderId,
    model: string,
    category: TaskCategory,
    accepted: boolean
  ): Promise<void>;
  setProviderTokenLimit(providerId: ProviderId, maxTokens: number): Promise<void>;
  runBenchmark(projectId: string, taskTitle: string, objective: string, simulated: boolean): Promise<BenchmarkRunRecord>;
  getHostStatuses(): Promise<HostSetupStatus[]>;
  connectHost(host: NativeHostId, workspacePath: string): Promise<HostSetupStatus>;
  disconnectHost(host: NativeHostId): Promise<HostSetupStatus>;
  verifyHost(host: NativeHostId, workspacePath: string): Promise<HostVerifyResult>;
  listNativeSessions(): Promise<NativeAgentSession[]>;
  listNativeTasks(projectId?: string): Promise<NativeQueueTask[]>;
  reorderAgents(projectId: string, orderedIds: string[]): Promise<void>;

  // Head AI Architecture
  getHeadState(projectId: string): Promise<HeadStateSnapshot>;
  setHeadAgent(projectId: string, agentId: string): Promise<HeadStateSnapshot>;
  sendHeadMessage(input: HeadTurnInput): Promise<HeadTurnResult>;
  newHeadSession(projectId: string, title?: string): Promise<HeadStateSnapshot>;

  // Supervisor AI & Cross-Agent Intelligence
  getSupervisorState(projectId: string): Promise<SupervisorStateSnapshot>;
  configureSupervisor(
    projectId: string,
    patch: { supervisorAgentId?: string | null; supervisorMode?: SupervisorMode; maxSupervisorRounds?: number }
  ): Promise<SupervisorStateSnapshot>;
  reviewWithSupervisor(
    projectId: string,
    trigger: SupervisorReport['trigger'],
    contextLevel?: ContextLevel,
    force?: boolean
  ): Promise<SupervisorReport>;
  sendSupervisorMessage(projectId: string, message: string, contextLevel?: ContextLevel): Promise<SupervisorMessageRecord>;
  deliverSupervisorReportToHead(projectId: string, reportId: string): Promise<{ delivered: boolean; message: string }>;
  scanArtifacts(projectId: string, extractVideoKeyframes?: boolean): Promise<ArtifactScanResult>;
  runSupervisorComparison(projectId: string, taskTitle: string, simulated?: boolean): Promise<SupervisorComparisonRecord>;
}
