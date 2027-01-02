import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowUpRight, ChevronRight, FileUp, GitBranch, History, Layers, Search, Trash2 } from 'lucide-react';
import type { KnowledgeInput } from '@shared/evolve';
import { verificationLabel, type ForgeDraft, type ForgeDraftSummary } from '@shared/forge';
import { skillDraft, starters, type SkillResult, type SkillsAPI, type Verdict } from '@shared/skills';
import { getBridgeAPI } from '../api';
import './skills.css';
import './forge.css';

type Page = Awaited<ReturnType<SkillsAPI['findSkills']>>;
type Edit = (draft:KnowledgeInput,key?:string)=>void;

function useSkills(id:string,text:string,work?:string,suggest=false) {
  const [offset,move]=useState(0);
  const [revision,refresh]=useState(0);
  const [page,set]=useState<Page>();
  const [failed,fail]=useState(false);
  useEffect(()=>{
    let live=true;
    set(undefined); fail(false);
    if(suggest&&!text.trim())return;
    const timer=setTimeout(()=>{
      void getBridgeAPI().findSkills(id,{text,offset,work,suggest}).then(result=>{
        if(live)set(result);
      }).catch(()=>{if(live)fail(true);});
    },suggest?320:text?160:0);
    return ()=>{live=false;clearTimeout(timer);};
  },[id,text,offset,revision,work,suggest]);
  return {page,failed,offset,move,reload:()=>refresh(v=>v+1)};
}

function score(s:SkillResult) {
  return s.helped+s.missed ? s.helped+' helped · '+s.missed+' missed' : 'No ratings yet';
}

