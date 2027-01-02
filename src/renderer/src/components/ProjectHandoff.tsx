import { SkillMatches } from './Skills';
import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Copy } from 'lucide-react';
import type { ExperienceAPI } from '@shared/experience';
import type { LibraryPage } from '@shared/evolve';
import { getBridgeAPI } from '../api';

type Preview = Awaited<ReturnType<ExperienceAPI['prepareHandoff']>>;
type Selected = {id:string;title:string;updated:string};

export function ProjectHandoff({id}:{id:string}) {
  const [next,setNext]=useState('');
  const [git,setGit]=useState(true);
  const [selected,setSelected]=useState<Selected[]>([]);
  const [query,search]=useState('');
  const [offset,move]=useState(0);
  const [page,load]=useState<LibraryPage>();
  const [preview,show]=useState<Preview>();
  const [busy,setBusy]=useState(false);
  const [message,notify]=useState('');
  const area=useRef<HTMLTextAreaElement>(null);

  useEffect(()=>{
    let live=true;
    const timer=setTimeout(()=>{
      void getBridgeAPI().library(id,query,offset).then(result=>{
        if(live)load(result);
      }).catch(()=>{if(live)notify('Could not read this library.');});
    },120);
    return ()=>{live=false;clearTimeout(timer);};
  },[id,query,offset]);

  async function prepare() {
    notify('');
    setBusy(true);
    try {
      const notes=selected.map(({id,updated})=>({id,updated}));
      show(await getBridgeAPI().prepareHandoff(id,{next,git,notes}));
    } catch { notify('Could not prepare the prompt. Reopen Hand off and check that the selected notes still exist.'); }
    finally { setBusy(false); }
  }

  async function copy() {
    if(!preview)return;
    try { await navigator.clipboard.writeText(preview.text); notify('Copied. Paste this into your next conversation.'); }
    catch { area.current?.select(); notify('Copy the selected text with your keyboard.'); }
  }

  if(preview)return <div className="ev-form">
    <p>Review before sharing. Helm hasn’t sent this to an assistant. Check for sensitive information the filter may have missed.</p>
    <textarea className="input mono" ref={area} aria-label="Handoff preview" readOnly value={preview.text} rows={13}/>
    <p>{preview.text.length.toLocaleString()} characters · {preview.redacted} redactions · {preview.clipped} shortened fields</p>
    <div className="ev-buttons">
      <button className="btn btn-primary" onClick={()=>void copy()}><Copy size={14}/>Copy prompt</button>
      <button className="btn" onClick={()=>{notify('');show(undefined);}}>Edit selection</button>
      <p role="status">{message}</p>
    </div>
  </div>;

  return <div className="ev-form">
    <p>Prepare a prompt for a new session. Your project files and conversation history stay on this device.</p>
    <label>Next task<textarea className="input" rows={3} maxLength={1200}
      placeholder="What should the next assistant do?" value={next} onChange={e=>setNext(e.target.value)}/></label>
    <label className="ev-tick"><input type="checkbox" checked={git} onChange={e=>setGit(e.target.checked)}/>Include branch and commit when available</label>
    <SkillMatches id={id} text={next} action={item=>{
      const picked=selected.some(s=>s.id===item.id);
      return <button className="btn" aria-pressed={picked} disabled={busy||(!picked&&selected.length>=5)}
        onClick={()=>setSelected(picked?selected.filter(s=>s.id!==item.id):[...selected,{id:item.id,updated:item.updated,title:item.title}])}>
        {picked?'Remove from handoff':'Include in handoff'}</button>;
    }}/>
    {!!page?.total && <div className="ev-pick">
      <div className="ev-head"><strong>Optional notes · {selected.length}/5</strong>
        <input type="search" className="input" placeholder="Find a note" aria-label="Find a note" maxLength={256}
          value={query} onChange={e=>{move(0);search(e.target.value);}}/></div>
      <div className="ev-picker">
        {page.entries.map(({id,title,updated,kind})=>{
          const picked=selected.some(s=>s.id===id);
          return <label className="ev-tick" key={id}><input type="checkbox" checked={picked} disabled={!picked&&selected.length>=5}
            onChange={()=>setSelected(picked?selected.filter(s=>s.id!==id):[...selected,{id,title,updated}])}/>
            <span>{title}</span><small>{kind}</small></label>;
        })}
        {!page.matches&&<p>No matching entries.</p>}
      </div>
      {page.matches>20 && <div className="ev-pager">
        <button className="btn" disabled={offset===0} onClick={()=>move(offset-20)}>Previous</button>
        <button className="btn" disabled={offset+20>=page.matches} onClick={()=>move(offset+20)}>Next</button>
      </div>}
    </div>}
    {!!selected.length&&<p>Selected · {selected.map(s=>s.title).join(' · ')}</p>}
    <div className="ev-buttons">
      <button className="btn btn-primary" disabled={!next.trim()||busy} onClick={()=>void prepare()}>Preview prompt <ArrowRight size={14}/></button>
      {selected.length>0&&<button className="btn btn-ghost" onClick={()=>setSelected([])}>Clear notes</button>}
      <p role="status">{message || 'Built locally. No AI calls.'}</p>
    </div>
  </div>;
}
