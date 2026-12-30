export type LaunchAccess = 'ask' | 'turbo' | 'off';
export interface LaunchSpec {
  host: string;
  channel: string;
  models: string[];
  policy: RelayWorker['policy'];
  specialty: RelayWorker['specialty'];
}
export interface LaunchProfile extends LaunchSpec {
  id: string;
  executable: string;
  ggufPath?: string;
}
export interface LaunchSettings {
  access: LaunchAccess;
  profiles: LaunchProfile[];
}
export interface AgentActivity {
  agentId: string;
  name: string;
  channel: string;
  status: 'working' | 'asking' | 'waiting' | 'sleeping';
}

export interface RelayWorker {
  onDemand?: boolean;
  id: string;
  channel: string;
  host: string;
  models: string[];
  specialty: TaskCategory | 'general';
  policy: 'prefer' | 'normal' | 'reserve';
  selection: 'argument' | 'gguf' | 'agy';
  busy: boolean;
}

export interface RelayRoute {
  workerId: string;
  host: string;
  model: string;
  channel: string;
}

export interface RelayJob {
  taskId?: string;
  asking?: boolean;
  route?: RelayRoute;
  id: string;
  agent: string;
  channel: string;
  prompt: string;
  expiresAt: number;
}

export type ProviderId =
  | 'relay'
  | 'codex'
  | 'claude-agent'
  | 'claude-api'
  | 'openai-api'
  | 'gemini-api'
  | 'antigravity'
  | 'local-openai'
  | 'mock';

export type ProviderKind = 'coding-agent' | 'model-api' | 'local-endpoint' | 'mock';

export type AgentRoleId =
  | 'architect'
  | 'developer'
  | 'reviewer'
  | 'debugger'
  | 'tester'
  | 'researcher'
  | 'ui-ux-designer'
  | 'project-manager';

export type ReasoningLevel = 'none' | 'low' | 'medium' | 'high';

export type OperationMode = 'economy' | 'balanced' | 'maximum_quality';

export type CollaborationMode =
  | 'auto'
  | 'solo_smart'
  | 'economy'
  | 'balanced'
  | 'expert_review'
  | 'maximum_quality';

export type TaskCategory =
  | 'architecture'
  | 'implementation'
  | 'debugging'
  | 'code_review'
  | 'ui_design'
  | 'research'
  | 'testing'
  | 'documentation';

export type TokenTelemetrySource = 'provider_reported' | 'locally_estimated' | 'unavailable';

export type CostClassification =
  | 'actual_api_charge'
  | 'estimated_api_charge'
  | 'subscription_unavailable'
  | 'unavailable';

export type WorkflowMode =
  | 'sequential'
  | 'parallel'
  | 'review'
  | 'consensus'
  | 'smart_delegation';

export type TaskStatus =
  | 'pending'
  | 'running'
  | 'awaiting_approval'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type RunStatus =
  | 'idle'
  | 'running'
  | 'paused'
  | 'awaiting_approval'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type CostSource = 'reported' | 'estimated' | 'mixed' | 'unavailable';

export type ApprovalCategory =
  | 'destructive_command'
  | 'sensitive_file'
  | 'external_transfer'
  | 'write_conflict'
  | 'elevated_action'
  | 'shell_command';

export type ApprovalStatus = 'pending' | 'approved' | 'denied';

export interface AgentPermissions {
  readWorkspace: boolean;
  writeWorkspace: boolean;
  runCommands: boolean;
  runTests: boolean;
  gitWrite: boolean;
  networkAccess: boolean;
  requireApprovalForWrite: boolean;
}