export function SkillShelf({id,work,edit,onForge,onHistory}:{
  id:string; work?:string; edit?:Edit; onForge?:(draft:ForgeDraft|null)=>void; onHistory?:(skillId:string)=>void;
}) {
  const [text,search]=useState('');
  const [message,notify]=useState('');
  const [busy,lock]=useState(false);
  const [sharing,choose]=useState('');
  const [error,fail]=useState('');
  const [drafts,setDrafts]=useState<ForgeDraftSummary[]>([]);
  const [confirmDiscard,setConfirmDiscard]=useState('');
  const file=useRef<HTMLInputElement>(null);
  const {page,failed,offset,move,reload}=useSkills(id,text,work);
  const api=getBridgeAPI();
  async function loadDrafts() {
    if(!onForge)return;
    try { setDrafts(await api.forgeDrafts(id)); } catch { /* ignore */ }
  }
  useEffect(()=>{ void loadDrafts(); },[id,onForge]);
  async function openDraft(draftId:string) {
    if(!onForge)return;
    lock(true);fail('');
    try { onForge(await api.openForgeDraft(id,draftId)); }
    catch(err){ fail(err instanceof Error?err.message:'Could not open draft.'); void loadDrafts(); }
    finally { lock(false); }
  }
  async function discardDraft(draftId:string) {
    if(confirmDiscard!==draftId){setConfirmDiscard(draftId);return;}
    lock(true);fail('');notify('');
    try {
      await api.discardForgeDraft(id,draftId);
      setConfirmDiscard('');
      notify('Draft discarded.');
      await loadDrafts();
      reload();
    } catch { fail('Could not discard this draft.'); }
    finally { lock(false); }
  }
  async function reviseSkill(skillId:string) {
    if(!onForge)return;
    lock(true);fail('');
    try { onForge(await api.startForgeFromEntry(id,skillId)); }
    catch(err){ fail(err instanceof Error?err.message:'Could not start revision.'); }
    finally { lock(false); }
  }
  async function stopAll() {
    lock(true);fail('');notify('');
    try { await api.stopSkillSharing(id);notify('Skill sharing stopped for this project.'); }
    catch { fail('Could not stop sharing. Close Helm to end this session.'); }
    finally { choose('');lock(false);reload(); }
  }
  async function share(item:SkillResult,enabled:boolean) {
    lock(true);fail('');notify('');
    const {id:key,title,excerpt,updated}=item;
    try {
      await api.shareSkill(id,key,enabled?{title,excerpt,updated}:null);
      if(!enabled)notify('Sharing stopped.');
    } catch { fail('This preview is unavailable. Check the saved skill and try again.'); }
    finally { choose('');lock(false);reload(); }
  }
  async function rate(item:SkillResult,value:Verdict|null) {
    if(!work||busy)return;
    lock(true); fail(''); notify('');
    try {
      await api.rateSkill(id,item.id,item.updated,work,value);
      notify((value==='helped'?'Helped':value==='missed'?'Missed':'Rating removed')+' · '+item.title);
    } catch { fail('Could not save this rating. Check the skill and try again.'); }
    finally {reload();lock(false);}
  }
  async function open(item:SkillResult) {
    if(!edit)return;
    try {
      const {title,body,source,kind}=await api.readSkill(id,item.id);
      edit({title,body,source,kind},item.id);
    } catch { fail('Could not open this skill.');reload(); }
  }
  async function read(input:File) {
    if(!edit)return;
    fail('');lock(true);
    try {
      if(input.size>256000)throw new Error('Choose a smaller Markdown file.');
      const content=new TextDecoder('utf-8',{fatal:true}).decode(await input.arrayBuffer());
      edit(skillDraft(input.name,content));
    } catch(err){fail(err instanceof Error?err.message:'Could not read the file.');}
    finally { lock(false); }
  }
  useEffect(()=>{
    const next=page?.nextExpiry;
    if(!next)return;
    const timer=setTimeout(reload,Math.max(0,next-Date.now()+50));
    return ()=>clearTimeout(timer);
  },[page]);
  return <div className="sk-shelf">
    {work?<p>Rate only skills you used on this work. Changes save immediately on this device.</p>:
      <p>Save techniques here to get suggestions in Build and Hand off. Ratings stay on this device.</p>}
    <div className="sk-toolbar">
      <label className="ev-search"><Search size={16}/><input type="search" maxLength={256} aria-label="Search skills"
        value={text} placeholder="Find a skill" onChange={e=>{search(e.target.value);move(0);}}/></label>
      {edit&&<>
        <input ref={file} type="file" hidden accept=".md" onChange={e=>{
          const input=e.target.files?.[0]; e.target.value=''; if(input)void read(input);
        }}/>
        <button className="btn" disabled={busy} onClick={()=>file.current?.click()}><FileUp size={15}/> Import Markdown</button>
        {onForge&&<button className="btn btn-primary" disabled={busy} onClick={()=>onForge(null)}>New draft</button>}
        <button className={onForge?'btn':'btn btn-primary'} onClick={()=>edit({title:'',kind:'Skill',source:'',body:''})}>Quick skill</button>
      </>}
    </div>
    {edit&&onForge&&drafts.length>0&&<div className="fg-drafts">
      <div className="fg-drafts-head">
        <strong>Private drafts · {drafts.length}</strong>
        <small>Hidden from Build, Hand off and AI lookups until approved</small>
      </div>
      {drafts.map(d=><div className="fg-draft-row" key={d.id}>
        <div className="fg-draft-meta">
          <strong>{d.title}</strong>
          <small>
            {d.skillId?`Pending revision (base v${d.baseVersion??'?'})`:'New skill draft'} · {d.sourceType}
            {d.errorCount?` · ${d.errorCount} to fix`:d.warningCount?` · ${d.warningCount} warning${d.warningCount===1?'':'s'}`:''}
          </small>
        </div>
        <div className="fg-row-actions">
          <button className="btn" disabled={busy} onClick={()=>void openDraft(d.id)}>Open draft</button>
          <button className="btn btn-ghost" disabled={busy} aria-label={`Discard ${d.title}`} onClick={()=>void discardDraft(d.id)}>
            {confirmDiscard===d.id?'Confirm discard':<Trash2 size={14}/>}
          </button>
        </div>
      </div>)}
    </div>}
    {edit&&!!page?.shared&&<div className="ev-buttons">
      <p>{page.shared} {page.shared===1?'skill is':'skills are'} shared in this project.</p>
      <button className="btn btn-ghost" disabled={busy} onClick={()=>void stopAll()}>Stop sharing all</button>
    </div>}
    {(error||failed)&&<p role="alert">{error||'Could not load skills.'}</p>}
    {message&&<p role="status">{message}</p>}
    {page&&!page.total&&<p>{text?'No skills match this search.':work?'Save a skill in Evolve to rate it here.':'Add a starter below or import a SKILL.md file. Review the text before saving.'}</p>}
    {page?.items.map(item=><div className="sk-row" key={item.id}>
      {edit?<><button className="sk-open" onClick={()=>void open(item)}>
        <Layers size={16}/><span><strong>{item.title}</strong><small>{item.excerpt}</small>
          {(item.version||item.verificationState||item.hasPendingDraft||item.limitation)&&<div className="fg-skill-meta">
            {item.version&&<span className="fg-badge">v{item.version}</span>}
            {item.verificationState&&<span className="fg-badge">{verificationLabel(item.verificationState)}</span>}
            {item.hasPendingDraft&&<span className="fg-badge fg-warn">Pending revision</span>}
            {item.limitation&&<span className="fg-badge">{item.limitation}</span>}
          </div>}
        </span>
        <small>{score(item)}</small><ChevronRight size={15}/>
      </button>
      <div className="fg-row-actions">
        {onForge&&<button className="btn" disabled={busy} onClick={()=>void reviseSkill(item.id)}><GitBranch size={13}/> Revise</button>}
        {onHistory&&<button className="btn" disabled={busy} onClick={()=>onHistory(item.id)}><History size={13}/> History</button>}
        {item.sharedUntil?<button className="btn" disabled={busy} onClick={()=>void share(item,false)}>
          Stop sharing · until {new Date(item.sharedUntil).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}
        </button>:<button className="btn" disabled={busy} aria-expanded={sharing===item.id}
          onClick={()=>choose(sharing===item.id?'':item.id)}>Share with AI</button>}
      </div>
      {sharing===item.id&&!item.sharedUntil&&<div className="sk-preview">
        <strong>{item.title}</strong>
        <p>{item.excerpt}</p>
        <p>Any connected assistant with project access can ask for this title and {item.shortened?'shortened ':''}text for one hour while Helm is open. Check for private details. Stopping sharing prevents future reads.</p>
        <div className="ev-buttons">
          <button className="btn btn-primary" disabled={busy} onClick={()=>void share(item,true)}>Share for 1 hour</button>
          <button className="btn btn-ghost" disabled={busy} onClick={()=>choose('')}>Cancel</button>
        </div>
      </div>}
      </>:<>
        <details><summary>{item.title} <small>{score(item)}</small></summary><p>{item.excerpt}{item.shortened?'…':''}</p></details>
        <div className="ev-buttons">
          {(['helped','missed'] as const).map(v=><button key={v} className="btn" aria-pressed={item.verdict===v}
            disabled={busy} onClick={()=>void rate(item,v)}>{v==='helped'?'Helped':'Missed'}</button>)}
          {item.verdict&&<button className="btn btn-ghost" disabled={busy} onClick={()=>void rate(item,null)}>Undo</button>}
        </div>
      </>}
    </div>)}
    {page&&page.total>10&&<div className="ev-pager">
      <button className="btn" disabled={!offset} onClick={()=>move(offset-10)}>Previous</button>
      {offset+1}–{offset+page.items.length} of {page.total}
      <button className="btn" disabled={offset+10>=page.total} onClick={()=>move(offset+10)}>Next</button>
    </div>}
    {edit&&!text&&<section className="sk-starters">
      <h2>Starter skills</h2><p>Choose one to review and adapt for this project.</p>
      <div>{starters.map(item=><button key={item.title} onClick={()=>edit(item)}>{item.title}<ArrowUpRight size={15}/></button>)}</div>
    </section>}
  </div>;
}

export function SkillRatings({id,work}:{id:string;work:string}) {
  const [opened,set]=useState(false);
  return <details className="sk-details" onToggle={e=>set(e.currentTarget.open)}>
    <summary>Rate skills used</summary>
    {opened&&<SkillShelf id={id} work={work}/>}
  </details>;
}

export function SkillMatches({id,text,action}:{id:string;text:string;action:(item:SkillResult)=>ReactNode}) {
  const {page}=useSkills(id,text,undefined,true);
  if(!page?.items.length)return null;
  return <details className="sk-details sk-matches">
    <summary>{page.items.length} matching {page.items.length===1?'skill':'skills'} from Evolve</summary>
    {page.items.map(item=><article key={item.id}>
      <strong>{item.title}</strong>
      <small>{item.version?`v${item.version} · `:''}{score(item)} · Matched {item.matches.slice(0,4).join(', ')}{item.verificationState?` · ${verificationLabel(item.verificationState)}`:''}{item.limitation?` · ${item.limitation}`:''}</small>
      <p>{item.excerpt}{item.shortened?'…':''}</p>
      {action(item)}
    </article>)}
  </details>;
}
