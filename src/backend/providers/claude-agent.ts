import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ProviderConnectionResult } from '../../shared/types';
import { PROVIDER_BY_ID } from '../../shared/providers';
import { SecurityGuard } from '../security';
import type { ProviderAdapter, ProviderCredentials, ProviderRunRequest, ProviderRunResult } from './types';

function detectClaudeCli(): { pathFound: boolean; version: string | null; loggedIn: boolean; authMethod: string | null; hasAuthDir: boolean } {
  let version: string | null = null;
  let pathFound = false;
  let loggedIn = false;
  let authMethod: string | null = null;
  try {
    const out = execFileSync('claude', ['--version'], {
      encoding: 'utf8',
      timeout: 4000,
      windowsHide: true,
    });
    pathFound = true;
    version = out.trim();
    try {
      const authOut = execFileSync('claude', ['auth', 'status'], {
        encoding: 'utf8',
        timeout: 4000,
        windowsHide: true,
      });
      const parsed = JSON.parse(authOut) as { loggedIn?: boolean; authMethod?: string };
      loggedIn = Boolean(parsed.loggedIn);
      authMethod = typeof parsed.authMethod === 'string' ? parsed.authMethod : null;
    } catch {
      loggedIn = false;
    }
  } catch {
    pathFound = false;
  }
  const hasAuthDir = fs.existsSync(path.join(os.homedir(), '.claude'));
  return { pathFound, version, loggedIn, authMethod, hasAuthDir };
}

/**
 * Official `@anthropic-ai/claude-agent-sdk` coding-agent adapter.
 * Bridges tool permission checks (`canUseTool`) directly into Helm's
 * security guardrails and human approval gate.
 */
export class ClaudeAgentSdkAdapter implements ProviderAdapter {
  readonly id = 'claude-agent' as const;
  private readonly security = new SecurityGuard();

  async testConnection(credentials: ProviderCredentials): Promise<ProviderConnectionResult> {
    const started = Date.now();
    const hasKey = Boolean(credentials.apiKey || process.env.ANTHROPIC_API_KEY);
    const cli = detectClaudeCli();

    try {
      await import('@anthropic-ai/claude-agent-sdk');
    } catch (err) {
      return {
        providerId: 'claude-agent',
        connected: false,
        status: 'unavailable',
        authMethod: '@anthropic-ai/claude-agent-sdk',
        message: `Failed to load @anthropic-ai/claude-agent-sdk: ${err instanceof Error ? err.message : String(err)}`,
        discoveredModels: [],
        supportsUsage: true,
        supportsCost: true,
        supportsResume: true,
        supportsCaching: true,
        latencyMs: Date.now() - started,
      };
    }

    if (hasKey || cli.loggedIn) {
      return {
        providerId: 'claude-agent',
        connected: true,
        status: 'connected',
        authMethod: hasKey
          ? 'ANTHROPIC_API_KEY'
          : `Claude Code CLI login (${cli.authMethod ?? 'subscription'} · ${cli.version ?? 'detected'})`,
        message: hasKey
          ? `Claude Agent SDK ready with API key.${cli.version ? ` Local CLI: ${cli.version}.` : ''}`
          : `Claude Agent SDK authenticated via local Claude Code CLI (${cli.version}).`,
        discoveredModels: PROVIDER_BY_ID['claude-agent'].defaultModels,
        supportsUsage: true,
        supportsCost: true,
        supportsResume: true,
        supportsCaching: true,
        latencyMs: Date.now() - started,
      };
    }

    return {
      providerId: 'claude-agent',
      connected: false,
      status: 'unconfigured',
      authMethod: cli.pathFound ? `Claude Code CLI installed (${cli.version}), not logged in` : 'Not configured',
      message: cli.pathFound
        ? `Claude Code CLI (${cli.version}) is installed, but \`claude auth status\` reports loggedIn=false. Run \`claude auth login\` or configure ANTHROPIC_API_KEY in Providers.`
        : 'Configure ANTHROPIC_API_KEY in Providers or install and sign in using the official Claude Code CLI (`claude`).',
      discoveredModels: PROVIDER_BY_ID['claude-agent'].defaultModels,
      supportsUsage: true,
      supportsCost: true,
      supportsResume: true,
      supportsCaching: true,
      latencyMs: Date.now() - started,
    };
  }

