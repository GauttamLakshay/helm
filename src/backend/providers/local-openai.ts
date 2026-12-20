import type { ProviderConnectionResult } from '../../shared/types';
import { PROVIDER_BY_ID } from '../../shared/providers';
import type { ProviderAdapter, ProviderCredentials, ProviderRunRequest, ProviderRunResult } from './types';

function normalizeBaseUrl(baseUrl?: string | null): string {
  const raw = (baseUrl?.trim() || PROVIDER_BY_ID['local-openai'].defaultBaseUrl || 'http://127.0.0.1:11434/v1').replace(/\/+$/, '');
  return raw;
}

/**
 * OpenAI-compatible local inference endpoint adapter (Ollama, LM Studio, vLLM, llama.cpp).
 * Uses documented `/models` and `/chat/completions` streaming SSE with `stream_options.include_usage`.
 * Never fabricates token counts or cost — local hardware cost is reported as unavailable.
 */
export class LocalOpenAIAdapter implements ProviderAdapter {
  readonly id = 'local-openai' as const;

  async discoverModels(credentials: ProviderCredentials): Promise<string[]> {
    const baseUrl = normalizeBaseUrl(credentials.baseUrl);
    const headers: Record<string, string> = {};
    if (credentials.apiKey) headers.Authorization = `Bearer ${credentials.apiKey}`;

    const res = await fetch(`${baseUrl}/models`, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${baseUrl}/models`);
    }
    const json = (await res.json()) as { data?: Array<{ id?: string }> };
    return (json.data ?? []).map((m) => String(m.id ?? '')).filter(Boolean);
  }

  async testConnection(credentials: ProviderCredentials): Promise<ProviderConnectionResult> {
    const started = Date.now();
    const baseUrl = normalizeBaseUrl(credentials.baseUrl);
    try {
      const models = await this.discoverModels(credentials);
      return {
        providerId: 'local-openai',
        connected: true,
        status: 'connected',
        authMethod: `OpenAI-compatible endpoint (${baseUrl})`,
        message:
          models.length > 0
            ? `Connected. Discovered ${models.length} local model(s).`
            : 'Endpoint responded, but reported zero loaded models.',
        discoveredModels: models,
        supportsUsage: true,
        supportsCost: false,
        supportsResume: false,
        supportsCaching: false,
        latencyMs: Date.now() - started,
      };
    } catch (err) {
      return {
        providerId: 'local-openai',
        connected: false,
        status: 'unavailable',
        authMethod: `OpenAI-compatible endpoint (${baseUrl})`,
        message: `Could not reach local model server at ${baseUrl}. Start Ollama / LM Studio / vLLM or update the Base URL. (${err instanceof Error ? err.message : String(err)})`,
        discoveredModels: [],
        supportsUsage: true,
        supportsCost: false,
        supportsResume: false,
        supportsCaching: false,
        latencyMs: Date.now() - started,
      };
    }
  }

  async run(request: ProviderRunRequest): Promise<ProviderRunResult> {
    const baseUrl = normalizeBaseUrl(request.credentials.baseUrl);
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (request.credentials.apiKey) headers.Authorization = `Bearer ${request.credentials.apiKey}`;

    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      signal: request.signal,
      body: JSON.stringify({
        model: request.agent.model,
        messages: [
          { role: 'system', content: request.systemPrompt },
          { role: 'user', content: request.userPrompt },
        ],
        max_tokens: request.maxOutputTokens,
        stream: true,
        stream_options: { include_usage: true },
      }),
    });

    if (!res.ok || !res.body) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Local endpoint HTTP ${res.status}: ${errText.slice(0, 300)}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let fullText = '';
    let inputTokens: number | null = null;
    let outputTokens: number | null = null;
    let cachedInputTokens: number | null = null;
    let reasoningTokens: number | null = null;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const data = trimmed.slice(5).trim();
        if (data === '[DONE]') continue;
        try {
          const parsed = JSON.parse(data) as {
            choices?: Array<{ delta?: { content?: string } }>;
            usage?: {
              prompt_tokens?: number;
              completion_tokens?: number;
              prompt_tokens_details?: { cached_tokens?: number };
              completion_tokens_details?: { reasoning_tokens?: number };
            };
          };
          const delta = parsed.choices?.[0]?.delta?.content;
          if (delta) {
            fullText += delta;
            request.onDelta(delta);
          }
          if (parsed.usage) {
            if (typeof parsed.usage.prompt_tokens === 'number') inputTokens = parsed.usage.prompt_tokens;
            if (typeof parsed.usage.completion_tokens === 'number') outputTokens = parsed.usage.completion_tokens;
            if (typeof parsed.usage.prompt_tokens_details?.cached_tokens === 'number') {
              cachedInputTokens = parsed.usage.prompt_tokens_details.cached_tokens;
            }
            if (typeof parsed.usage.completion_tokens_details?.reasoning_tokens === 'number') {
              reasoningTokens = parsed.usage.completion_tokens_details.reasoning_tokens;
            }
          }
        } catch {
          // Skip malformed SSE heartbeat fragments.
        }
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
