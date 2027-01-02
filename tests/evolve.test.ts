import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HelmDB } from '../src/backend/db';
import { saveBackup, readBackup, runDaily } from '../src/backend/evolve-backup';

const note = {kind:'Skill',title:'Window lighting',body:'Use indirect light for the corridor.',source:'Test scene'} as const;
const pass = 'portable test passphrase';
let db: HelmDB;
let dir: string;
function project(name: string) {
  return db.insertProject({name, workspacePath:join(dir,name), operationMode:'balanced',
    defaultWorkflowMode:'sequential',budgetTokens:1000,budgetUsd:0,testCommand:''}).id;
}
describe('Evolve library',()=>{
  beforeEach(()=>{
    dir = mkdtempSync(join(tmpdir(),'helm-library-'));
    db = new HelmDB(join(dir,'helm.db'));
  });
  afterEach(()=>{db.close();rmSync(dir,{recursive:true,force:true});});

  it('isolates project knowledge, updates the index and survives a restart',()=>{
    const a=project('a'), b=project('b');
    db.evolve.save(a,note);
    expect(db.evolve.page(b,'',0).matches).toBe(0);
    const page = db.evolve.page(a,'indirect "lighting"',0);
    expect(page.matches).toBe(1);
    const id = page.entries[0].id;
    expect(()=>db.evolve.save(b,note,id)).toThrow();
    db.evolve.remove(b,id);
    expect(()=>db.evolve.save(a,note)).toThrow(/already saved/);
    expect(()=>db.evolve.save(a,{...note,title:'  '})).toThrow();
    expect(()=>db.evolve.save(a,{...note,body:'a'.repeat(64001)})).toThrow();
    db.evolve.save(a,{...note,body:'Use shadows'},id);
    db.close();
    db = new HelmDB(join(dir,'helm.db'));
    expect(db.evolve.page(a,'shadows',0).matches).toBe(1);
    expect(db.evolve.page(a,'indirect',0).matches).toBe(0);
    db.evolve.remove(a,id);
    expect(db.evolve.page(a,'shadows',0).total).toBe(0);
    db.evolve.save(a,note);
    db.deleteProject(a);
    expect(()=>db.evolve.page(a,'',0)).toThrow();
  });

  it('paginates, handles punctuation and rolls back incomplete merges',()=>{
    const a=project('a');
    for (let i=0;i<24;i++) db.evolve.save(a,{...note,title:'Scene '+i});
    expect(db.evolve.page(a,'scene',20).entries.length).toBe(4);
    expect(db.evolve.page(a,'* () " +',0).matches).toBe(0);
    const b=project('b');
    const bad=db.evolve.snapshot(a);
    bad.entries[4].source=null as unknown as string;
    expect(()=>db.evolve.merge(b,bad)).toThrow();
    expect(db.evolve.page(b,'',0).total).toBe(0);
  });

  it('exports only the chosen project, verifies integrity and merges without overwriting edits',async()=>{
    const a=project('A');
    db.evolve.save(a,note);
    db.evolve.save(project('B'),{...note,body:'Private project B'});
    await expect(saveBackup(db.evolve,a,dir,'short')).rejects.toThrow();
    const file=join(dir,await saveBackup(db.evolve,a,dir,pass));
    expect(db.evolve.page(a,'',0).dirty).toBe(false);
    const raw=readFileSync(file);
    expect(raw.includes(Buffer.from(note.title))).toBe(false);
    expect(raw.includes(Buffer.from(pass))).toBe(false);
    const backup=await readBackup(file,pass);
    expect(backup.entries).toEqual([{...note,updated:expect.any(String)}]);
    await expect(readBackup(file,pass+'!')).rejects.toThrow(/Incorrect/);
    raw[raw.length-1]^=1;
    writeFileSync(file,raw);
    await expect(readBackup(file,pass)).rejects.toThrow(/damaged/);
    writeFileSync(file,raw.subarray(0,20));
    await expect(readBackup(file,pass)).rejects.toThrow();
    db.close();
    db=new HelmDB(join(dir,'fresh.db'));
    const fresh=project('Restored');
    db.evolve.save(fresh,{...note,body:'Edited locally'});
    expect(db.evolve.merge(fresh,backup)).toBe(1);
    expect(db.evolve.merge(fresh,backup)).toBe(0);
    expect(db.evolve.page(fresh,'',0).total).toBe(2);
    expect(db.evolve.page(fresh,'edited',0).matches).toBe(1);
  });

  it('backs up changed projects on schedule, retries failures and respects disable',async()=>{
    const id=project('Daily');
    db.evolve.save(id,note);
    const first=saveBackup(db.evolve,id,dir,pass,'sealed');
    db.evolve.save(id,{...note,body:'Changed during backup'});
    await first;
    expect(db.evolve.page(id,'',0).dirty).toBe(true);
    const files=()=>readdirSync(dir).filter(f=>f.endsWith('.helmevolve'));
    const later=Date.now()+86401000;
    await runDaily(db.evolve,()=>pass);
    expect(files()).toHaveLength(1);
    await runDaily(db.evolve,()=>{throw new Error('locked');},later);
    expect(db.evolve.page(id,'',0).backupError).toBeTruthy();
    await runDaily(db.evolve,s=>s==='sealed'?pass:'',later);
    expect(db.evolve.page(id,'',0).backupError).toBeNull();
    expect(files()).toHaveLength(2);
    expect(db.evolve.due(new Date(later).toISOString())).toEqual([]);
    db.evolve.save(id,{...note,body:'One more change'});
    db.evolve.disable(id);
    await runDaily(db.evolve,()=>pass,later);
    expect(files()).toHaveLength(2);
    expect(db.evolve.settings(id).secret).toBeNull();
  });
});