  async run(request: ProviderRunRequest): Promise<ProviderRunResult> {
    const { query } = await import('@anthropic-ai/claude-agent-sdk');
    const abortController = new AbortController();
    const onAbort = () => abortController.abort();
    request.signal.addEventListener('abort', onAbort, { once: true });

    const env: Record<string, string | undefined> = { ...process.env };
    if (request.credentials.apiKey) {
      env.ANTHROPIC_API_KEY = request.credentials.apiKey;
    }

    let fullText = '';
    let sessionId: string | null = request.sessionId ?? null;
    let inputTokens: number | null = null;
    let outputTokens: number | null = null;
    let cachedInputTokens: number | null = null;
    let cacheWriteTokens: number | null = null;
    let reportedCostUsd: number | null = null;

    try {
      const stream = query({
        prompt: request.userPrompt,
        options: {
          cwd: request.workspacePath,
          model: request.agent.model || undefined,
          systemPrompt: request.systemPrompt,
          resume: request.sessionId || undefined,
          maxTurns: 12,
          permissionMode: request.agent.permissions.writeWorkspace ? 'acceptEdits' : 'default',
          abortController,
          env,
          canUseTool: async (toolName, input) => {
            request.onToolCall(toolName, JSON.stringify(input).slice(0, 160));
            const cmd = typeof input.command === 'string' ? input.command : '';
            const targetPath = typeof input.file_path === 'string' ? input.file_path : typeof input.path === 'string' ? input.path : '';

            if (targetPath) {
              try {
                this.security.resolveWithinWorkspace(request.workspacePath, targetPath);
              } catch (err) {
                return { behavior: 'deny', message: err instanceof Error ? err.message : 'Outside workspace boundary.' };
              }
              if (this.security.isSensitivePath(targetPath) && request.onApprovalNeeded) {
                const ok = await request.onApprovalNeeded({
                  category: 'sensitive_file',
                  title: `${request.agent.name} requested sensitive file`,
                  detail: `Tool "${toolName}" attempted to access ${targetPath}.`,
                  commandOrPath: targetPath,
                  riskLevel: 'high',
                });
                if (!ok) return { behavior: 'deny', message: 'User denied access to sensitive file.' };
              }
            }

            if (toolName === 'Bash' && cmd) {
              const risk = this.security.assessCommand(cmd);
              if (risk.requiresApproval && request.onApprovalNeeded) {
                const ok = await request.onApprovalNeeded({
                  category: risk.category ?? 'destructive_command',
                  title: `${request.agent.name}: ${risk.reasons[0] ?? 'Elevated command'}`,
                  detail: `Command: ${cmd}`,
                  commandOrPath: cmd,
                  riskLevel: risk.riskLevel,
                });
                if (!ok) return { behavior: 'deny', message: 'User denied elevated shell command.' };
              } else if (!request.agent.permissions.runCommands && !request.agent.permissions.runTests) {
                return { behavior: 'deny', message: 'Agent permissions prohibit running shell commands.' };
              }
            }

            if ((toolName === 'Write' || toolName === 'Edit') && !request.agent.permissions.writeWorkspace) {
              return { behavior: 'deny', message: 'Agent permissions are read-only for this workspace.' };
            }

            return { behavior: 'allow' };
          },
        },
      });

      for await (const message of stream) {
        if ('session_id' in message && typeof message.session_id === 'string') {
          sessionId = message.session_id;
        }
        if (message.type === 'assistant') {
          const content = (message as { message?: { content?: Array<{ type: string; text?: string }> } }).message?.content ?? [];
          for (const block of content) {
            if (block.type === 'text' && block.text) {
              fullText += block.text;
              request.onDelta(block.text);
            }
          }
        } else if (message.type === 'result') {
          const res = message as {
            subtype?: string;
            total_cost_usd?: number;
            result?: string;
            usage?: {
              input_tokens?: number;
              output_tokens?: number;
              cache_read_input_tokens?: number;
              cache_creation_input_tokens?: number;
            };
          };
          if (res.subtype === 'success' && typeof res.result === 'string' && !fullText) {
            fullText = res.result;
            request.onDelta(res.result);
          }
          if (typeof res.total_cost_usd === 'number') reportedCostUsd = res.total_cost_usd;
          if (res.usage) {
            if (typeof res.usage.input_tokens === 'number') inputTokens = res.usage.input_tokens;
            if (typeof res.usage.output_tokens === 'number') outputTokens = res.usage.output_tokens;
            if (typeof res.usage.cache_read_input_tokens === 'number') cachedInputTokens = res.usage.cache_read_input_tokens;
            if (typeof res.usage.cache_creation_input_tokens === 'number') cacheWriteTokens = res.usage.cache_creation_input_tokens;
          }
        }
      }
    } finally {
      request.signal.removeEventListener('abort', onAbort);
    }

    return {
      text: fullText,
      sessionId,
      inputTokens,
      outputTokens,
      cachedInputTokens,
      cacheWriteTokens,
      reasoningTokens: null,
      reportedCostUsd,
      usageAvailable: inputTokens !== null && outputTokens !== null,
      simulated: false,
    };
  }
}
