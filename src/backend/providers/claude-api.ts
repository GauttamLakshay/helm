import type { ProviderConnectionResult } from '../../shared/types';
import { PROVIDER_BY_ID } from '../../shared/providers';
import type { ProviderAdapter, ProviderCredentials, ProviderRunRequest, ProviderRunResult } from './types';

/**
 * Official `@anthropic-ai/sdk` Model API adapter.
 * Uses `messages.stream()` with explicit ephemeral prompt caching (`cache_control`)
 * on the stable system prefix and exact cache token telemetry from `finalMessage()`.
 */
export class ClaudeApiAdapter implements ProviderAdapter {
  readonly id = 'claude-api' as const;

  async discoverModels(credentials: ProviderCredentials): Promise<string[]> {
    const apiKey = credentials.apiKey || process.env.ANTHROPIC_API_KEY;
    if (!apiKey) return [];
    const { default: Anthropic } = await import('@anthropic-ai/sdk');
    const client = new Anthropic({
      apiKey,
      baseURL: credentials.baseUrl || undefined,
    });
    const list = await client.models.list({ limit: 30 });
    return list.data.map((m) => m.id).filter(Boolean);
  }

  async testConnection(credentials: ProviderCredentials): Promise<ProviderConnectionResult> {
    const started = Date.now();
    const apiKey = credentials.apiKey || process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      return {
        providerId: 'claude-api',
        connected: false,
        status: 'unconfigured',
        authMethod: 'ANTHROPIC_API_KEY',
        message: 'No Anthropic API key configured. Add one in Helm Providers settings (stored encrypted via OS safeStorage).',
        discoveredModels: PROVIDER_BY_ID['claude-api'].defaultModels,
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
        providerId: 'claude-api',
        connected: true,
        status: 'connected',
        authMethod: 'ANTHROPIC_API_KEY',
        message: `Connected to Anthropic API. Discovered ${models.length} model(s).`,
        discoveredModels: models.length > 0 ? models : PROVIDER_BY_ID['claude-api'].defaultModels,
        supportsUsage: true,
        supportsCost: false,
        supportsResume: false,
        supportsCaching: true,
        latencyMs: Date.now() - started,
      };
    } catch (err) {
      return {
        providerId: 'claude-api',
        connected: false,
        status: 'error',
        authMethod: 'ANTHROPIC_API_KEY',
        message: `Anthropic API check failed: ${err instanceof Error ? err.message : String(err)}`,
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
    const apiKey = request.credentials.apiKey || process.env.ANTHROPIC_API_KEY;
    if (!apiKey) throw new Error('Anthropic API key is not configured.');

    const { default: Anthropic } = await import('@anthropic-ai/sdk');
    const client = new Anthropic({
      apiKey,
      baseURL: request.credentials.baseUrl || undefined,
    });

    const systemBlocks = [
      {
        type: 'text' as const,
        text: request.systemPrompt,
        ...(request.enablePromptCaching ? { cache_control: { type: 'ephemeral' as const } } : {}),
      },
    ];

    const stream = client.messages.stream(
      {
        model: request.agent.model,
        max_tokens: request.maxOutputTokens,
        system: systemBlocks,
        messages: [{ role: 'user', content: request.userPrompt }],
      },
      { signal: request.signal }
    );

    let fullText = '';
    stream.on('text', (delta) => {
      fullText += delta;
      request.onDelta(delta);
    });

    const finalMsg = await stream.finalMessage();
    const u = finalMsg.usage;

    return {
      text: fullText,
      sessionId: null,
      inputTokens: u.input_tokens,
      outputTokens: u.output_tokens,
      cachedInputTokens: u.cache_read_input_tokens ?? 0,
      cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
      reasoningTokens: null,
      reportedCostUsd: null,
      usageAvailable: true,
      simulated: false,
    };
  }
}
