import { SkillRatings } from './Skills';
import { useEffect, useState } from 'react';
import { ArrowRight, ClipboardCheck, Layers } from 'lucide-react';
import { draftLesson, type ProjectReview } from '@shared/experience';
import type { KnowledgeInput } from '@shared/evolve';
import type { ForgeDraft } from '@shared/forge';
import { getBridgeAPI } from '../api';

export function ProjectReviewPanel({id,initial,preview,onForge}:{
  id:string; initial?:string; preview:(draft:KnowledgeInput)=>void; onForge?:(draft:ForgeDraft)=>void;
}) {
  const [reviews,setReviews]=useState<ProjectReview[]>();
  const [error,setError]=useState(false);
  const [forgeError,setForgeError]=useState('');
  const [forging,setForging]=useState(false);
  const [selected,select]=useState(initial ?? '');
  const [drafts,setDrafts]=useState<Record<string,{keep:string;change:string;include:boolean}>>({});
  useEffect(()=>{
    let live=true;
    void getBridgeAPI().projectReviews(id).then(items=>{
      if(live) setReviews(items);
    }).catch(()=>{if(live)setError(true);});
    return ()=>{live=false;};
  },[id]);

  if(error)return <p role="alert">Could not load recent project activity. Reopen the review to retry.</p>;
  if(!reviews)return <p>Reading recent activity…</p>;
  if(!reviews.length)return <div className="ev-empty"><ClipboardCheck size={28}/>
    <h2>No work to review yet</h2><p>Save an app or finish a workflow to start a review.</p></div>;
  const current=selected ? reviews.find(r=>r.id===selected) : reviews[0];
  const draft=current && drafts[current.id] || {keep:'',change:'',include:true};
  function update(patch:Partial<typeof draft>) {
    if(current)setDrafts({...drafts,[current.id]:{...draft,...patch}});
  }
  return <div className="ev-form">
    <label>Recent work
      <select className="select" value={current?.id??''} onChange={e=>select(e.target.value)}>
        {!current&&<option value="" disabled>Choose a recent version</option>}
        {reviews.map(r=><option key={r.id} value={r.id}>{r.label} · {new Date(r.date).toLocaleString()}</option>)}
      </select>
    </label>
    {current ? <>
      <div className="ev-evidence">
        <strong>What Helm recorded</strong>
        {current.evidence.map((line,index)=><p key={index}>{line}</p>)}
        <label><input type="checkbox" checked={draft.include} onChange={e=>update({include:e.target.checked})}/>Include these details in the note</label>
      </div>
      {!current.id.startsWith('attempt-')&&<SkillRatings key={current.id} id={id} work={current.id}/>}
      <p>{current.suggestion}</p>
      <div className="ev-learnings">
        <label>What worked?<textarea className="input" rows={4} maxLength={4000} placeholder="Keep doing this…" value={draft.keep} onChange={e=>update({keep:e.target.value})}/></label>
        <label>What would you change?<textarea className="input" rows={4} maxLength={4000} placeholder="Next time, try…" value={draft.change} onChange={e=>update({change:e.target.value})}/></label>
      </div>
      <div className="ev-buttons">
        <button className="btn btn-primary" disabled={!draft.keep.trim()&&!draft.change.trim()}
          onClick={()=>preview(draftLesson(current,draft.keep,draft.change,draft.include))}>Review note <ArrowRight size={14}/></button>
        {onForge&&<button className="btn" disabled={forging||(!draft.keep.trim()&&!draft.change.trim())}
          onClick={()=>{
            setForging(true);setForgeError('');
            void getBridgeAPI().startForgeFromReview(id,current.id,draft.keep,draft.change,draft.include)
              .then(onForge)
              .catch(err=>setForgeError(String(err instanceof Error?err.message:err).replace(/^.*?Error: /,'')))
              .finally(()=>setForging(false));
          }}><Layers size={14}/> Turn into skill</button>}
        <p>You can edit it before saving. No AI calls.</p>
      </div>
      {forgeError&&<p role="alert">{forgeError}</p>}
    </> : <p>This version is outside the recent history. Choose a different version above.</p>}
  </div>;
}
