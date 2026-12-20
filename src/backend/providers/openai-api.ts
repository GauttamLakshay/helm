import type { ProviderConnectionResult } from '../../shared/types';
import { PROVIDER_BY_ID } from '../../shared/providers';
import type { ProviderAdapter, ProviderCredentials, ProviderRunRequest, ProviderRunResult } from './types';

/**
 * Official `openai` SDK Model API adapter using the Responses API (`responses.create`)
 * with streaming SSE events, configurable reasoning effort, cached input telemetry,
 * and live model discovery via `models.list()`.
 */
export class OpenAiApiAdapter implements ProviderAdapter {
  readonly id = 'openai-api' as const;

  async discoverModels(credentials: ProviderCredentials): Promise<string[]> {
    const apiKey = credentials.apiKey || process.env.OPENAI_API_KEY;
    if (!apiKey) return [];
    const { default: OpenAI } = await import('openai');
    const client = new OpenAI({
      apiKey,
      baseURL: credentials.baseUrl || undefined,
    });
    const list = await client.models.list();
    return list.data
      .map((m) => m.id)
      .filter((id) => /^(gpt-|o1|o3|o4|codex)/i.test(id))
      .sort()
      .slice(0, 40);
  }

  async testConnection(credentials: ProviderCredentials): Promise<ProviderConnectionResult> {
    const started = Date.now();
    const apiKey = credentials.apiKey || process.env.OPENAI_API_KEY;
    if (!apiKey) {
      return {
        providerId: 'openai-api',
        connected: false,
        status: 'unconfigured',
        authMethod: 'OPENAI_API_KEY',
        message: 'No OpenAI API key configured. Save your key in Helm Providers settings (encrypted via OS safeStorage).',
        discoveredModels: PROVIDER_BY_ID['openai-api'].defaultModels,
        supportsUsage: true,
        supportsCost: false,
        supportsResume: false,
        supportsCaching: true,
        latencyMs: Date.now() - started,
      };
    }

    try {
      const models = await this.discoverModels(credentials);
      return {
        providerId: 'openai-api',
        connected: true,
        status: 'connected',
        authMethod: 'OPENAI_API_KEY',
        message: `Connected to OpenAI API. Discovered ${models.length} text/reasoning model(s).`,
        discoveredModels: models.length > 0 ? models : PROVIDER_BY_ID['openai-api'].defaultModels,
        supportsUsage: true,
        supportsCost: false,
        supportsResume: false,
        supportsCaching: true,
        latencyMs: Date.now() - started,
      };
    } catch (err) {
      return {
        providerId: 'openai-api',
        connected: false,
        status: 'error',
        authMethod: 'OPENAI_API_KEY',
        message: `OpenAI API check failed: ${err instanceof Error ? err.message : String(err)}`,
        discoveredModels: [],
        supportsUsage: true,
        supportsCost: false,
        supportsResume: false,
        supportsCaching: true,
        latencyMs: Date.now() - started,
      };
    }
  }

  async run(request: ProviderRunRequest): Promise<ProviderRunResult> {
    const apiKey = request.credentials.apiKey || process.env.OPENAI_API_KEY;
    if (!apiKey) throw new Error('OpenAI API key is not configured.');

    const { default: OpenAI } = await import('openai');
    const client = new OpenAI({
      apiKey,
      baseURL: request.credentials.baseUrl || undefined,
    });

    const isReasoningModel = /^(o1|o3|o4|gpt-5)/i.test(request.agent.model);
    const stream = await client.responses.create(
      {
        model: request.agent.model,
        instructions: request.systemPrompt,
        input: request.userPrompt,
        max_output_tokens: request.maxOutputTokens,
        stream: true,
        ...(isReasoningModel && request.agent.reasoningLevel !== 'none'
          ? { reasoning: { effort: request.agent.reasoningLevel as 'low' | 'medium' | 'high' } }
          : {}),
      },
      { signal: request.signal }
    );

    let fullText = '';
    let inputTokens: number | null = null;
    let outputTokens: number | null = null;
    let cachedInputTokens: number | null = null;
    let reasoningTokens: number | null = null;

    for await (const event of stream) {
      const ev = event as {
        type?: string;
        delta?: string;
        response?: {
          usage?: {
            input_tokens?: number;
            output_tokens?: number;
            input_tokens_details?: { cached_tokens?: number };
            output_tokens_details?: { reasoning_tokens?: number };
          };
        };
      };
      if (ev.type === 'response.output_text.delta' && typeof ev.delta === 'string') {
        fullText += ev.delta;
        request.onDelta(ev.delta);
      } else if (ev.type === 'response.completed' && ev.response?.usage) {
        const u = ev.response.usage;
        inputTokens = typeof u.input_tokens === 'number' ? u.input_tokens : null;
        outputTokens = typeof u.output_tokens === 'number' ? u.output_tokens : null;
        cachedInputTokens = typeof u.input_tokens_details?.cached_tokens === 'number' ? u.input_tokens_details.cached_tokens : null;
        reasoningTokens = typeof u.output_tokens_details?.reasoning_tokens === 'number' ? u.output_tokens_details.reasoning_tokens : null;
      }
    }

    return {
      text: fullText,
      sessionId: null,
      inputTokens,
      outputTokens,
      cachedInputTokens,
      cacheWriteTokens: null,
      reasoningTokens,
      reportedCostUsd: null,
      usageAvailable: inputTokens !== null && outputTokens !== null,
      simulated: false,
    };
  }
}
