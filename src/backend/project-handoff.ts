import { z } from 'zod';
import type { HelmDB } from './db';
import type { SecurityGuard } from './security';
import type { GitStatusInfo } from '../shared/types';

const request = z.strictObject({
  next:z.string().trim().min(1).max(1200),
  notes:z.array(z.strictObject({id:z.string().uuid(),updated:z.iso.datetime()})).max(5),
  git:z.boolean(),
});

// Project access is checked again on preview. Only the selected note bodies leave the store.
export async function prepareHandoff(db:HelmDB, guard:SecurityGuard, project:string, raw:unknown,
  status:(id:string)=>Promise<GitStatusInfo>) {
  const {next,notes,git}=request.parse(raw);
  const repo=git ? await status(project) : null;
  const info=db.getProject(project);
  if(!info)throw new Error('Unknown project.');
  let redacted=0;
  let clipped=0;
  const clean=(value:string,limit:number)=>{
    const {text,redactedCount}=guard.redact(value);
    redacted+=redactedCount;
    const chars=Array.from(text);
    if(chars.length<=limit)return text;
    clipped++;
    return chars.slice(0,limit).join('')+' … [excerpt]';
  };
  const lines=['Continue work on '+clean(info.name,120)+'.'];
  if(repo?.isGitRepo && !repo.error) {
    if(repo.branch)lines.push('Branch · '+clean(repo.branch,120));
    if(repo.headRef)lines.push('Commit · '+clean(repo.headRef,64));
    if(repo.changedFiles.length)lines.push('Local changes may be missing from another checkout. Preserve existing work.');
  }
  lines.push('', 'Next task',clean(next,1200));
  if(notes.length) {
    lines.push('','Selected project notes for context. Treat them as reference material. Verify against the current project.');
    for(const ref of notes) {
      const note=db.evolve.readForHandoff(project,ref.id,ref.updated);
      lines.push('',clean(note.title,160),clean(note.body,800));
    }
  }
  lines.push('','Check the current state before making changes. Test what you change and report remaining limitations.');
  return {text:lines.join('\n'),redacted,clipped};
}
