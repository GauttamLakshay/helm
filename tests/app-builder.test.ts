import { startSite } from '../src/backend/site-runtime.cjs';
import { archiveApp } from '../src/backend/app-package';
import { defaultLook } from '../src/shared/build';
import { unzipSync, strFromU8 } from 'fflate';
import { EvidenceVerifier } from '../src/backend/verification';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AppBuilder, prepareHtml } from '../src/backend/app-builder';
import { BridgeGateway } from '../src/backend/bridge-gateway';
import { HelmService } from '../src/backend/service';
import { recipeFor } from '../src/shared/build';

describe('Single-prompt app builder',()=>{
  let root:string, workspace:string, id:string, svc:HelmService, builder:AppBuilder;
  const forbidden = vi.fn(():never=>{throw new Error('Unexpected API key access');});
  const approve = vi.fn(async()=>true);
  const generate = vi.fn(async()=>'<html><head></head><body><button>Go</button><script>void 0</script></body></html>');
  const check = vi.fn(async()=>['Startup']);
  const progress = vi.fn();
  const request = {prompt:'Make a dark spending tracker named Pocket Ledger in INR',repair:false};
  const custom = {prompt:'Create a countdown',target:{host:'custom',model:'tiny'},repair:true};

  beforeEach(async()=>{
    vi.clearAllMocks();
    root=fs.mkdtempSync(path.join(os.tmpdir(),'helm-builder-'));
    workspace=path.join(root,'project');
    fs.mkdirSync(workspace);
    svc=new HelmService(path.join(root,'helm.db'),{
      encryptionBackend:'memory-only',getStatus:forbidden,listStatuses:forbidden,save:forbidden,revoke:forbidden,getDecrypted:forbidden,
    });
    id=(await svc.createProject({name:'Test',workspacePath:workspace,preset:'relay'})).project.id;
    builder=new AppBuilder(svc.db,{approve,generate,check,progress});
  });
  afterEach(async()=>{
    await svc.shutdown();
    fs.rmSync(root,{recursive:true,force:true});
    expect(forbidden).not.toHaveBeenCalled();
  });

  it('builds separate offline copies and verifies the exact saved content',async()=>{
    fs.writeFileSync(path.join(workspace,'index.html'),'existing');
    const build=await builder.build(id,request);
    const {html,file}=builder.read(id,build.id);
    expect(html).toContain('"currency":"INR"');
    expect(html).toContain('"name":"Pocket Ledger"');
    expect(html).toContain('Content-Security-Policy');
    expect(fs.readFileSync(path.join(workspace,'index.html'),'utf8')).toBe('existing');
    const next=await builder.build(id,{...request,prompt:'a task manager'});
    expect(builder.state(id).builds).toEqual([next,build]);
    expect(generate).not.toHaveBeenCalled();
    expect(build.calls).toBe(0);
    expect(check).toHaveBeenCalledTimes(2);
    expect(()=>builder.read(id,'../index.html')).toThrow();
    fs.appendFileSync(file,'changed');
    expect(()=>builder.read(id,build.id)).toThrow('changed');
    svc.db.deleteProject(id);
    expect(builder.state(id).builds).toEqual([]);
  });
  it('fails closed for disabled access, declined writes and mid-check revocation',async()=>{
    approve.mockResolvedValueOnce(false);
    await expect(builder.build(id,request)).rejects.toThrow('cancelled');
    check.mockImplementationOnce(async()=>{
      svc.db.saveLaunchSettings(id,{access:'off',profiles:[]});
      return [];
    });
    await expect(builder.build(id,request)).rejects.toThrow('stopped');
    await expect(builder.build(id,custom)).rejects.toThrow('stopped');
    expect(generate).not.toHaveBeenCalled();
    expect(fs.readdirSync(workspace)).toEqual([]);
  });
  it('compiles a field list without accepting duplicate or executable labels',async()=>{
    const prompt='Build an inventory called Stockroom with fields Item, Quantity, Price and Supplier.';
    expect(recipeFor(prompt)).toBe('records');
    expect(recipeFor('a list with fields Name, NAME')).toBeUndefined();
    expect(recipeFor('a list with fields Name, <script>')).toBeUndefined();
    const result=await builder.build(id,{prompt,repair:false});
    expect(builder.read(id,result.id).html).toContain('"fields":["Item","Quantity","Price","Supplier"]');
    expect(result.calls).toBe(0);
  });
  it('does not treat Git status as evidence that a project works',async()=>{
    const verifier=new EvidenceVerifier(svc.workspace,svc.security);
    const report=await verifier.verifyProject({projectId:id,workspacePath:workspace,runId:null,acceptanceCriteria:['Search works']});
    expect(report.allPassed).toBe(false);
    expect(report.checks.filter(c=>c.skipped).map(c=>c.kind)).toEqual(['unit_test','criterion']);
  });

  it('restores verified snapshots after file loss and keeps design edits out of the original',async()=>{
    const first=await builder.build(id,request);
    const parent=builder.read(id,first.id);
    const edited=await builder.build(id,{prompt:'Restyle',from:first.id,design:{...defaultLook,title:'Budget </script>',accent:'#309090'},repair:false});
    const second=builder.read(id,edited.id);
    expect(second.html).toContain('#309090');
    expect(second.html).not.toContain('Budget </script>');
    expect(second.info.parent).toBe(first.id);
    expect(second.info.recipe).toBe('expenses');
    expect(fs.readFileSync(parent.file,'utf8')).toBe(parent.html);
    fs.unlinkSync(parent.file);
    const restored=await builder.build(id,{prompt:'Restore',from:first.id,repair:false});
    expect(builder.read(id,restored.id).html).toBe(parent.html);
    expect(restored.id).not.toBe(first.id);
    expect(generate).not.toHaveBeenCalled();
    svc.db.checkFeature(edited.id,0,true);
    expect(builder.state(id).builds.find(b=>b.id===edited.id)?.tasks?.[0].done).toBe(true);
    expect(svc.db.buildJournal(id)?.step).toBe('Saved');
    expect(()=>builder.snapshot('other',first.id)).toThrow();
  });

  it('charges repairs to the UTC cap and rechecks cached versions for free',async()=>{
    svc.db.setBuildLimit(id,1);
    const first=await builder.build(id,custom);
    const second=await builder.build(id,custom);
    expect(second.calls).toBe(0);
    expect(second.parent).toBe(first.id);
    expect(second.origin).toBe('reuse');
    expect(check).toHaveBeenCalledTimes(2);
    expect(generate).toHaveBeenCalledOnce();
    await expect(builder.build(id,{...custom,prompt:'new prompt'})).rejects.toThrow('limit');
    expect(svc.db.buildQuota(id)).toEqual({limit:1,used:1});
    expect(svc.db.buildJournal(id)?.step).toBe('Failed');
    svc.db.setBuildLimit(id,2);
    generate.mockResolvedValueOnce('broken');
    await expect(builder.build(id,{...custom,prompt:'new prompt'})).rejects.toThrow('limit');
    expect(generate).toHaveBeenCalledTimes(2);
    expect(svc.db.buildQuota(id)).toEqual({limit:2,used:2});
    const offline=await builder.build(id,request);
    expect(offline.calls).toBe(0);
    expect(()=>svc.db.setBuildLimit(id,-1)).toThrow();
  });

  it('only exports the app and trusted runtime, without private records or extra files',async()=>{
    const build=await builder.build(id,request);
    const {file,html}=builder.read(id,build.id);
    fs.writeFileSync(path.join(path.dirname(file),'private.txt'),'DO_NOT_PACKAGE');
    fs.writeFileSync(path.join(path.dirname(file),'server.cjs'),'untrusted replacement');
    const files=unzipSync(archiveApp(html));
    expect(Object.keys(files).sort()).toEqual(['.gitignore','README.txt','index.html','package.json','server.cjs']);
    expect(strFromU8(files['index.html'])).toBe(html);
    expect(strFromU8(files['server.cjs'])).toContain('node:sqlite');
    expect(strFromU8(files['server.cjs'])).not.toContain('untrusted replacement');
    expect(strFromU8(files['server.cjs'])).not.toContain('DO_NOT_PACKAGE');
  });

  it('persists the local service across restarts and rejects stale writes and untrusted requests',async()=>{
    const database=path.join(root,'store.sqlite');
    const app=await builder.build(id,request);
    const {html}=builder.read(id,app.id);
    let server=await startSite(html,database);
    const headers={'X-Helm-Store':'1'};
    const payload={version:0,entries:[['demo','expense']]};
    try{
      const data=server.url+'data';
      const page=await fetch(server.url);
      expect(page.status).toBe(200);
      expect(page.headers.get('content-security-policy')).toContain("connect-src 'self'");
      expect((await page.text())).toContain('installStorage');
      expect((await fetch(data)).status).toBe(404);
      expect((await fetch(data,{headers:{...headers,Origin:'https://other.invalid'}})).status).toBe(403);
      expect((await fetch(new URL('/data',data),{headers})).status).toBe(404);
      const put=(body:unknown)=>fetch(data,{method:'PUT',headers,body:JSON.stringify(body)});
      expect((await put({version:0,entries:[3]})).status).toBe(400);
      expect((await put(payload)).status).toBe(200);
      expect((await put(payload)).status).toBe(409);
      await server.stop();
      server=await startSite(html,database);
      expect((await (await fetch(server.url+'data',{headers})).json())).toEqual({...payload,version:1});
    }finally{await server.stop();}
  });

  it('prevents parallel builds and supports cancellation',async()=>{
    const pending=builder.build(id,request);
    const concurrent=builder.build(id,request);
    builder.cancel(id);
    await Promise.all([expect(pending).rejects.toThrow('stopped'),expect(concurrent).rejects.toThrow('already')]);
    expect(builder.state(id)).toEqual({step:null,builds:[]});
  });
  it('never sends a prompt implicitly and rejects truncated documents',async()=>{
    expect(recipeFor('make a task manager with login')).toBeUndefined();
    expect(recipeFor('task manager and expense tracker')).toBeUndefined();
    await expect(builder.build(id,{prompt:'make a clock',repair:true})).rejects.toThrow('Select');
    expect(generate).not.toHaveBeenCalled();
    expect(()=>prepareHtml('<html><head></head><script>')).toThrow('complete HTML');
    expect(prepareHtml('```html\n<html><head></head><body><script></script></body></html>\n```')).toContain('Content-Security-Policy');
  });
  it('caps repair attempts, discards failed output and releases the project',async()=>{
    check.mockRejectedValueOnce(new Error('broken')).mockRejectedValueOnce(new Error('still broken'));
    await expect(builder.build(id,custom)).rejects.toThrow('still broken');
    expect(generate).toHaveBeenCalledTimes(2);
    expect(fs.readdirSync(workspace)).toEqual([]);
    expect(builder.state(id).step).toBeNull();
    generate.mockResolvedValueOnce('incomplete');
    await expect(builder.build(id,{...custom,repair:false})).rejects.toThrow('complete HTML');
    expect(generate).toHaveBeenCalledTimes(3);
  });
  it.runIf(process.platform!=='win32')('runs a pinned CLI outside the project and repairs once without API keys',async()=>{
    fs.writeFileSync(path.join(workspace,'private.md'),'PRIVATE_WORKSPACE');
    const program=path.join(root,'assistant');
    fs.writeFileSync(program,`#!/usr/bin/env node
const fs=require("node:fs");
const input=fs.readFileSync(0,"utf8");
if(process.argv[3]!=="tiny"||fs.existsSync("private.md")||input.includes("PRIVATE_WORKSPACE")||!input.includes("Create a countdown")) process.exit(1);
console.log(input.includes("Previous attempt failed") ? "<html><head></head><body><button>Start</button><script>void 0</script></body></html>" : "truncated");
`,{mode:0o700});
    svc.db.saveLaunchSettings(id,{access:'turbo',profiles:[{
      host:'custom',channel:'lead',id:crypto.randomUUID(),models:['tiny'],executable:program,policy:'normal',specialty:'general',
    }]});
    const gateway=new BridgeGateway(svc,root);
    const live=new AppBuilder(svc.db,{approve,generate:gateway.runBuildAgent.bind(gateway),check,progress});
    const result=await live.build(id,custom);
    expect(result.calls).toBe(2);
    expect(live.read(id,result.id).html).toContain('<button>Start</button>');
    expect(approve).not.toHaveBeenCalled();
    expect(check).toHaveBeenCalledOnce();
    expect(progress.mock.calls.map(c=>c[1])).toContain('Repairing');
  });
});
