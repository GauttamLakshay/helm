import { prepareHandoff } from '../src/backend/project-handoff';
import { SecurityGuard } from '../src/backend/security';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HelmDB } from '../src/backend/db';
import { defaultLook, type AppBuild } from '../src/shared/build';
import { draftLesson } from '../src/shared/experience';

let db:HelmDB, dir:string, a:string, b:string;
const now='2026-11-15T12:00:00.000Z';
function build(patch:Partial<AppBuild>={}) {
  const result:AppBuild={id:crypto.randomUUID(),folder:'private-directory',title:'Ledger',
    recipe:'expenses',createdAt:now,engine:'Offline',calls:0,checks:['Opened','Added item'],
    tasks:[{label:'Export CSV',done:false}],digest:'abc',...patch};
  db.saveAppBuild(a,result,'private HTML');
  return result;
}
beforeEach(()=>{
  dir=mkdtempSync(join(tmpdir(),'helm-experience-'));
  db=new HelmDB(join(dir,'test.db'));
  const project=(name:string)=>db.insertProject({name,workspacePath:join(dir,name),operationMode:'balanced',
    defaultWorkflowMode:'sequential',budgetTokens:100,budgetUsd:0,testCommand:''}).id;
  a=project('A'); b=project('B');
});
afterEach(()=>{db.close();rmSync(dir,{recursive:true,force:true});});

it('distinguishes verified checks from manual tasks, repair calls and visual edits',()=>{
  const base=build({design:defaultLook});
  const changed=build({parent:base.id,origin:'edit',design:{...defaultLook,radius:9,title:'private-title'}});
  const repaired=build({calls:2,recipe:undefined});
  db.checkFeature(changed.id,0,true);
  const reviews=db.experience.reviews(db,a);
  expect(reviews.find(r=>r.id===base.id)?.evidence).toContain('Still to try · Export CSV');
  const edit=reviews.find(r=>r.id===changed.id)!;
  expect(edit.evidence.join(' ')).toMatch(/1 of 1 marked done/);
  expect(edit.evidence.join(' ')).toMatch(/radius 16 → 9/);
  expect(reviews.find(r=>r.id===repaired.id)?.suggestion).toContain('repair');
  expect(JSON.stringify(reviews)).not.toContain('private');
  expect(db.experience.reviews(db,b)).toEqual([]);
  expect(db.evolve.page(a,'',0).total).toBe(0);
});

it('only recalls saved lessons from the same project and topic, including edits and deletion',()=>{
  build();
  const review=db.experience.reviews(db,a)[0];
  const lesson=draftLesson(review,'Keep totals visible','Check currency',false);
  expect(lesson.body).not.toContain('Recorded evidence');
  expect(draftLesson(review,'','Test next time',true).body).toContain('Opened');
  expect(db.experience.lessons(a,'expenses')).toEqual([]);
  db.evolve.save(a,lesson);
  expect(db.experience.lessons(b,'expenses')).toEqual([]);
  expect(db.experience.lessons(a,'tasks')).toEqual([]);
  const first=db.experience.lessons(a,'expenses')[0];
  expect(first.excerpt).toContain('Keep totals visible');
  db.evolve.save(a,{...lesson,body:'X'.repeat(800)},first.id);
  expect(db.experience.lessons(a,'expenses')[0].excerpt).toBe('X'.repeat(500));
  db.evolve.remove(a,first.id);
  expect(db.experience.lessons(a,'expenses')).toEqual([]);
});

it('retains a single validated personal look without the title or project fields',()=>{
  expect(db.experience.look()).toBeNull();
  const input={...defaultLook,title:'Project secret',body:'private',radius:6};
  db.experience.remember(input);
  db.close();
  db=new HelmDB(join(dir,'test.db'));
  expect(db.experience.look()).toEqual({...defaultLook,radius:6});
  expect(()=>db.experience.remember({...defaultLook,accent:'invalid'})).toThrow();
  expect(db.evolve.snapshot(a).entries).toHaveLength(0);
  db.experience.remember(null);
  expect(db.experience.look()).toBeNull();
});

