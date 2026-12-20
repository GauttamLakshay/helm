import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ProviderConnectionResult } from '../../shared/types';
import { PROVIDER_BY_ID } from '../../shared/providers';
import type { ProviderAdapter, ProviderCredentials, ProviderRunRequest, ProviderRunResult } from './types';

function detectLocalCodexLogin(): { hasCli: boolean; hasAuthFile: boolean; authMode: string | null } {
  let hasCli = false;
  try {
    execFileSync(process.platform === 'win32' ? 'where.exe' : 'which', ['codex'], {
      stdio: 'ignore',
      windowsHide: true,
    });
    hasCli = true;
  } catch {
    hasCli = false;
  }
  const authPath = path.join(os.homedir(), '.codex', 'auth.json');
  const hasAuthFile = fs.existsSync(authPath);
  let authMode: string | null = null;
  if (hasAuthFile) {
    try {
      // Read ONLY non-secret metadata field `auth_mode` (never token/key values).
      const parsed = JSON.parse(fs.readFileSync(authPath, 'utf8')) as { auth_mode?: unknown };
      if (typeof parsed.auth_mode === 'string') authMode = parsed.auth_mode;
    } catch {
      authMode = null;
    }
  }
  return { hasCli, hasAuthFile, authMode };
}

/**
 * Official `@openai/codex-sdk` coding-agent adapter.
 * Supports starting/resuming threads, sandbox policies, streaming items/events,
 * AbortSignal cancellation, and real turn.completed usage reporting.
 */
export class CodexSdkAdapter implements ProviderAdapter {
  readonly id = 'codex' as const;

  async testConnection(credentials: ProviderCredentials): Promise<ProviderConnectionResult> {
    const started = Date.now();
    const envKey = process.env.CODEX_API_KEY || process.env.OPENAI_API_KEY;
    const hasKey = Boolean(credentials.apiKey || envKey);
    const local = detectLocalCodexLogin();

    try {
      await import('@openai/codex-sdk');
    } catch (err) {
      return {
        providerId: 'codex',
        connected: false,
        status: 'unavailable',
        authMethod: '@openai/codex-sdk',
        message: `Failed to load @openai/codex-sdk: ${err instanceof Error ? err.message : String(err)}`,
        discoveredModels: [],
        supportsUsage: true,
        supportsCost: false,
        supportsResume: true,
        supportsCaching: false,
        latencyMs: Date.now() - started,
      };
    }

    if (hasKey || local.hasAuthFile) {
      const authLabel = hasKey
        ? 'API key (CODEX_API_KEY / OPENAI_API_KEY)'
        : local.authMode === 'chatgpt'
          ? 'Codex ChatGPT subscription (~/.codex/auth.json)'
          : 'Local Codex login (~/.codex/auth.json)';
      return {
        providerId: 'codex',
        connected: true,
        status: 'connected',
        authMethod: authLabel,
        message: `Official @openai/codex-sdk loaded (${authLabel}).${local.hasCli ? ' Codex CLI also on PATH.' : ' Uses bundled SDK codex binary.'}`,
        discoveredModels: PROVIDER_BY_ID.codex.defaultModels,
        supportsUsage: true,
        supportsCost: false,
        supportsResume: true,
        supportsCaching: false,
        latencyMs: Date.now() - started,
      };
    }

    return {
      providerId: 'codex',
      connected: false,
      status: 'unconfigured',
      authMethod: 'Not configured',
      message:
        'Provide an OpenAI/Codex API key in Helm settings or sign in via the official Codex CLI (`codex login`).',
      discoveredModels: PROVIDER_BY_ID.codex.defaultModels,
      supportsUsage: true,
      supportsCost: false,
      supportsResume: true,
      supportsCaching: false,
      latencyMs: Date.now() - started,
    };
  }

  async run(request: ProviderRunRequest): Promise<ProviderRunResult> {
    const { Codex } = await import('@openai/codex-sdk');
    const apiKey = request.credentials.apiKey || process.env.CODEX_API_KEY || process.env.OPENAI_API_KEY || undefined;
    const codex = new Codex({
      apiKey,
      baseUrl: request.credentials.baseUrl || undefined,
    });

    const sandboxMode = request.agent.permissions.writeWorkspace ? 'workspace-write' : 'read-only';
    const reasoningMap: Record<string, 'low' | 'medium' | 'high' | undefined> = {
      none: undefined,
      low: 'low',
      medium: 'medium',
      high: 'high',
    };

    const threadOptions = {
      model: request.agent.model || undefined,
      workingDirectory: request.workspacePath,
      sandboxMode: sandboxMode as 'read-only' | 'workspace-write',
      skipGitRepoCheck: true,
      networkAccessEnabled: request.agent.permissions.networkAccess,
      modelReasoningEffort: reasoningMap[request.agent.reasoningLevel],
      approvalPolicy: 'never' as const,
    };

    const thread = request.sessionId
      ? codex.resumeThread(request.sessionId, threadOptions)
      : codex.startThread(threadOptions);

    const prompt = `${request.systemPrompt}\n\n${request.userPrompt}`;
    const { events } = await thread.runStreamed(prompt, { signal: request.signal });

    let finalText = '';
    let inputTokens: number | null = null;
    let outputTokens: number | null = null;
    let cachedInputTokens: number | null = null;
    let cacheWriteTokens: number | null = null;
    let reasoningTokens: number | null = null;
    const changedFiles = new Set<string>();

    for await (const event of events) {
      if (event.type === 'item.completed') {
        const item = event.item;
        if (item.type === 'agent_message' && item.text) {
          finalText += (finalText ? '\n' : '') + item.text;
          request.onDelta(item.text + '\n');
        } else if (item.type === 'command_execution') {
          request.onToolCall('codex_shell', `${item.command} (${item.status})`);
        } else if (item.type === 'file_change') {
          for (const ch of item.changes) changedFiles.add(ch.path);
          request.onToolCall('codex_patch', item.changes.map((c) => `${c.kind}:${c.path}`).join(', '));
        } else if (item.type === 'mcp_tool_call') {
          request.onToolCall(`mcp:${item.tool}`, item.status);
        } else if (item.type === 'error') {
          request.onToolCall('codex_warning', item.message);
        }
      } else if (event.type === 'turn.completed') {
        inputTokens = event.usage.input_tokens;
        outputTokens = event.usage.output_tokens;
        cachedInputTokens = event.usage.cached_input_tokens ?? null;
        cacheWriteTokens = event.usage.cache_write_input_tokens ?? null;
        reasoningTokens = event.usage.reasoning_output_tokens ?? null;
      } else if (event.type === 'turn.failed') {
        throw new Error(`Codex turn failed: ${event.error.message}`);
      } else if (event.type === 'error') {
        throw new Error(`Codex error: ${event.message}`);
      }
    }

    return {
      text: finalText,
      sessionId: thread.id,
      inputTokens,
      outputTokens,
      cachedInputTokens,
      cacheWriteTokens,
      reasoningTokens,
      reportedCostUsd: null,
      usageAvailable: inputTokens !== null && outputTokens !== null,
      simulated: false,
      changedFiles: Array.from(changedFiles),
    };
  }
}
