import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { HelmDB } from '../src/backend/db';
import { DAY } from '../src/backend/discovery';
import { download, feeds, parseFeed } from '../src/backend/discovery-feeds';
import { defaults, type Channel } from '../src/shared/discovery';

let db:HelmDB,dir:string,a:string,b:string;
const file='---\nname: mood-lighting\n---\n# Lighting\nKeep shadows readable.';
const revision='a'.repeat(40);
function tree(text=file) {
  const sha=createHash('sha1').update('blob '+Buffer.byteLength(text)+'\0').update(text).digest('hex');
  return JSON.stringify({sha:revision,tree:[
    {type:'blob',path:'skills/lighting/SKILL.md',sha},
    {type:'blob',path:'skills/duplicate/SKILL.md',sha},
    {type:'blob',path:'skills/ignore.js',sha:'b'.repeat(40)},
    {type:'blob',path:'skills/../SKILL.md',sha:'d'.repeat(40)},
  ]});
}
const rows='- :free: [Terrain](https://example.org/maps?utm_source=link) - landscapes\n'+
  '- :free: [Lights](https://example.org/light) - shadows and lighting\n'+
  '- :money_with_wings: [Paid](https://example.org/pay) - Paid\n'+
  '- [Bad](file:///local) - example';
const config=(...sources:Channel[])=>({...defaults,sources});
const mock=(load:(url:string,init:RequestInit)=>Promise<Response>)=>{
  const fn=vi.fn(load);
  vi.stubGlobal('fetch',fn);
  return fn;
};
beforeEach(()=>{
  dir=mkdtempSync(join(tmpdir(),'helm-discovery-'));
  db=new HelmDB(join(dir,'test.db'));
  const create=(name:string)=>db.insertProject({name,workspacePath:join(dir,name),operationMode:'balanced',
    defaultWorkflowMode:'sequential',budgetTokens:100,budgetUsd:0,testCommand:''}).id;
  a=create('Secret Game');b=create('Other');
});
afterEach(()=>{
  db.close();vi.unstubAllGlobals();vi.restoreAllMocks();
  rmSync(dir,{recursive:true,force:true});
});

it('does no background requests without opt-in and keeps interests and reviews local',async()=>{
  const calls=mock(async()=>new Response(rows));
  db.evolve.save(a,{kind:'Note',source:'Evolve review · custom · 1',title:'Private',body:'Change next time\nLighting shadows'});
  db.discovery.configure(a,{...config('games'),topics:'Secret game'});
  await db.discovery.tick();
  expect(calls).not.toHaveBeenCalled();
  await db.discovery.scan(a);
  expect(calls).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(calls.mock.calls)).not.toMatch(/Secret|lighting|shadows|Private/i);
  expect(calls.mock.calls[0][1]).toMatchObject({redirect:'error',credentials:'omit'});
  const {items}=db.discovery.state(a);
  expect(items).toHaveLength(2);
  expect(items[0].reason).toContain('lighting');
  expect(items[1].link).toBe('https://example.org/maps');
  expect(db.discovery.state(b).items).toEqual([]);
  const draft=await db.discovery.preview(a,items[0].key);
  expect(calls).toHaveBeenCalledTimes(1);
  expect(draft.kind).toBe('Source');
  expect(db.evolve.size(a).total).toBe(1);
  db.discovery.save(a,items[0].key,draft);
  expect(db.evolve.size(a).total).toBe(2);
});

it('pins a specific skill revision, verifies its bytes and requires a separate save',async()=>{
  const calls=mock(async url=>new Response(url.startsWith('https://api.')?tree():file));
  db.discovery.configure(a,config('three'));
  await db.discovery.scan(a);
  const items=db.discovery.state(a).items;
  expect(items).toHaveLength(1);
  expect(calls).toHaveBeenCalledTimes(1);
  const {key}=items[0];
  await expect(db.discovery.preview(b,key)).rejects.toThrow();
  const draft=await db.discovery.preview(a,key);
  expect(calls.mock.calls[1][0]).toContain('/'+revision+'/skills/lighting/SKILL.md');
  expect(draft.title).toBe('mood-lighting');
  expect(db.evolve.size(a).total).toBe(0);
  expect(()=>db.discovery.save(a,key,{...draft,source:'fake'})).toThrow();
  db.discovery.save(a,key,{...draft,body:'Edited'});
  expect(db.evolve.snapshot(a).entries[0]).toMatchObject({kind:'Skill',source:items[0].link,body:'Edited'});
  await db.discovery.scan(a);
  expect(db.discovery.state(a).items).toEqual([]);
  expect(()=>db.discovery.save(a,key,draft)).toThrow();
});

it('rejects a mismatched download and surfaces changed versions without overwriting previous work',async()=>{
  let text=file;
  mock(async url=>new Response(url.startsWith('https://api.')?tree(text):'different'));
  db.discovery.configure(a,config('anthropic'));
  await db.discovery.scan(a);
  const old=db.discovery.state(a).items[0];
  await expect(db.discovery.preview(a,old.key)).rejects.toThrow(/differs/);
  db.discovery.dismiss(a,old.key,true);
  await db.discovery.scan(a);
  expect(db.discovery.state(a).items[0].hidden).toBe(true);
  db.discovery.dismiss(a,old.key,false);
  text+=' revised';
  await db.discovery.scan(a);
  expect(db.discovery.state(a).items[0]).toMatchObject({fresh:true,hidden:false});
  expect(db.evolve.size(a).total).toBe(0);
});

