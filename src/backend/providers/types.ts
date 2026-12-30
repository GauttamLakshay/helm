import type {
  AgentConfig,
  ApprovalCategory,
  ProviderConnectionResult,
  ProviderId,
} from '../../shared/types';

export interface ProviderCredentials {
  apiKey?: string | null;
  baseUrl?: string | null;
}

export interface ProviderApprovalRequest {
  category: ApprovalCategory;
  title: string;
  detail: string;
  commandOrPath: string;
  riskLevel: 'low' | 'medium' | 'high' | 'critical';
}

export interface ProviderRunRequest {
  relayRoute?: import('../../shared/types').RelayRoute;
  runId: string;
  taskId: string;
  agent: AgentConfig;
  workspacePath: string;
  systemPrompt: string;
  userPrompt: string;
  enablePromptCaching: boolean;
  maxOutputTokens: number;
  sessionId?: string | null;
  relevantFiles: string[];
  signal: AbortSignal;
  credentials: ProviderCredentials;
  onDelta: (text: string) => void;
  onToolCall: (name: string, detail: string) => void;
  onApprovalNeeded?: (req: ProviderApprovalRequest) => Promise<boolean>;
}

export interface ProviderRunResult {
  text: string;
  sessionId: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens: number | null;
  cacheWriteTokens: number | null;
  reasoningTokens: number | null;
  reportedCostUsd: number | null;
  usageAvailable: boolean;
  simulated: boolean;
  changedFiles?: string[];
  rawMetadata?: Record<string, unknown>;
}

export interface ProviderAdapter {
  readonly id: ProviderId;
  testConnection(credentials: ProviderCredentials): Promise<ProviderConnectionResult>;
  discoverModels?(credentials: ProviderCredentials): Promise<string[]>;
  run(request: ProviderRunRequest): Promise<ProviderRunResult>;
  cancel?(taskId: string): Promise<void>;
}
