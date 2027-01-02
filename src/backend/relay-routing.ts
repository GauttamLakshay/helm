import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { AgentConfig, AgentRoleId, RelayWorker, TaskCategory } from '../shared/types';
import type { HelmDB } from './db';

export const WORKER_TTL_MS = 15_000;

const workerSchema = z.object({
  id: z.string().uuid(),
  host: z.string().regex(/^[a-z][a-z0-9_-]{0,47}$/),
  channel: z.string().regex(/^[a-z][a-z0-9_-]{0,47}$/),
  models: z.array(z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/+-]{0,127}$/)).min(1).max(128),
  specialty: z.enum(['general','architecture','implementation','debugging','code_review','ui_design','research','testing','documentation']),
  policy: z.enum(['prefer','normal','reserve']),
  selection: z.enum(['argument','gguf','agy']),
  busy: z.boolean(),
});

export function liveWorkers(folder: string): RelayWorker[] {
  const workers: RelayWorker[] = [];
  for (const name of fs.readdirSync(folder)) {
    if (!/^[a-f0-9-]{36}\.worker\.json$/.test(name)) continue;
    try {
      const file = path.join(folder, name);
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.size > 24_576 || Math.abs(Date.now() - stat.mtimeMs) > WORKER_TTL_MS) continue;
      const worker = workerSchema.parse(JSON.parse(fs.readFileSync(file, 'utf8')));
      if (name === worker.id + '.worker.json') workers.push(worker);
    } catch { /* Ignore stale, incomplete or unrecognized advertisements. */ }
  }
  return workers;
}

const roles: Record<TaskCategory, AgentRoleId> = {
  architecture: 'architect', implementation: 'developer', debugging: 'debugger', code_review: 'reviewer',
  ui_design: 'ui-ux-designer', research: 'researcher', testing: 'tester', documentation: 'researcher',
};

export function selectWorker(db: HelmDB, workers: RelayWorker[], agents: AgentConfig[],
  task: { target?: string; model?: string; caller?: string; role?: AgentRoleId; category: TaskCategory }) {
  const target = task.target?.trim().toLowerCase() || 'auto';
  const auto = target === 'auto' || target === 'relay';
  const namedHost = !auto && workers.some(w => w.host === target);
  const normalize = (app: string) => app.toLowerCase().replace(/[-_ ](code|cli|agent)$/, '');
  const caller = normalize(task.caller ?? '');
  const model = task.model?.trim();
  if (task.model !== undefined && !model) throw new Error('Provide an exact model ID or omit model.');
  const category = task.role === 'architect' ? 'architecture' : task.category;
  const role = task.role ?? roles[category];
  const candidates = workers.flatMap(worker => {
    if (namedHost && worker.host !== target) return [];
    if (normalize(worker.host) === caller || (!namedHost && worker.policy === 'reserve')) return [];
    const channelAgents = agents.filter(a => !db.availability.blocked(a.projectId,worker.host) &&
      !db.availability.blocked(a.projectId,'relay') && a.enabled && a.providerId === 'relay' && a.model === worker.channel &&
      (auto || target === worker.host || target === worker.channel || target === a.name.toLowerCase() || target === a.id.toLowerCase()));
    const agent = channelAgents.find(a => a.role === role) ?? channelAgents[0];
    if (!agent) return [];
    return worker.models.filter(id => !model || id === model).map(id => {
      const stat = db.getRoutingStat('relay', worker.host + ':' + id, category);
      const history = stat ? (stat.successes + 1) / (stat.attempts + 2) : 0.5;
      const fit = worker.specialty === category ? 40 : worker.specialty === 'general' ? 8 : 0;
      const score = fit + (agent.role === role ? 14 : 0) + (worker.policy === 'prefer' ? 20 : 0)
        + 12 * history - (worker.busy ? 12 : 0);
      return { worker, agent, model: id, category, role, score,
        reason: [category, worker.specialty, worker.policy, worker.busy ? 'busy' : 'idle', (stat?.attempts ?? 0) + ' prior tasks'].join(' · ') };
    });
  });
  const best = candidates.sort((a,b) => b.score - a.score)[0];
  if (!best) throw new Error('No eligible live worker for ' + target + (model ? ' / ' + model : '') +
    '. Check helm_team for exact model IDs. Auto excludes the caller and reserved workers.');
  return best;
}
