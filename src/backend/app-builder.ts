import { appFiles } from './app-package';
import { styleApp } from './build-design';
import type { BuildJournal } from '../shared/build';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { buildRequest, recipeFor, type AppBuild, type BuildRequest, type BuildStep, type Recipe } from '../shared/build';
import type { HelmDB } from './db';
import { compileRecipe } from './recipes';

export const appPolicy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'";
const digest = (html:string) => createHash('sha256').update(html).digest('hex');
const limit = 256 * 1024;

export function prepareHtml(text: string) {
  if (Buffer.byteLength(text) > limit) throw new Error('App exceeds the single-file size limit.');
  const source = text.trim().replace(/^```(?:html)?\s*/i,'').replace(/\s*```$/,'').trim();
  if (!/^(?:<!doctype html>\s*)?<html(?:\s+[^>]*)?>\s*<head\s*>/i.test(source) || !/<\/html>$/i.test(source) ||
      !/<script\b/i.test(source) || !/<\/script>/i.test(source)) {
    throw new Error('Expected a complete HTML document with a head and inline script.');
  }
  const meta = '<meta http-equiv="Content-Security-Policy" content="' + appPolicy + '">';
  return source.replaceAll(meta,'').replace(/<head\s*>/i, '<head><meta charset="utf-8">' + meta);
}

type Generate = (id:string, prompt:string, target:NonNullable<BuildRequest['target']>, signal:AbortSignal) => Promise<string>;
interface BuildTools {
  redact?:(text:string)=>string;
  approve: (root:string) => Promise<boolean>;
  generate: Generate;
  check: (html:string, recipe?:Recipe) => Promise<string[]>;
  progress: (projectId:string, step:BuildStep | null) => void;
}

export class AppBuilder {
  private active = new Map<string, {step: BuildStep; controller: AbortController}>();
  constructor(private db: HelmDB, private tools:BuildTools) {}

  state(projectId:string) {
    return { step:this.active.get(projectId)?.step ?? null, builds:this.db.appBuilds(projectId) };
  }

  cancel(projectId:string) {
    this.active.get(projectId)?.controller.abort(new Error('Build stopped.'));
  }

  snapshot(projectId:string,id:string) {
    const info=this.db.appBuilds(projectId).find(b=>b.id===id);
    if (!info) throw Error('This version is unavailable.');
    const html=this.db.buildSource(projectId,id) ?? this.read(projectId,id).html;
    if (digest(html)!==info.digest) throw Error('Snapshot integrity check failed.');
    return {html,info};
  }