it('checks due projects once after restart and honors opt-out',async()=>{
  const calls=mock(async()=>new Response(rows));
  const now=Date.now();
  const clock=vi.spyOn(Date,'now').mockReturnValue(now);
  db.discovery.configure(a,{...config('games'),daily:true});
  await Promise.all([db.discovery.tick(),db.discovery.tick()]);
  db.close();db=new HelmDB(join(dir,'test.db'));
  clock.mockReturnValue(now+DAY-1);await db.discovery.tick();
  expect(calls).toHaveBeenCalledTimes(1);
  clock.mockReturnValue(now+DAY);await db.discovery.tick();
  expect(calls).toHaveBeenCalledTimes(2);
  db.discovery.configure(a,config('games'));
  clock.mockReturnValue(now+DAY*2);await db.discovery.tick();
  expect(calls).toHaveBeenCalledTimes(2);
});

it('cancels in-flight checks, coalesces duplicates and prevents writes after deletion',async()=>{
  const calls=mock((_url,init)=>new Promise<Response>((_,reject)=>{
    init.signal?.addEventListener('abort',()=>reject(new Error('Stopped')));
  }));
  db.discovery.configure(a,config('games'));
  const pending=db.discovery.scan(a);
  await db.discovery.scan(a);
  expect(calls).toHaveBeenCalledTimes(1);
  expect(db.discovery.state(a).running).toBe(true);
  db.discovery.stop(a);await pending;
  expect(db.discovery.state(a).last).toBeNull();
  const again=db.discovery.scan(a);
  db.deleteProject(a);await again;
  expect(()=>db.discovery.state(a)).toThrow();
});

it('retains previous results on failure and removes disabled sources',async()=>{
  let offline=false;
  mock(async url=>url.includes('magictools')?new Response(rows):offline?
    new Response('sensitive error',{status:429}):new Response(tree()));
  db.discovery.configure(a,config('three','games'));
  await db.discovery.scan(a);
  offline=true;await db.discovery.scan(a);
  const state=db.discovery.state(a);
  expect(state.items).toHaveLength(3);
  expect(state.reports.find(r=>r.channel==='three')?.error).toBe('HTTP 429');
  expect(JSON.stringify(state)).not.toContain('sensitive error');
  db.discovery.configure(a,config('games'));
  expect(db.discovery.state(a).items).toHaveLength(2);
});

it('bounds the local inbox without mistaking older catalog entries for new ones',async()=>{
  const links=Array.from({length:80},(_,i)=>'- [Item '+i+'](https://example.com/'+i+') - sample').join('\n');
  mock(async()=>new Response(links));
  db.discovery.configure(a,config('games'));
  await db.discovery.scan(a);await db.discovery.scan(a);
  const state=db.discovery.state(a);
  expect(state.items).toHaveLength(24);
  expect(state.items.some(i=>i.fresh)).toBe(false);
  expect(state.reports[0].count).toBe(80);
});

it('only follows validated GitHub repositories and limits response sizes',async()=>{
  const calls=mock(async()=>new Response(tree()));
  for(const repo of ['https://localhost/path','owner/../repo','example.org:443','//evil','a/b?token=abc'])
    expect(()=>db.discovery.configure(a,{...config(),repository:repo})).toThrow();
  db.discovery.configure(a,{...config(),repository:'https://github.com/example/repo.git'});
  await db.discovery.scan(a);
  expect(calls.mock.calls[0][0]).toBe('https://api.github.com/repos/example/repo/git/trees/HEAD?recursive=1');
  const signal=new AbortController().signal;
  await expect(download('https://127.0.0.1/x',signal,8)).rejects.toThrow();
  await expect(download('https://api.github.com/test',signal,8)).rejects.toThrow(/large/);
});

it('extracts articles, releases and table entries as plain attributed links',()=>{
  const parse=(channel:Channel,text:string)=>parseFeed(feeds(config(channel))[0],text);
  expect(parse('web','<item><title><![CDATA[Accessibility]]></title><link>https://web.dev/blog/example</link></item>')[0].title).toBe('Accessibility');
  expect(parse('godot',JSON.stringify({tag_name:'v1',html_url:'https://github.com/godotengine/godot/releases/tag/v1',body:'Release notes'}))[0].title).toContain('v1');
  expect(parse('design','| [Fonts](https://example.org/) | Good fonts |')[0].description).toBe('Good fonts');
  expect(()=>parse('three','{"truncated":true}')).toThrow();
});

it('reuses public indexes only within one scheduled batch and ranks each project independently',async()=>{
  const calls=mock(async()=>new Response(rows));
  db.discovery.configure(a,{...config('games'),topics:'terrain',daily:true});
  db.discovery.configure(b,{...config('games'),topics:'shadows',daily:true});
  await db.discovery.tick();
  expect(calls).toHaveBeenCalledTimes(1);
  expect(db.discovery.state(a).items[0].title).toBe('Terrain');
  expect(db.discovery.state(b).items[0].title).toBe('Lights');
  await db.discovery.scan(b);
  expect(calls).toHaveBeenCalledTimes(2);
});
