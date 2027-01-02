import { useEffect, useState } from 'react';
import type { Appearance, Recipe } from '@shared/build';
import type { ExperienceAPI } from '@shared/experience';
import { getBridgeAPI } from '../api';

export function PersonalLook({look,change,template}:{
  look:Appearance; change:(value:Appearance)=>void; template:boolean;
}) {
  const [saved,setSaved]=useState<Appearance|null>();
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    let live=true;
    void getBridgeAPI().personalLook().then(value=>{if(live)setSaved(value);})
      .catch(()=>{if(live)setMessage('Could not read your style.');});
    return ()=>{live=false;};
  },[]);
  async function remember(value:Appearance|null) {
    setBusy(true);
    try {
      setSaved(await getBridgeAPI().rememberLook(value));
      setMessage(value?'Saved on this device.':'Forgot your saved style.');
    } catch { setMessage('Could not update your style.'); }
    finally { setBusy(false); }
  }
  return <details className="bm-memory">
    <summary>My style</summary>
    <p>Remember one look across projects on this device. Names and app content stay out.</p>
    {saved&&<p>{saved.font} · {saved.density} · {saved.radius}px · {saved.accent}</p>}
    <div className="bm-row">
      {saved&&<button className="btn" disabled={busy} onClick={()=>{
        change({...saved,title:look.title,dark:template?saved.dark:undefined});
        setMessage('Previewing your style. Save a version to apply it.');
      }}>Try style</button>}
      <button className="btn" disabled={busy || saved===undefined} onClick={()=>void remember({...look,title:''})}>
        {saved?'Replace style':'Remember style'}</button>
      {saved&&<button className="bm-link" disabled={busy} onClick={()=>void remember(null)}>Forget</button>}
    </div>
    {message&&<p role="status">{message}</p>}
  </details>;
}

type Lessons = Awaited<ReturnType<ExperienceAPI['projectLessons']>>;
export function BuildLessons({id,topic}:{id:string;topic:Recipe|'custom'}) {
  const [lessons,setLessons]=useState<Lessons>();
  const [error,setError]=useState(false);
  async function read() {
    setError(false);
    try {setLessons(await getBridgeAPI().projectLessons(id,topic));}
    catch {setError(true);}
  }
  return <details className="bm-memory" onToggle={e=>{if(e.currentTarget.open)void read();}}>
    <summary>Past lessons for {topic==='custom'?'custom apps':topic}</summary>
    {error?<p role="alert">Could not read this library.</p>:!lessons?<p>Loading…</p>:!lessons.length?
      <p>No matching reviews in this project. Save a lesson in More → Evolve.</p>:<>
        <p>Only you see these excerpts. They stay out of your prompt.</p>
        {lessons.map(lesson=><article key={lesson.id}><strong>{lesson.title}</strong><p>{lesson.excerpt}</p></article>)}
      </>}
  </details>;
}