  async build(projectId:string, input:BuildRequest):Promise<AppBuild> {
    const {prompt,target,repair,from,design}=buildRequest.parse(input);
    if (this.active.has(projectId)) throw new Error('A build is already running in this project.');
    const project=this.db.getProject(projectId);
    if (!project || (target && !project.relayOnly)) throw new Error('Use a Local Relay project for custom apps.');
    const base=from ? this.snapshot(projectId,from) : undefined;
    const recipe=target ? undefined : base ? base.info.recipe : recipeFor(prompt);
    if (!recipe && !target && !base) throw new Error('Select an assistant for this prompt or try an offline example.');
    const requestKey=target ? digest(JSON.stringify([prompt,target.host,target.model,target.workerId,base?.info.digest,design])) : undefined;
    const cached=requestKey && this.db.appBuilds(projectId).find(b=>b.requestKey===requestKey);
    const reuse=cached ? this.snapshot(projectId,cached.id) : undefined;
    const root=fs.realpathSync(project.workspacePath);
    const access=this.db.launchSettings(projectId).access;
    const controller=new AbortController();
    const engine=reuse ? 'Saved result' : target ? target.host+' / '+target.model :
      base ? (design ? 'Visual edit' : 'Restored version') : 'Offline · '+recipe;
    const journal=(status:BuildJournal['step'],error?:string)=>{
      if (this.db.getProject(projectId)) this.db.setBuildJournal(projectId,{
        step:status,engine,at:new Date().toISOString(),prompt:this.tools.redact?.(prompt)??prompt,from,error:error && (this.tools.redact?.(error)??error),
      });
    };
    const step = (value:BuildStep) => {
      controller.signal.throwIfAborted();
      if (access === 'off' || this.db.launchSettings(projectId).access !== access ||
          this.db.getProject(projectId)?.workspacePath !== project.workspacePath || fs.realpathSync(project.workspacePath) !== root)
        throw new Error('Build stopped. Check the project folder and access settings.');
      this.active.set(projectId,{step:value,controller});
      journal(value);
      this.tools.progress(projectId,value);
    };
    try {
      step('Preparing');
      if (access==='ask' && !await this.tools.approve(root)) throw new Error('Build cancelled.');
      const id=randomUUID();
      let calls=0;
      let request=prompt;
      if(target && base && !reuse){
        if(base.html.length>14000) throw Error('This version is too large for a compact revision. Use the visual editor or start a new app.');
        request+='\nRevise this existing app. Preserve unrelated behavior. Return complete HTML.\n'+base.html;
      }
      let html='';
      let checks:string[];
      for (;;) {
        step(calls ? 'Repairing' : 'Generating');
        let raw:string;
        if(reuse) raw=reuse.html;
        else if (target){
          this.db.countBuildRequest(projectId);
          calls++;
          raw=await this.tools.generate(projectId,request,target,controller.signal);
        } else raw=base?.html ?? compileRecipe(recipe!,prompt,id);
        step('Checking');
        try {
          html=(reuse || (!target && base)) ? raw : prepareHtml(raw);
          if (design && !reuse) html=styleApp(html,design);
          if(Buffer.byteLength(html)>limit+1024) throw Error('App exceeds the single-file size limit.');
          checks=await this.tools.check(html,recipe);
          break;
        } catch (err) {
          if (!target || !repair || calls!==1) throw err;
          const reason=String(err).slice(0,240);
          request=prompt+'\nPrevious attempt failed: '+reason+
            (raw.length<=8500 ? '\nCorrect this draft:\n'+raw : '\nRegenerate a shorter complete app.');
        }
      }
      step('Saving');
      const folder='helm-app-'+id;
      const dir=path.join(root,folder);
      const name=html.match(/<title>([^<>]{1,80})<\/title>/i)?.[1];
      const title=design?.title || reuse?.info.title || (!target && base?.info.title) ||
        (recipe && html.match(/"name":"([^"]+)"/)?.[1]) || name || 'Browser app';
      const features=recipe==='expenses' ? ['Check category totals','Try search and CSV export'] :
        recipe==='tasks' ? ['Complete and reopen a task','Filter by priority'] :
        recipe==='records' ? ['Edit and sort a record','Export CSV'] :
        ['Try the main action','Check the phone layout','Refresh and check saved data'];
      const build:AppBuild={tasks:features.map(label=>({label,done:false})),id,folder,title,createdAt:new Date().toISOString(),engine,calls,checks,digest:digest(html),
        recipe,design:design ?? (!target ? base?.info.design : undefined),parent:reuse?.info.id ?? from,requestKey,
        origin:reuse?'reuse':base&&!target?(design?'edit':'restore'):'new'};
      const files=appFiles(html);
      fs.mkdirSync(dir,{mode:0o700});
      const written:string[]=[];
      try {
        for(const [name,content] of Object.entries(files)){
          const file=path.join(dir,name);
          fs.writeFileSync(file,content,{flag:'wx',mode:0o600});
          written.push(file);
        }
        this.db.saveAppBuild(projectId,build,html);
      } catch (err) {
        try { for(const file of written) fs.unlinkSync(file); fs.rmdirSync(dir); } catch { /* Preserve unrelated files. */ }
        throw err;
      }
      journal('Saved');
      return build;
    } catch(e) {
      const message=e instanceof Error ? e.message : String(e);
      journal(controller.signal.aborted || /cancelled|stopped/i.test(message) ? 'Stopped':'Failed',message.slice(0,240));
      throw e;
    } finally {
      this.active.delete(projectId);
      this.tools.progress(projectId,null);
    }
  }

  read(projectId:string, id:string) {
    const project = this.db.getProject(projectId);
    const info = this.db.appBuilds(projectId).find(b=>b.id===id);
    if (!project || !info || !/^[a-f0-9-]{36}$/.test(id)) throw new Error('Unknown build.');
    const root = fs.realpathSync(project.workspacePath);
    const file = path.join(root,'helm-app-'+id,'index.html');
    if (fs.realpathSync(file) !== file || !fs.lstatSync(file).isFile() || fs.statSync(file).size > limit+1024)
      throw new Error('Unexpected build path or file size.');
    const html = fs.readFileSync(file,'utf8');
    if (digest(html)!==info.digest) throw new Error('The file has changed since verification. Build a fresh copy to preview.');
    return {file,html,info};
  }
}
