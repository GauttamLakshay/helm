import type { ProviderConnectionResult, ProviderId } from '../../shared/types';
import { AntigravitySidecarAdapter } from './antigravity';
import { ClaudeAgentSdkAdapter } from './claude-agent';
import { ClaudeApiAdapter } from './claude-api';
import { CodexSdkAdapter } from './codex';
import { GeminiApiAdapter } from './gemini-api';
import { LocalOpenAIAdapter } from './local-openai';
import { MockProviderAdapter } from './mock';
import { OpenAiApiAdapter } from './openai-api';
import type { ProviderAdapter, ProviderCredentials } from './types';

export class ProviderRegistry {
  private readonly adapters: Map<ProviderId, ProviderAdapter>;
  private readonly antigravity = new AntigravitySidecarAdapter();

  constructor(private readonly credentialLookup: (providerId: ProviderId) => ProviderCredentials) {
    this.adapters = new Map<ProviderId, ProviderAdapter>([
      ['mock', new MockProviderAdapter()],
      ['codex', new CodexSdkAdapter()],
      ['claude-agent', new ClaudeAgentSdkAdapter()],
      ['claude-api', new ClaudeApiAdapter()],
      ['openai-api', new OpenAiApiAdapter()],
      ['gemini-api', new GeminiApiAdapter()],
      ['local-openai', new LocalOpenAIAdapter()],
      ['antigravity', this.antigravity],
    ]);
  }

  get(providerId: ProviderId): ProviderAdapter {
    const adapter = this.adapters.get(providerId);
    if (!adapter) throw new Error(`Unsupported provider: ${providerId}`);
    return adapter;
  }

  getCredentials(providerId: ProviderId): ProviderCredentials {
    return this.credentialLookup(providerId);
  }

  async testConnection(providerId: ProviderId): Promise<ProviderConnectionResult> {
    const adapter = this.get(providerId);
    return adapter.testConnection(this.getCredentials(providerId));
  }

  async shutdown(): Promise<void> {
    await this.antigravity.shutdown();
  }
}