it('summarizes failed work without copying raw prompts, logs, errors or invented token counts',()=>{
  db.setBuildJournal(a,{step:'Failed',engine:'Local',at:now,prompt:'secret prompt',error:'secret error'});
  const run=db.insertRun({projectId:a,status:'failed',objective:'secret task',mode:'parallel',operationMode:'balanced',
    acceptanceCriteria:[],maxIterations:1,maxCommRounds:1,timeoutMs:120000,iterationCount:1,commRoundCount:0,
    baselineEstimatedTokens:10,actualContextTokensEst:9,gitSnapshotRef:null,summary:null,error:null,startedAt:now,completedAt:now});
  db.insertTask({runId:run.id,projectId:a,title:'secret',description:'secret',agentId:'w',dependsOn:[],status:'failed',
    priority:0,attempts:2,maxRetries:1,targetFiles:[],outputSummary:'secret',streamText:'secret',handoff:null,
    fingerprint:null,reusedFromTaskId:null,testResult:{command:'secret',passed:false,exitCode:1,summary:'secret',
      outputTail:'secret',durationMs:1,executedAt:now},sessionId:null,worktreePath:null,branchName:null,error:'secret',
    startedAt:now,completedAt:now});
  const record = {projectId:a,runId:run.id,taskId:null,agentId:'w',providerId:'relay' as const,
    model:'model',inputTokens:12,outputTokens:5,cachedInputTokens:null,cacheWriteTokens:null,reasoningTokens:null,
    contextTokensEst:10,reportedCostUsd:null,estimatedCostUsd:null,costSource:'unavailable' as const,usageAvailable:true,simulated:false};
  db.insertUsage(record);
  expect(JSON.stringify(db.experience.reviews(db,a))).toContain('12 input / 5 output tokens');
  db.insertUsage({...record,inputTokens:null,usageAvailable:false});
  db.insertUsage({...record,model:'demo',simulated:true});
  const result=JSON.stringify(db.experience.reviews(db,a));
  expect(result).toContain('Retries · 1');
  expect(result).toContain('0 passed, 1 failed');
  expect(result).toContain('token totals unavailable');
  expect(result).toContain('simulated');
  expect(result).toContain('Failed build');
  expect(result).not.toContain('secret');
  expect(db.experience.reviews(db,b)).toEqual([]);
});

it('keeps a handoff limited to selected, current project entries and filters secrets before clipping',async()=>{
  const guard=new SecurityGuard();
  db.evolve.save(a,{kind:'Skill',title:'Lighting',body:'X'.repeat(795)+' password=private-value',source:'private-source'});
  db.evolve.save(a,{kind:'Note',title:'Unselected',body:'private text',source:''});
  const {id,updated}=db.evolve.page(a,'lighting',0).entries[0];
  const request={notes:[{id,updated}],next:'Work on level one. token=abcdef0123456789',git:true};
  const status=async()=>({isGitRepo:true,branch:'feature',headRef:'abc',changedFiles:[],worktrees:[],conflicts:[]});
  const result=await prepareHandoff(db,guard,a,request,status);
  expect(result.text).toContain('Lighting');
  expect(result.text).toContain('feature');
  expect(result.text).not.toMatch(/private|abcdef0123456789|Unselected/);
  expect(result.redacted).toBe(2);
  expect(result.clipped).toBe(1);
  await expect(prepareHandoff(db,guard,b,request,status)).rejects.toThrow(/changed/);
  db.evolve.remove(a,id);
  await expect(prepareHandoff(db,guard,a,request,status)).rejects.toThrow(/changed/);
});

it('supports a task-only handoff and refuses over-broad selection',async()=>{
  const request={notes:[],next:'Test offline',git:false};
  const forbidden=async():Promise<never>=>{throw Error('Git not requested');};
  const guard=new SecurityGuard();
  const result=await prepareHandoff(db,guard,a,request,forbidden);
  expect(result.text).toContain('Test offline');
  expect(result.text).not.toContain('Commit');
  const notes=Array.from({length:6},()=>({id:crypto.randomUUID(),updated:now}));
  await expect(prepareHandoff(db,guard,a,{...request,notes},forbidden)).rejects.toThrow();
});
