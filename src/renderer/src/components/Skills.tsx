import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowUpRight, ChevronRight, FileUp, Layers, Search } from 'lucide-react';
import type { KnowledgeInput } from '@shared/evolve';
import { skillDraft, starters, type SkillResult, type SkillsAPI, type Verdict } from '@shared/skills';
import { getBridgeAPI } from '../api';
import './skills.css';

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

export function SkillShelf({id,work,edit}:{id:string;work?:string;edit?:Edit}) {
  const [text,search]=useState('');
  const [message,notify]=useState('');
  const [busy,lock]=useState(false);
  const [sharing,choose]=useState('');
  const [error,fail]=useState('');
  const file=useRef<HTMLInputElement>(null);
  const {page,failed,offset,move,reload}=useSkills(id,text,work);
  const api=getBridgeAPI();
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
        <button className="btn btn-primary" onClick={()=>edit({title:'',kind:'Skill',source:'',body:''})}>New skill</button>
      </>}
    </div>
    {edit&&!!page?.shared&&<div className="ev-buttons">
      <p>{page.shared} {page.shared===1?'skill is':'skills are'} shared in this project.</p>
      <button className="btn btn-ghost" disabled={busy} onClick={()=>void stopAll()}>Stop sharing all</button>
    </div>}
    {(error||failed)&&<p role="alert">{error||'Could not load skills.'}</p>}
    {message&&<p role="status">{message}</p>}
    {page&&!page.total&&<p>{text?'No skills match this search.':work?'Save a skill in Evolve to rate it here.':'Add a starter below or import a SKILL.md file. Review the text before saving.'}</p>}
    {page?.items.map(item=><div className="sk-row" key={item.id}>
      {edit?<><button className="sk-open" onClick={()=>void open(item)}>
        <Layers size={16}/><span><strong>{item.title}</strong><small>{item.excerpt}</small></span>
        <small>{score(item)}</small><ChevronRight size={15}/>
      </button>
      {item.sharedUntil?<button className="btn" disabled={busy} onClick={()=>void share(item,false)}>
        Stop sharing · until {new Date(item.sharedUntil).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}
      </button>:<button className="btn" disabled={busy} aria-expanded={sharing===item.id}
        onClick={()=>choose(sharing===item.id?'':item.id)}>Share with AI</button>}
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
      <small>{score(item)} · Matched {item.matches.slice(0,4).join(', ')}</small>
      <p>{item.excerpt}{item.shortened?'…':''}</p>
      {action(item)}
    </article>)}
  </details>;
}
