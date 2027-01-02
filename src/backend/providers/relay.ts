import { runInstalled } from '../launch';
import type { HelmDB } from '../db';
import type { RelayWorker, RelayRoute } from '../../shared/types';
import { liveWorkers, WORKER_TTL_MS } from '../relay-routing';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { ProviderConnectionResult, RelayJob } from '../../shared/types';
import type { SecurityGuard } from '../security';
import type { ProviderAdapter, ProviderRunRequest, ProviderRunResult } from './types';

const MAX_BYTES = 256 * 1024;
const TTL = 15 * 60_000;
type Pending = {
  job: RelayJob;
  projectId: string;
  finish: (text: string | null, error?: string) => void;
};

// A private directory per project, outside the repository. Each call has a fresh
// correlation ID, even on retry. Only an active request can consume a reply.
export class LocalRelay implements ProviderAdapter {
  readonly id = 'relay';
  private pending = new Map<string, Pending>();
  onChange = () => {};

  ggufScript = '';
  confirm?: (projectId: string, target: string, prompt: string) => Promise<boolean>;
  private launching = new Map<string, { projectId: string; job: RelayJob; controller: AbortController }>();

  constructor(private root: string, private security: SecurityGuard, private db: HelmDB) {}

  async testConnection(): Promise<ProviderConnectionResult> {
    return {
      providerId: this.id, connected: false, status: 'unconfigured', authMethod: 'Local files',
      message: 'Manual replies are available. Automatic workers run independently and are not probed.',
      discoveredModels: [], supportsUsage: false, supportsCost: false, supportsResume: false,
      supportsCaching: false, latencyMs: 0,
    };
  }

  folder(projectId: string) {
    if (!/^[a-zA-Z0-9_-]+$/.test(projectId)) throw new Error('Invalid project ID.');
    const folder = path.join(this.root, projectId);
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    return folder;
  }

  get access() { return this.db.availability; }

  revokeBlocked() {
    for (const { projectId,job } of [...this.pending.values(), ...this.launching.values()]) {
      if (this.access.blocked(projectId,'relay') ||
          (job.route ? this.access.blocked(projectId,job.route.host) : this.access.restricted(projectId))) {
        this.reply(projectId,job.id,null);
      }
    }
  }

  workers(projectId: string): RelayWorker[] {
    if (this.access.blocked(projectId,'relay')) return [];
    return this.knownWorkers(projectId).filter(w=>!this.access.blocked(projectId,w.host));
  }

  knownWorkers(projectId: string): RelayWorker[] {
    const settings = this.db.launchSettings(projectId);
    if (settings.access === 'off') return [];
    const profiles = settings.profiles.map((p): RelayWorker => ({
      id: p.id, host: p.host, channel: p.channel, models: p.models, policy: p.policy,
      specialty: p.specialty, onDemand: true, selection: p.ggufPath ? 'gguf' : p.host === 'antigravity' ? 'agy' : 'argument',
      busy: [...this.launching.values()].some(x => x.job.route?.workerId === p.id),
    }));
    return [...profiles, ...liveWorkers(this.folder(projectId))];
  }

  list(projectId: string) {
    return [...this.pending.values(), ...this.launching.values()].filter(p => p.projectId === projectId).map(p => p.job);
  }

  reply(projectId: string, id: string, reply: string | null) {
    const running = this.launching.get(id);
    if (running && running.projectId === projectId && reply === null) {
      running.controller.abort(new Error('Local Relay cancelled.'));
      return;
    }
    const pending = this.pending.get(id);
    if (!pending || pending.projectId !== projectId) throw new Error('Request no longer active in this project.');
    if (reply !== null && pending.job.route) throw new Error('A model-specific task requires its assigned worker.');
    if (reply !== null && (typeof reply !== 'string' || !reply.trim() || Buffer.byteLength(reply) > MAX_BYTES)) {
      throw new Error('Enter a reply of up to 256 KiB.');
    }
    pending.finish(reply);
  }

  cancelProject(projectId: string) {
    for (const job of this.list(projectId)) this.reply(projectId, job.id, null);
  }

  shutdown() {
    for (const entry of this.launching.values()) entry.controller.abort(new Error('Helm is shutting down.'));
    for (const entry of this.pending.values()) entry.finish(null);
  }

