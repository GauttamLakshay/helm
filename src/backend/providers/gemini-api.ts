import type { ProviderConnectionResult } from '../../shared/types';
import { PROVIDER_BY_ID } from '../../shared/providers';
import type { ProviderAdapter, ProviderCredentials, ProviderRunRequest, ProviderRunResult } from './types';

/**
 * Official `@google/genai` SDK adapter for the Gemini API.
 * Uses `models.generateContentStream()` with `abortSignal`, `usageMetadata`
 * (`promptTokenCount`, `candidatesTokenCount`, `cachedContentTokenCount`, `thoughtsTokenCount`),
 * and live model discovery via `models.list()`.
 */
export class GeminiApiAdapter implements ProviderAdapter {
  readonly id = 'gemini-api' as const;

  async discoverModels(credentials: ProviderCredentials): Promise<string[]> {
    const apiKey = credentials.apiKey || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
    if (!apiKey) return [];
    const { GoogleGenAI } = await import('@google/genai');
    const ai = new GoogleGenAI({ apiKey });
    const pager = await ai.models.list();
    const out: string[] = [];
    for await (const model of pager) {
      const name = String(model.name ?? '').replace(/^models\//, '');
      if (name && /gemini/i.test(name)) {
        out.push(name);
      }
      if (out.length >= 40) break;
    }
    return out;
  }

  async testConnection(credentials: ProviderCredentials): Promise<ProviderConnectionResult> {
    const started = Date.now();
    const apiKey = credentials.apiKey || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
    if (!apiKey) {
      return {
        providerId: 'gemini-api',
        connected: false,
        status: 'unconfigured',
        authMethod: 'GEMINI_API_KEY',
        message: 'No Gemini API key configured. Save GEMINI_API_KEY in Helm Providers settings (encrypted via OS safeStorage).',
        discoveredModels: PROVIDER_BY_ID['gemini-api'].defaultModels,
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
        providerId: 'gemini-api',
        connected: true,
        status: 'connected',
        authMethod: 'GEMINI_API_KEY',
        message: `Connected to Gemini API. Discovered ${models.length} Gemini model(s).`,
        discoveredModels: models.length > 0 ? models : PROVIDER_BY_ID['gemini-api'].defaultModels,
        supportsUsage: true,
        supportsCost: false,
        supportsResume: false,
        supportsCaching: true,
        latencyMs: Date.now() - started,
      };
    } catch (err) {
      return {
        providerId: 'gemini-api',
        connected: false,
        status: 'error',
        authMethod: 'GEMINI_API_KEY',
        message: `Gemini API check failed: ${err instanceof Error ? err.message : String(err)}`,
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
    const apiKey = request.credentials.apiKey || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
    if (!apiKey) throw new Error('Gemini API key is not configured.');

    const { GoogleGenAI } = await import('@google/genai');
    const ai = new GoogleGenAI({ apiKey });

    const stream = await ai.models.generateContentStream({
      model: request.agent.model,
      contents: request.userPrompt,
      config: {
        systemInstruction: request.systemPrompt,
        maxOutputTokens: request.maxOutputTokens,
        abortSignal: request.signal,
      },
    });

    let fullText = '';
    let inputTokens: number | null = null;
    let outputTokens: number | null = null;
    let cachedInputTokens: number | null = null;
    let reasoningTokens: number | null = null;

    for await (const chunk of stream) {
      const text = chunk.text;
      if (text) {
        fullText += text;
        request.onDelta(text);
      }
      if (chunk.usageMetadata) {
        const u = chunk.usageMetadata as {
          promptTokenCount?: number;
          candidatesTokenCount?: number;
          cachedContentTokenCount?: number;
          thoughtsTokenCount?: number;
        };
        if (typeof u.promptTokenCount === 'number') inputTokens = u.promptTokenCount;
        if (typeof u.candidatesTokenCount === 'number') outputTokens = u.candidatesTokenCount;
        if (typeof u.cachedContentTokenCount === 'number') cachedInputTokens = u.cachedContentTokenCount;
        if (typeof u.thoughtsTokenCount === 'number') reasoningTokens = u.thoughtsTokenCount;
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
