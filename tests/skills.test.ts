import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { HelmDB } from '../src/backend/db';
import { SecurityGuard } from '../src/backend/security';
import { skillDraft, starters, type SkillQuery } from '../src/shared/skills';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let db:HelmDB,dir:string,a:string,b:string;
const guard=new SecurityGuard();
const now=new Date().toISOString();
beforeEach(()=>{
  dir=mkdtempSync(join(tmpdir(),'helm-skills-'));
  db=new HelmDB(join(dir,'test.db'));
  const create=(name:string)=>db.insertProject({name,workspacePath:join(dir,name),operationMode:'balanced',
    defaultWorkflowMode:'sequential',budgetTokens:100,budgetUsd:0,testCommand:''}).id;
  a=create('A');b=create('B');
});
afterEach(()=>{db.close();rmSync(dir,{recursive:true,force:true});});
function build(project=a){
  const id=crypto.randomUUID();
  db.saveAppBuild(project,{id,folder:'demo',createdAt:now,engine:'Offline',checks:[],calls:0,digest:'abc'},'demo');
  return id;
}
function skill(title='Expense export',body='Round trip receipts',project=a){
  db.evolve.save(project,{title,body,kind:'Skill',source:''});
  return db.evolve.page(project,'',0).entries.find(e=>e.title===title)!;
}
function find(text='',opts:Partial<SkillQuery>={}) {
  return db.skills.find(a,{text,...opts},guard).items;
}
it('imports Markdown as inert text and retains metadata for review',()=>{
  const md='---\r\nname: "export-data"\r\ndescription: CSV\r\n---\r\n# Title\r\n<script>example()</script>';
  expect(skillDraft('/home/me/SKILL.md',md)).toEqual({title:'export-data',source:'SKILL.md',kind:'Skill',body:md});
  expect(skillDraft('skills.md','# Export CSV\nText').title).toBe('Export CSV');
  expect(()=>skillDraft('file.js','bad')).toThrow();
  expect(()=>skillDraft('file.md','foo\0')).toThrow();
  expect(()=>skillDraft('file.md','x'.repeat(64001))).toThrow();
});
it('only matches project skills, keeps new projects empty and limits suggestions',()=>{
  expect(find()).toEqual([]);
  skill('Other expense','text',b);
  db.evolve.save(a,{kind:'Note',title:'Expense',body:'test',source:''});
  for(const item of starters)db.evolve.save(a,item);
  expect(find('Build an expense tracker with CSV export',{suggest:true})[0].title).toContain('CSV');
  expect(find('build me an app',{suggest:true})).toEqual([]);
  expect(find('expense',{suggest:true})).toHaveLength(1);
  expect(find('video audio lighting animation expense dashboard',{suggest:true})).toHaveLength(3);
  expect(find('unrelated',{suggest:true})).toEqual([]);
});
it('records one result per build, supports correcting and undoing, and persists across restarts',()=>{
  const s=skill(),one=build(),two=build();
  for(const work of [one,one,two])db.skills.rate(a,s.id,s.updated,work,'helped');
  db.close();db=new HelmDB(join(dir,'test.db'));
  expect(find('',{work:one})[0]).toMatchObject({helped:2,missed:0,verdict:'helped'});
  db.skills.rate(a,s.id,s.updated,one,'missed');
  expect(find('',{work:two})[0]).toMatchObject({helped:1,missed:1,verdict:'helped'});
  db.skills.rate(a,s.id,s.updated,one,null);
  expect(find('',{work:one})[0]).toMatchObject({helped:1,missed:0,verdict:null});
});
it('supports finished workflows but rejects active or made-up work',()=>{
  const s=skill();
  const run=db.insertRun({projectId:a,status:'failed',objective:'Test',mode:'parallel',operationMode:'balanced',
    acceptanceCriteria:[],maxIterations:1,maxCommRounds:1,timeoutMs:120000,iterationCount:1,commRoundCount:0,
    baselineEstimatedTokens:10,actualContextTokensEst:9,gitSnapshotRef:null,summary:null,error:null,startedAt:now,completedAt:now});
  db.skills.rate(a,s.id,s.updated,run.id,'missed');
  expect(find('',{work:run.id})[0].verdict).toBe('missed');
  const active=db.insertRun({...run,id:undefined,status:'running',completedAt:null});
  expect(()=>db.skills.rate(a,s.id,s.updated,active.id,'helped')).toThrow();
  expect(()=>db.skills.rate(a,s.id,s.updated,'missing','helped')).toThrow();
  expect(()=>db.skills.rate(a,s.id,s.updated,run.id,'bad')).toThrow();
});
it('rejects stale edits, cross-project ratings and non-skill entries',()=>{
  const s=skill(),work=build(),foreign=build(b);
  db.evolve.save(a,{kind:'Note',title:'Note',body:'test',source:''});
  const note=db.evolve.page(a,'Note',0).entries[0];
  expect(()=>db.skills.rate(a,note.id,note.updated,work,'helped')).toThrow();
  expect(()=>db.skills.rate(a,s.id,s.updated,foreign,'helped')).toThrow();
  expect(()=>db.skills.rate(b,s.id,s.updated,foreign,'helped')).toThrow();
  expect(()=>db.skills.rate(a,s.id,'2000-01-01T00:00:00Z',work,'helped')).toThrow();
  expect(()=>db.skills.read(b,s.id)).toThrow();
  expect(()=>find('',{work:foreign})).toThrow();
  expect(find()[0].helped).toBe(0);
});
it('uses ratings to break ties but never promotes an unrelated skill',()=>{
  const good=skill('CSV writer'),bad=skill('CSV encoder'),other=skill('Lighting');
  const work=build();
  db.skills.rate(a,bad.id,bad.updated,work,'missed');
  db.skills.rate(a,good.id,good.updated,work,'helped');
  db.skills.rate(a,other.id,other.updated,work,'helped');
  expect(find('CSV',{suggest:true}).map(s=>s.id)).toEqual([good.id,bad.id]);
});
it('keeps scores out of backups and resets them on edit and deletion',()=>{
  const s=skill(),work=build();
  db.skills.rate(a,s.id,s.updated,work,'helped');
  db.evolve.merge(b,db.evolve.snapshot(a));
  expect(db.skills.find(b,{text:''},guard).items[0].helped).toBe(0);
  db.evolve.save(a,{kind:'Skill',title:s.title,body:'Updated',source:''},s.id);
  expect(find()[0].helped).toBe(0);
  db.evolve.remove(a,s.id);
  expect(find()).toEqual([]);
});
it('redacts before excerpting and never changes the original',()=>{
  const s=skill('Export','X'.repeat(410)+' token=abcdef0123456789');
  expect(find()[0].excerpt).not.toContain('abc');
  expect(find()[0].shortened).toBe(true);
  expect(db.skills.read(a,s.id).body).toContain('abcdef0123456789');
});
it('paginates without duplicates and supports Unicode',()=>{
  for(let i=0;i<12;i++)skill('संगीत '+i);
  const first=find('संगीत'),second=find('संगीत',{offset:10});
  expect(first).toHaveLength(10);
  expect(second).toHaveLength(2);
  expect(new Set([...first,...second].map(s=>s.id)).size).toBe(12);
});
it('shares only approved excerpts, without matching hidden tails or private skills',()=>{
  const s=skill('Fog','Lighting '+ 'x'.repeat(450)+' hiddenKeyword');
  const {title,excerpt,updated}=find()[0];
  skill('Lights','private body');
  expect(()=>db.skills.share(a,s.id,{title,excerpt:'bad',updated},guard)).toThrow();
  expect(db.skills.shared(a,'lighting',guard)).toEqual([]);
  db.skills.share(a,s.id,{title,excerpt,updated},guard);
  expect(db.skills.shared(a,'hiddenKeyword',guard)).toEqual([]);
  expect(db.skills.shared(a,'lights',guard)).toEqual([]);
  expect(db.skills.shared(b,'lighting',guard)).toEqual([]);
  expect(db.skills.shared(a,'lighting',guard)).toEqual([{title,excerpt}]);
  db.evolve.save(a,{title,kind:'Skill',body:'Lighting changed',source:''},s.id);
  expect(db.skills.shared(a,'lighting',guard)).toEqual([]);
});
it('revokes temporary sharing at one hour and on app restart',()=>{
  const s=skill();
  const {title,excerpt,updated}=find()[0];
  const ts=Date.now();
  db.skills.share(a,s.id,{title,excerpt,updated},guard);
  expect(find()[0].sharedUntil).toBeGreaterThan(ts);
  const mock=vi.spyOn(Date,'now').mockReturnValue(ts+3601000);
  try {
    expect(db.skills.shared(a,'expense',guard)).toEqual([]);
    expect(find()[0].sharedUntil).toBeNull();
  } finally { mock.mockRestore(); }
  db.skills.share(a,s.id,{title,excerpt,updated},guard);
  db.close();db=new HelmDB(join(dir,'test.db'));
  expect(db.skills.shared(a,'expense',guard)).toEqual([]);
});
it('can stop every shared skill in one project even when filtered, preserving other projects',()=>{
  for(const project of [a,b]) {
    skill('CSV','Test rows',project);
    skill('World lighting','Test shadows',project);
    for(const {id,title,excerpt,updated} of db.skills.find(project,{text:''},guard).items)
      db.skills.share(project,id,{title,excerpt,updated},guard);
  }
  expect(db.skills.find(a,{text:'missing'},guard).shared).toBe(2);
  db.skills.stopSharing(a);
  expect(db.skills.shared(a,'lighting',guard)).toEqual([]);
  expect(db.skills.find(a,{text:''},guard).shared).toBe(0);
  expect(db.skills.find(b,{text:''},guard).shared).toBe(2);
});
