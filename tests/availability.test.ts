import { afterEach,beforeEach,expect,it,vi } from 'vitest';
import { mkdtempSync,rmSync,readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { HelmService, type SecretVaultBackend } from '../src/backend/service';
import { selectWorker } from '../src/backend/relay-routing';
import type { LaunchProfile } from '../src/shared/types';
import type { ProviderRunRequest } from '../src/backend/providers/types';

let dir:string, svc:HelmService, id:string;
const forbidden = vi.fn(():never=>{throw new Error('Unexpected vault access');});
const vault:SecretVaultBackend = {encryptionBackend:'memory-only',getStatus:forbidden,listStatuses:forbidden,
  save:forbidden,revoke:forbidden,getDecrypted:forbidden};
const profile:LaunchProfile = {id:crypto.randomUUID(),host:'codex',channel:'builder',executable:'never',
  models:['model'],policy:'normal',specialty:'general'};
function request():ProviderRunRequest {
  return {agent:svc.db.listAgents(id).find(a=>a.model==='builder')!,runId:'spec',taskId:'access',
    signal:new AbortController().signal,workspacePath:dir,systemPrompt:'test',userPrompt:'hello',
    enablePromptCaching:false,maxOutputTokens:10,relevantFiles:[],credentials:{},onDelta(){},onToolCall(){}};
}
beforeEach(async()=>{
  forbidden.mockClear();
  dir=mkdtempSync(join(tmpdir(),'helm-switch-'));
  svc=new HelmService(join(dir,'helm.db'),vault);
  id=(await svc.createProject({name:'A',workspacePath:dir,preset:'relay'})).project.id;
  svc.db.saveLaunchSettings(id,{access:'turbo',profiles:[profile]});
});
afterEach(async()=>{
  await svc.shutdown();
  rmSync(dir,{recursive:true,force:true});
  expect(forbidden).not.toHaveBeenCalled();
});

it('preserves global and project settings independently across restarts',async()=>{
  const other=(await svc.createProject({name:'B',workspacePath:dir,preset:'relay'})).project.id;
  svc.setAvailability(id,'project','claude',true);
  expect(svc.db.availability.blocked(other,'claude-api')).toBe(false);
  svc.setAvailability(other,'global','Claude Code',true);
  svc.setAvailability(other,'project','claude',false);
  expect(svc.db.availability.blocked(other,'claude-agent')).toBe(true);
  await svc.shutdown();
  svc=new HelmService(join(dir,'helm.db'),vault);
  expect(svc.db.availability.blocked(other,'CLAUDE_CLI')).toBe(true);
  svc.setAvailability(other,'global','claude',false);
  expect(svc.db.availability.blocked(other,'claude')).toBe(false);
  expect(svc.db.availability.blocked(id,'claude')).toBe(true);
  svc.deleteProject(id);
  expect(svc.db.availability.blocked(id,'claude')).toBe(false);
});

it('blocks direct provider requests, probes and repeated requests before any model call',async()=>{
  svc.setAvailability(id,'project','codex',true);
  const req=request();
  req.agent={...req.agent,providerId:'codex'};
  for(let i=0;i<2;i++) await expect(svc.providers.get('codex').run(req)).rejects.toThrow(/is off/);
  expect((await svc.testProviderConnection('codex',id)).connected).toBe(false);
});

it('blocks stale worker IDs, explicit selection and implicit launches in turbo',async()=>{
  const workers=svc.relay.workers(id);
  expect(workers).toHaveLength(1);
  svc.setAvailability(id,'project','codex',true);
  expect(svc.relay.workers(id)).toEqual([]);
  for(const target of ['auto','builder','codex']) {
    expect(()=>selectWorker(svc.db,workers,svc.db.listAgents(id),{category:'testing',target})).toThrow(/eligible/);
  }
  await expect(svc.relay.run(request())).rejects.toThrow(/off/);
  await expect(svc.relay.run({...request(),relayRoute:{host:'codex',workerId:profile.id,channel:'builder',model:'model'}})).rejects.toThrow(/off/);
  svc.setAvailability(id,'project','codex',false);
  expect(svc.relay.workers(id)).toHaveLength(1);
});

it('revokes an outstanding launch approval and keeps unpinned requests off disk',async()=>{
  svc.db.saveLaunchSettings(id,{access:'ask',profiles:[profile]});
  let approve!:(v:boolean)=>void;
  svc.relay.confirm=()=>new Promise(resolve=>{approve=resolve;});
  const active=svc.relay.run(request());
  svc.setAvailability(id,'global','codex',true);
  approve(true);
  await expect(active).rejects.toThrow(/cancelled|abort|off/i);
  svc.db.saveLaunchSettings(id,{access:'turbo',profiles:[]});
  const manual=svc.relay.run(request());
  expect(readdirSync(svc.relay.folder(id))).toEqual([]);
  svc.setAvailability(id,'project','relay',true);
  await expect(manual).rejects.toThrow(/cancelled/);
  expect(svc.relay.list(id)).toEqual([]);
});

it('cancels native task queues and cannot revive cancelled work by switching back on',()=>{
  const enqueue=()=>svc.db.enqueueNativeTask({projectId:id,fromAgent:'codex',toAgent:'Claude Code',objective:'Review'});
  const job=enqueue();
  svc.db.acceptNativeTask(job.id,'session');
  const pending=enqueue();
  svc.setAvailability(id,'project','claude',true);
  expect(svc.db.getNativeTask(job.id)?.status).toBe('cancelled');
  expect(svc.db.getNativeTask(pending.id)?.status).toBe('cancelled');
  expect(svc.db.claimNextPendingNativeTask('Claude Code','session')).toBeNull();
  expect(enqueue).toThrow(/off/);
  svc.setAvailability(id,'project','claude',false);
  expect(()=>svc.db.updateNativeTaskProgress(job.id,'resuming')).toThrow(/cancelled/);
  expect(enqueue().status).toBe('pending');
});