  async run(req: ProviderRunRequest): Promise<ProviderRunResult> {
    req.signal.throwIfAborted();
    const { projectId } = req.agent;
    this.access.require(projectId,'relay');
    const { access, profiles } = this.db.launchSettings(projectId);
    if (access === 'off') throw new Error('Local Relay is disabled for this project.');
    let route: RelayRoute | undefined = req.relayRoute;
    const profile = route ? profiles.find(p => p.id === route!.workerId)
      : profiles.find(p => p.channel === req.agent.model && p.policy !== 'reserve');
    if (!route && profile) route = { workerId: profile.id, host: profile.host, channel: profile.channel, model: profile.models[0] };
    if (route) this.access.require(projectId,route.host);
    // A channel-only request on disk could be picked up by any unregistered program.
    // With restrictions, pin a known worker or keep a manual reply in memory.
    if (!route && this.access.restricted(projectId)) {
      const worker = this.workers(projectId).find(w=>w.channel===req.agent.model && w.policy!=='reserve');
      if (worker) route = {workerId:worker.id,host:worker.host,channel:worker.channel,model:worker.models[0]};
    }
    const channel = route?.channel ?? req.agent.model;
    if (route && !this.workers(projectId).some(w => w.id === route.workerId && w.channel === channel &&
        w.host === route.host && w.models.includes(route.model))) throw new Error('Assigned worker is no longer available.');
    if (!/^[a-z][a-z0-9_-]{0,47}$/.test(channel)) throw new Error('Invalid Local Relay channel.');
    const id = randomUUID();
    const job: RelayJob = {
      id, channel, route, taskId: req.taskId, agent: req.agent.name, expiresAt: Date.now() + TTL,
      prompt: this.security.redact([req.systemPrompt, req.userPrompt].join('\n\n')).text,
    };
    const target = route ? route.host + ' / ' + route.model : channel;
    if (profile || (this.confirm && access === 'ask')) {
      const controller = new AbortController();
      const signal = AbortSignal.any([req.signal, controller.signal, AbortSignal.timeout(TTL)]);
      this.launching.set(id, { projectId, job, controller });
      this.onChange();
      try {
        if (access === 'ask') {
          job.asking = true;
          this.onChange();
          if (!this.confirm || !await this.confirm(projectId, target, job.prompt)) throw new Error('Launch denied.');
          job.asking = false;
          this.onChange();
        }
        signal.throwIfAborted();
        this.access.require(projectId,'relay');
        if (route) this.access.require(projectId,route.host);
        const current = this.db.launchSettings(projectId);
        if (current.access === 'off') throw new Error('Project access revoked.');
        if (profile && route) {
          if (!current.profiles.some(p => p.id === profile.id)) throw new Error('Launch approval revoked.');
          const result = await runInstalled(profile, route.model, job.prompt, req.workspacePath, signal, this.ggufScript, req.maxOutputTokens);
          return {
            text: this.security.redact(result.text).text, sessionId: null, usageAvailable: false,
            simulated: false, inputTokens: null, outputTokens: null, cachedInputTokens: null,
            cacheWriteTokens: null, reasoningTokens: null, reportedCostUsd: null,
            rawMetadata: { ...route, reportedModel: result.reportedModel },
          };
        }
      } finally {
        this.launching.delete(id);
        this.onChange();
      }
    }
    const base = path.join(this.folder(projectId), id);
    const input = base + '.request.json';
    const output = base + '.reply.json';
    const remove = (file: string) => {
      try { fs.unlinkSync(file); } catch { /* Missing or still locked by another process. */ }
    };
    const manualOnly = !route && this.access.restricted(projectId);
    if (!manualOnly) {
      fs.writeFileSync(input + '.tmp', JSON.stringify(job), { flag: 'wx', mode: 0o600 });
      try { fs.renameSync(input + '.tmp', input); } finally { remove(input + '.tmp'); }
    }

    return new Promise<ProviderRunResult>((resolve, reject) => {
      let workerHost: string | undefined;
      let reportedModel: string | null = null;
      const abort = () => finish(null);
      const finish = (text: string | null, error?: string) => {
        if (!this.pending.delete(id)) return;
        clearInterval(timer);
        req.signal.removeEventListener('abort', abort);
        remove(input);
        remove(output);
        if (text === null) reject(new Error(error || 'Local Relay request cancelled.'));
        else resolve({
          rawMetadata: route ? { ...route, reportedModel } : { host: workerHost },
          text: this.security.redact(text).text, sessionId: null, usageAvailable: false,
          simulated: false, inputTokens: null, outputTokens: null, cachedInputTokens: null,
          cacheWriteTokens: null, reasoningTokens: null, reportedCostUsd: null,
        });
        this.onChange();
      };
      const timer = setInterval(() => {
        if (Date.now() >= job.expiresAt) return finish(null, 'Local Relay timed out.');
        if (manualOnly) return;
        try {
          const stat = fs.lstatSync(output, { throwIfNoEntry: false });
          if (!stat) {
            if (route) {
              const file = path.join(this.root, projectId, route.workerId + '.worker.json');
              const beat = fs.lstatSync(file, { throwIfNoEntry: false });
              if (!beat || Date.now() - beat.mtimeMs > WORKER_TTL_MS) {
                return finish(null, 'Assigned worker disconnected. No fallback was used.');
              }
            }
            return;
          }
          if (!stat.isFile() || stat.size > MAX_BYTES * 2) throw new Error('Invalid reply file.');
          const fd = fs.openSync(output, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
          let data;
          try {
            const buf = Buffer.alloc(stat.size);
            fs.readSync(fd, buf);
            data = JSON.parse(buf.toString('utf8'));
          } finally { fs.closeSync(fd); }
          if (data.id !== id) throw new Error('Unexpected request ID.');
          if (route && (data.workerId !== route.workerId || data.model !== route.model ||
              (data.reportedModel != null && data.reportedModel !== route.model))) {
            return finish(null, 'Worker or model mismatch. Reply rejected.');
          }
          if (typeof data.error === 'string') return finish(null, this.security.redact(data.error.slice(0, 500)).text);
          if (typeof data.text !== 'string') throw new Error('Expected text.');
          if (!data.text.trim() || Buffer.byteLength(data.text) > MAX_BYTES) throw new Error('Invalid text.');
          if (!route && data.workerId) workerHost = this.workers(projectId).find(w => w.id === data.workerId)?.host;
          reportedModel = data.reportedModel ?? null;
          finish(data.text);
        } catch {
          finish(null, 'Invalid Local Relay reply. Publish a complete JSON file using atomic rename.');
        }
      }, 350);
      this.pending.set(id, { job, projectId, finish });
      req.signal.addEventListener('abort', abort, { once: true });
      this.onChange();
    });
  }
}
