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
  private readonly controllers = new Map<import('./types').ProviderRunRequest,AbortController>();

  revokeBlocked() {
    for (const [req,controller] of this.controllers) {
      if (this.relay.access.blocked(req.agent.projectId,req.agent.providerId)) controller.abort(new Error('Assistant turned off.'));
    }
    this.relay.revokeBlocked();
  }

  private readonly running = new Set<import('./types').ProviderRunRequest>();

  activity(projectId: string): import('../../shared/types').AgentActivity[] {
    const jobs = this.relay.list(projectId);
    return [...this.running].filter(req => req.agent.projectId === projectId).map(req => {
      const channel = req.relayRoute?.channel ?? req.agent.model;
      const job = jobs.find(j => j.taskId === req.taskId);
      return { agentId: req.agent.id, name: job?.route?.host ?? req.agent.name, channel,
        status: job?.asking ? 'asking' : job && !job.route ? 'waiting' : 'working' };
    });
  }

  private readonly adapters: Map<ProviderId, ProviderAdapter>;
  private readonly antigravity = new AntigravitySidecarAdapter();

  constructor(private readonly credentialLookup: (providerId: ProviderId) => ProviderCredentials, readonly relay: import('./relay').LocalRelay) {
    this.adapters = new Map<ProviderId, ProviderAdapter>([
      ['relay', relay],
      ['mock', new MockProviderAdapter()],
      ['codex', new CodexSdkAdapter()],
      ['claude-agent', new ClaudeAgentSdkAdapter()],
      ['claude-api', new ClaudeApiAdapter()],
      ['openai-api', new OpenAiApiAdapter()],
      ['gemini-api', new GeminiApiAdapter()],
      ['local-openai', new LocalOpenAIAdapter()],
      ['antigravity', this.antigravity],
    ]);
    // Track calls from every execution path, including Head AI and reviews.
    for (const adapter of this.adapters.values()) {
      const run = adapter.run.bind(adapter);
      adapter.run = async req => {
        this.relay.access.require(req.agent.projectId,adapter.id);
        const controller = new AbortController();
        this.controllers.set(req,controller);
        const signal = AbortSignal.any([req.signal,controller.signal]);
        this.running.add(req);
        this.relay.onChange();
        try {
          signal.throwIfAborted();
          const result = await run({...req,signal});
          signal.throwIfAborted();
          this.relay.access.require(req.agent.projectId,adapter.id);
          return result;
        }
        finally { this.controllers.delete(req); this.running.delete(req); this.relay.onChange(); }
      };
    }
  }

  get(providerId: ProviderId): ProviderAdapter {
    const adapter = this.adapters.get(providerId);
    if (!adapter) throw new Error(`Unsupported provider: ${providerId}`);
    return adapter;
  }

  getCredentials(providerId: ProviderId, project = ''): ProviderCredentials {
    if (this.relay.access.blocked(project,providerId)) return {};
    return providerId === 'relay' ? {} : this.credentialLookup(providerId);
  }

  async testConnection(providerId: ProviderId, project = ''): Promise<ProviderConnectionResult> {
    if (this.relay.access.blocked(project,providerId)) return {
      providerId, connected:false, status:'unavailable', message:'Assistant turned off in Team → AI access.',
      authMethod:'Off',discoveredModels:[],supportsUsage:false,supportsCost:false,supportsResume:false,
      supportsCaching:false,latencyMs:0,
    };
    const adapter = this.get(providerId);
    return adapter.testConnection(this.getCredentials(providerId,project));
  }

  async shutdown(): Promise<void> {
    this.relay.shutdown();
    await this.antigravity.shutdown();
  }
}