export interface AgentConfig {
  id: string;
  projectId: string;
  name: string;
  providerId: ProviderId;
  model: string;
  role: AgentRoleId;
  customRoleLabel?: string;
  instructions: string;
  reasoningLevel: ReasoningLevel;
  tokenBudget: number;
  maxOutputTokens: number;
  permissions: AgentPermissions;
  tools: string[];
  enabled: boolean;
  sortOrder: number;
  accentColor: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectRecord {
  relayOnly?: boolean;
  id: string;
  name: string;
  workspacePath: string;
  operationMode: OperationMode;
  defaultWorkflowMode: WorkflowMode;
  headAgentId: string | null;
  supervisorAgentId: string | null;
  supervisorMode: SupervisorMode;
  maxDelegationRounds: number;
  maxSupervisorRounds: number;
  budgetTokens: number;
  budgetUsd: number;
  testCommand: string;
  createdAt: string;
  updatedAt: string;
}

export interface AcceptanceCriterion {
  id: string;
  label: string;
  satisfied: boolean;
  evidence?: string;
}

export interface StructuredHandoff {
  taskId: string;
  objective: string;
  relevantFiles: string[];
  decisions: string[];
  results: string;
  unresolvedIssues: string[];
  nextAction: string;
}

export interface TaskTestResult {
  command: string;
  passed: boolean;
  exitCode: number | null;
  summary: string;
  outputTail: string;
  durationMs: number;
  executedAt: string;
}

export interface TaskRecord {
  id: string;
  runId: string;
  projectId: string;
  title: string;
  description: string;
  agentId: string;
  dependsOn: string[];
  status: TaskStatus;
  priority: number;
  attempts: number;
  maxRetries: number;
  targetFiles: string[];
  outputSummary: string;
  streamText: string;
  handoff: StructuredHandoff | null;
  fingerprint: string | null;
  reusedFromTaskId: string | null;
  testResult: TaskTestResult | null;
  sessionId: string | null;
  worktreePath: string | null;
  branchName: string | null;
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
}

export interface WorkflowRunRecord {
  id: string;
  projectId: string;
  objective: string;
  mode: WorkflowMode;
  operationMode: OperationMode;
  status: RunStatus;
  acceptanceCriteria: AcceptanceCriterion[];
  maxIterations: number;
  maxCommRounds: number;
  timeoutMs: number;
  iterationCount: number;
  commRoundCount: number;
  baselineEstimatedTokens: number;
  actualContextTokensEst: number;
  gitSnapshotRef: string | null;
  summary: string | null;
  error: string | null;
  startedAt: string;
  completedAt: string | null;
}

export interface HandoffRecord {
  id: string;
  runId: string;
  taskId: string;
  fromAgentId: string;
  toAgentId: string | null;
  payload: StructuredHandoff;
  contextTokensEst: number;
  baselineTokensEst: number;
  createdAt: string;
}

export interface TimelineEvent {
  id: string;
  projectId: string;
  runId: string | null;
  taskId: string | null;
  agentId: string | null;
  type:
    | 'run_started'
    | 'run_paused'
    | 'run_resumed'
    | 'run_completed'
    | 'run_failed'
    | 'run_cancelled'
    | 'task_scheduled'
    | 'task_started'
    | 'task_reused'
    | 'stream_delta'
    | 'tool_call'
    | 'handoff_sent'
    | 'approval_requested'
    | 'approval_resolved'
    | 'task_completed'
    | 'task_failed'
    | 'task_cancelled'
    | 'file_changed'
    | 'test_completed'
    | 'efficiency_note'
    | 'warning'
    | 'error'
    | 'system';
  message: string;
  data: Record<string, unknown> | null;
  createdAt: string;
}

export interface MemoryEntry {
  id: string;
  projectId: string;
  category: 'decision' | 'architecture' | 'constraint' | 'bugfix' | 'convention' | 'summary';
  title: string;
  content: string;
  sourceTaskId: string | null;
  pinned: boolean;
  tokenEst: number;
  updatedAt: string;
}

export interface UsageRecord {
  id: string;
  projectId: string;
  runId: string | null;
  taskId: string | null;
  agentId: string;
  providerId: ProviderId;
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens: number | null;
  cacheWriteTokens: number | null;
  reasoningTokens: number | null;
  contextTokensEst: number;
  reportedCostUsd: number | null;
  estimatedCostUsd: number | null;
  costSource: CostSource;
  usageAvailable: boolean;
  simulated: boolean;
  createdAt: string;
}

export interface UsageSummary {
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCachedInputTokens: number;
  totalCacheWriteTokens: number;
  totalReasoningTokens: number;
  totalContextTokensEst: number;
  reportedCostUsd: number | null;
  estimatedCostUsd: number | null;
  hasUnavailableUsage: boolean;
  hasSimulatedUsage: boolean;
  budgetTokens: number;
  budgetUsd: number;
  tokensRemaining: number;
  budgetUsdRemaining: number | null;
  completedTasks: number;
  failedTasks: number;
  baselineEstimatedTokens: number;
  measuredDeltaTokens: number;
  efficiencyRatioPct: number | null;
  byProvider: Array<{
    providerId: ProviderId;
    requests: number;
    inputTokens: number | null;
    outputTokens: number | null;
    cachedTokens: number | null;
    reportedCostUsd: number | null;
    estimatedCostUsd: number | null;
    usageAvailable: boolean;
    simulated: boolean;
  }>;
  byAgent: Array<{
    agentId: string;
    agentName: string;
    providerId: ProviderId;
    model: string;
    requests: number;
    inputTokens: number | null;
    outputTokens: number | null;
    contextTokensEst: number;
    reportedCostUsd: number | null;
    estimatedCostUsd: number | null;
    tokenBudget: number;
    usageAvailable: boolean;
    simulated: boolean;
  }>;
}

export interface ApprovalRequest {
  id: string;
  projectId: string;
  runId: string;
  taskId: string;
  agentId: string;
  category: ApprovalCategory;
  title: string;
  detail: string;
  commandOrPath: string;
  riskLevel: 'low' | 'medium' | 'high' | 'critical';
  status: ApprovalStatus;
  createdAt: string;
  resolvedAt: string | null;
}

export interface AuditLogEntry {
  id: string;
  projectId: string | null;
  actor: string;
  action: string;
  target: string;
  decision: 'allowed' | 'denied' | 'approved' | 'redacted' | 'error';
  detail: string;
  createdAt: string;
}

export interface SnapshotRecord {
  id: string;
  projectId: string;
  runId: string | null;
  label: string;
  gitRef: string | null;
  fileCount: number;
  createdAt: string;
}

export interface FileLockRecord {
  filePath: string;
  projectId: string;
  runId: string;
  taskId: string;
  agentId: string;
  acquiredAt: string;
}

export interface WorkspaceFileInfo {
  path: string;
  sizeBytes: number;
  modifiedAt: string;
  hash: string;
  sensitive: boolean;
}

export interface GitStatusInfo {
  isGitRepo: boolean;
  branch: string | null;
  headRef: string | null;
  changedFiles: Array<{
    path: string;
    status: string;
    staged: boolean;
    additions: number;
    deletions: number;
  }>;
  worktrees: Array<{
    path: string;
    branch: string | null;
    head: string | null;
  }>;
  conflicts: string[];
  error?: string;
}

export interface ProviderCredentialStatus {
  providerId: ProviderId;
  hasSecret: boolean;
  secretHint: string | null;
  baseUrl: string | null;
  encryptionBackend: 'os-safestorage' | 'memory-only' | 'unavailable';
  updatedAt: string | null;
}

export interface ProviderConnectionResult {
  providerId: ProviderId;
  connected: boolean;
  status: 'connected' | 'unconfigured' | 'unavailable' | 'error';
  authMethod: string;
  message: string;
  discoveredModels: string[];
  supportsUsage: boolean;
  supportsCost: boolean;
  supportsResume: boolean;
  supportsCaching: boolean;
  latencyMs: number;
}

export interface ProviderDescriptor {
  id: ProviderId;
  name: string;
  kind: ProviderKind;
  vendor: string;
  sdkPackage: string;
  description: string;
  requiresApiKey: boolean;
  supportsBaseUrl: boolean;
  defaultBaseUrl?: string;
  envVarHints: string[];
  defaultModels: string[];
  supportsModelDiscovery: boolean;
  supportsStreaming: boolean;
  supportsSessionResume: boolean;
  supportsReasoningLevel: boolean;
  supportsPromptCaching: boolean;
  reportsUsage: 'always' | 'when-supported' | 'unavailable';
  reportsCost: 'reported' | 'estimated-only' | 'unavailable';
  workspaceAccess: 'native-agent' | 'tool-mediated' | 'none';
  docsUrl: string;
}

export interface RoleTemplate {
  id: AgentRoleId;
  label: string;
  shortTag: string;
  description: string;
  accentColor: string;
  defaultInstructions: string;
  defaultReasoning: ReasoningLevel;
  defaultTools: string[];
  defaultPermissions: AgentPermissions;
  capabilityWeights: {
    planning: number;
    coding: number;
    review: number;
    debugging: number;
    testing: number;
    research: number;
    design: number;
    coordination: number;
  };
}

export interface StartWorkflowInput {
  projectId: string;
  objective: string;
  mode: WorkflowMode;
  operationMode?: OperationMode;
  agentIds?: string[];
  acceptanceCriteria?: string[];
  maxIterations?: number;
  maxCommRounds?: number;
  timeoutMs?: number;
  useIsolatedWorktrees?: boolean;
  customTasks?: Array<{
    key: string;
    title: string;
    description: string;
    agentId: string;
    dependsOnKeys?: string[];
    targetFiles?: string[];
  }>;
}

export interface PreflightEstimate {
  operationMode: OperationMode;
  workflowMode: WorkflowMode;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  baselineInputTokens: number;
  selectedFiles: string[];
  memoryEntriesIncluded: number;
  estimatedCostUsd: number | null;
  warnings: string[];
}

export interface ProjectSnapshotState {
  project: ProjectRecord;
  agents: AgentConfig[];
  runs: WorkflowRunRecord[];
  activeRun: WorkflowRunRecord | null;
  tasks: TaskRecord[];
  handoffs: HandoffRecord[];
  events: TimelineEvent[];
  memory: MemoryEntry[];
  approvals: ApprovalRequest[];
  usage: UsageSummary;
  snapshots: SnapshotRecord[];
  locks: FileLockRecord[];
  git: GitStatusInfo;
  auditLogs: AuditLogEntry[];
}

// ==================== Helm 2.0 Types ====================

export interface IndexedSymbol {
  id: string;
  filePath: string;
  fileHash: string;
  name: string;
  kind: 'function' | 'class' | 'method' | 'interface' | 'type' | 'const' | 'module';
  signature: string;
  startLine: number;
  endLine: number;
  exported: boolean;
  imports: string[];
  tokenEst: number;
}

export interface ContextSlice {
  path: string;
  symbol?: string;
  startLine?: number;
  endLine?: number;
  kind: 'symbol_body' | 'symbol_signature' | 'diff' | 'file_excerpt' | 'memory';
  hash: string;
  tokenEst: number;
  content: string;
}

export interface CompiledContextPacket {
  id: string;
  objective: string;
  mode: CollaborationMode;
  slices: ContextSlice[];
  memoryIds: string[];
  compiledTokensEst: number;
  rawFullRepoTokensEst: number;
  dedupedSlices: number;
  indexCacheHits: number;
  invalidatedFiles: number;
  astPowered: boolean;
  createdAt: string;
}

export interface DelegationDecision {
  action: 'delegate' | 'solo' | 'skip_cached' | 'escalate' | 'deny_budget';
  shouldCallPeer: boolean;
  recommendedMode: Exclude<CollaborationMode, 'auto'>;
  category: TaskCategory;
  complexityScore: number; // 0-100
  expectedBenefitScore: number; // 0-100
  transferOverheadScore: number; // 0-100
  reworkRiskScore: number; // 0-100
  selectedProviderId: ProviderId | null;
  selectedModel: string | null;
  reason: string;
  factors: string[];
  overridable: boolean;
}

export interface VerificationCheck {
  kind: 'compile' | 'lint' | 'unit_test' | 'integration_test' | 'diff_check' | 'criterion';
  commandOrTarget: string;
  passed: boolean;
  skipped?: boolean;
  summary: string;
  outputTail?: string;
  durationMs: number;
}

export interface VerificationReport {
  projectId: string;
  runId: string | null;
  allPassed: boolean;
  checks: VerificationCheck[];
  executedAt: string;
}

export interface BudgetReservation {
  id: string;
  projectId: string;
  taskId: string;
  providerId: ProviderId;
  reservedTokens: number;
  reservedUsd: number | null;
  actualTokens: number | null;
  actualUsd: number | null;
  tokenSource: TokenTelemetrySource;
  costClass: CostClassification;
  status: 'reserved' | 'reconciled' | 'released';
  createdAt: string;
  reconciledAt: string | null;
}

export interface RoutingStatRecord {
  providerId: ProviderId;
  model: string;
  category: TaskCategory;
  attempts: number;
  successes: number;
  testPasses: number;
  testRuns: number;
  userAccepted: number;
  userRejected: number;
  reworks: number;
  avgLatencyMs: number;
  avgTokens: number | null;
  avgCostUsd: number | null;
  updatedAt: string;
}

export interface MemoryHealthInfo {
  entryId: string;
  stale: boolean;
  staleFiles: string[];
  contradictionIds: string[];
  source: string;
  fileRefs: string[];
}

export type NativeHostId = 'codex' | 'antigravity' | 'claude';

export type NativeExecutionTrigger =
  | 'automatic_cli'
  | 'agent_initiated_inbox'
  | 'user_assisted_inbox'
  | 'unsupported';

export type NativeReadinessState =
  | 'available_for_execution'
  | 'awaiting_user_action'
  | 'session_registered'
  | 'mcp_configured'
  | 'installed_unauthenticated'
  | 'offline';

export interface HostSetupStatus {
  host: NativeHostId;
  installed: boolean;
  configured: boolean;
  mcpConfigured: boolean;
  sessionRegistered: boolean;
  authVerified: boolean;
  executionReady: boolean;
  awaitingUserAction: boolean;
  readinessState: NativeReadinessState;
  executionTrigger: NativeExecutionTrigger;
  triggerNote: string;
  configPath: string;
  backupPath?: string;
  detail: string;
  automatedSupported: boolean;
}

export interface NativeAgentSession {
  sessionId: string;
  appId: string;
  displayName: string;
  capabilities: string[];
  workspacePath: string;
  executionTrigger: NativeExecutionTrigger;
  status: 'online' | 'busy' | 'offline';
  lastHeartbeatAt: string;
  registeredAt: string;
}

export type NativeQueueTaskStatus =
  | 'pending'
  | 'accepted'
  | 'in_progress'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface NativeQueueTask {
  id: string;
  projectId: string;
  fromAgent: string;
  toAgent: string;
  role: AgentRoleId | string;
  objective: string;
  contextDigest: string;
  files: string[];
  allowWrite: boolean;
  allowedFiles: string[];
  status: NativeQueueTaskStatus;
  progressNote: string;
  assignedSessionId: string | null;
  resultSummary: string;
  changedFiles: string[];
  diffSummary: string;
  verificationEvidence: string;
  supervisorReportId: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface HostVerifyResult {
  host: NativeHostId;
  ok: boolean;
  mcpServerBoots: boolean;
  toolsExposed: string[];
  message: string;
}

export interface BenchmarkStrategyMetrics {
  strategy: 'direct_single' | 'naive_multi' | 'helm_optimized';
  label: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  contextDuplicationPct: number;
  costUsd: number | null;
  latencyMs: number;
  succeeded: boolean;
  testsPassed: boolean;
  reworkCount: number;
  simulated: boolean;
}

export interface BenchmarkRunRecord {
  id: string;
  projectId: string;
  taskTitle: string;
  category: TaskCategory;
  simulated: boolean;
  metrics: BenchmarkStrategyMetrics[];
  deltaVsNaivePct: number | null;
  deltaVsDirectPct: number | null;
  createdAt: string;
}

export interface OptimizerOverview {
  lastPacket: CompiledContextPacket | null;
  lastDecision: DelegationDecision | null;
  lastVerification: VerificationReport | null;
  routingStats: RoutingStatRecord[];
  reservations: BudgetReservation[];
  memoryHealth: MemoryHealthInfo[];
  benchmarks: BenchmarkRunRecord[];
  hosts: HostSetupStatus[];
  providerTokenLimits: Record<string, number>;
}

// ==================== Head AI Architecture Types ====================

export type HeadMessageRole = 'user' | 'head' | 'specialist' | 'system';

export interface HeadSessionRecord {
  id: string;
  projectId: string;
  title: string;
  activeHeadAgentId: string | null;
  providerSessionIds: Record<string, string>;
  summary: string;
  status: 'active' | 'archived';
  createdAt: string;
  updatedAt: string;
}

export interface HeadDelegationTrace {
  taskId: string;
  agentId: string;
  agentName: string;
  providerId: ProviderId;
  model: string;
  role: AgentRoleId;
  objective: string;
  category: TaskCategory;
  advisoryProviderId: ProviderId | null;
  advisoryModel: string | null;
  advisoryAction: DelegationDecision['action'] | null;
  advisoryReason: string | null;
  overrodeAdvisory: boolean;
  status: 'completed' | 'blocked' | 'failed';
  summary: string;
  contextTokensEst: number;
  inputTokens: number | null;
  outputTokens: number | null;
  tokenSource?: TokenTelemetrySource;
  reportedCostUsd: number | null;
  estimatedCostUsd: number | null;
  simulated: boolean;
  durationMs: number;
  verificationPassed: boolean | null;
  allowWrite?: boolean;
  allowedFiles?: string[];
  changedFiles?: string[];
  outOfScopeFiles?: string[];
  worktreePath?: string | null;
  branchName?: string | null;
  diffSummary?: string;
  sessionId?: string | null;
  error?: string;
}

export interface HeadMessageRecord {
  id: string;
  sessionId: string;
  projectId: string;
  role: HeadMessageRole;
  agentId: string | null;
  providerId: ProviderId | null;
  model: string | null;
  content: string;
  delegations: HeadDelegationTrace[];
  verification: VerificationReport | null;
  advisory: DelegationDecision | null;
  contextTokensEst: number;
  inputTokens: number | null;
  outputTokens: number | null;
  reportedCostUsd: number | null;
  estimatedCostUsd: number | null;
  simulated: boolean;
  createdAt: string;
}

export interface HeadTurnInput {
  projectId: string;
  message: string;
  sessionId?: string;
  mode?: CollaborationMode;
  autoVerify?: boolean;
  maxRounds?: number;
  files?: string[];
}

export interface HeadTurnResult {
  session: HeadSessionRecord;
  userMessage: HeadMessageRecord;
  headMessage: HeadMessageRecord;
  delegations: HeadDelegationTrace[];
  verification: VerificationReport | null;
}

export interface HeadStateSnapshot {
  projectId: string;
  headAgentId: string | null;
  sessions: HeadSessionRecord[];
  activeSession: HeadSessionRecord | null;
  messages: HeadMessageRecord[];
  specialists: AgentConfig[];
}

// ==================== Supervisor AI & Cross-Agent Intelligence ====================

export type SupervisorMode = 'off' | 'on_demand' | 'exception_only' | 'milestone';

export type ContextLevel = 0 | 1 | 2 | 3 | 4;

export type ActivityEventKind =
  | 'task_assigned'
  | 'file_modified'
  | 'artifact_created'
  | 'build_completed'
  | 'test_completed'
  | 'task_completed'
  | 'task_failed'
  | 'regression_detected'
  | 'supervisor_review';

export interface ActivityEventRecord {
  id: string;
  projectId: string;
  kind: ActivityEventKind;
  agentId: string | null;
  taskId: string | null;
  path: string | null;
  fileHash: string | null;
  summary: string;
  data: Record<string, unknown> | null;
  createdAt: string;
}

export interface EvidenceRef {
  id: string;
  kind: 'task' | 'file' | 'diff' | 'test' | 'artifact' | 'keyframe' | 'approval' | 'memory' | 'activity';
  label: string;
  pathOrId: string;
  hash?: string;
  excerpt?: string;
  observed: boolean;
}

export interface EvidenceCacheEntry {
  id: string;
  projectId: string;
  taskId: string;
  requirementId: string;
  cacheKey: string;
  fileHashes: Record<string, string>;
  artifactHashes: Record<string, string>;
  verificationMethod: string;
  result: 'passed' | 'failed' | 'inconclusive';
  summary: string;
  limitations: string;
  invalidated: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ArtifactKeyframe {
  path: string;
  timestampSec: number;
  sceneScore: number | null;
  sha256: string;
}

export interface ArtifactRecord {
  id: string;
  projectId: string;
  relativePath: string;
  kind: 'screenshot' | 'video' | 'generated_asset';
  sha256: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  duplicateOf: string | null;
  keyframes: ArtifactKeyframe[];
  mediaWarning: string | null;
  updatedAt: string;
}

export interface ArtifactScanResult {
  projectId: string;
  ffmpegAvailable: boolean;
  artifacts: ArtifactRecord[];
  duplicatesEliminated: number;
  keyframesExtracted: number;
  limitations: string[];
}

export interface SupervisorReport {
  id: string;
  projectId: string;
  trigger: 'on_demand' | 'exception' | 'milestone' | 'head_request';
  mode: SupervisorMode;
  contextLevel: ContextLevel;
  completedTasks: string[];
  relevantChanges: string[];
  verificationSummary: string;
  confirmedProblems: string[];
  potentialProblems: string[];
  evidenceRefs: EvidenceRef[];
  recommendedActions: string[];
  headDecisionsNeeded: string[];
  observedVsInferredNote: string;
  status: 'clean' | 'attention_needed' | 'skipped_unchanged' | 'skipped_policy' | 'failed';
  supervisorAgentId: string | null;
  providerId: ProviderId | null;
  model: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  tokenSource: TokenTelemetrySource;
  reportedCostUsd: number | null;
  estimatedCostUsd: number | null;
  simulated: boolean;
  sentToHead: boolean;
  createdAt: string;
}

export interface SupervisorMessageRecord {
  id: string;
  projectId: string;
  role: 'user' | 'supervisor' | 'system';
  agentId: string | null;
  providerId: ProviderId | null;
  model: string | null;
  content: string;
  contextLevel: ContextLevel;
  evidenceRefs: EvidenceRef[];
  reportId: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  tokenSource: TokenTelemetrySource;
  reportedCostUsd: number | null;
  estimatedCostUsd: number | null;
  simulated: boolean;
  createdAt: string;
}

export interface SupervisorComparisonStrategy {
  strategy: 'head_solo_review' | 'supervisor_assisted' | 'deterministic_only';
  label: string;
  headTokens: number;
  supervisorTokens: number;
  specialistTokens: number;
  totalTokens: number;
  reviewAccuracyPct: number;
  missedRegressions: number;
  executionMs: number;
  aiCalls: number;
  simulated: boolean;
  notes: string;
}

export interface SupervisorComparisonRecord {
  id: string;
  projectId: string;
  taskTitle: string;
  simulated: boolean;
  results: SupervisorComparisonStrategy[];
  createdAt: string;
}

export interface SupervisorStateSnapshot {
  projectId: string;
  headAgentId: string | null;
  supervisorAgentId: string | null;
  supervisorMode: SupervisorMode;
  maxSupervisorRounds: number;
  specialists: AgentConfig[];
  messages: SupervisorMessageRecord[];
  reports: SupervisorReport[];
  evidenceCache: EvidenceCacheEntry[];
  recentActivity: ActivityEventRecord[];
  artifacts: ArtifactRecord[];
  ffmpegAvailable: boolean;
  comparisons: SupervisorComparisonRecord[];
  pendingExceptionCount: number;
  nativeHistoryNote: string;
}
