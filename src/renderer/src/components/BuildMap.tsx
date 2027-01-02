import React,{useEffect,useState} from 'react';
import {Check, Circle, LoaderCircle, Workflow, X} from 'lucide-react';
import type { BuildState,AppBuild } from '@shared/build';
import {getBridgeAPI} from '../api';
import './build.css';

export function BuildMap({state,build}:{state:BuildState;build?:AppBuild}){
  const tasks=['Prepare','Generate','Check','Save'];
  const active=state.step==='Repairing'?1:['Preparing','Generating','Checking','Saving'].indexOf(state.step??'');
  const complete=active<0 && !!build;
  const [error,setError]=useState('');
  return <div className="build-map">
    <div className="bm-line">{tasks.map((label,i)=>{
      const done=complete||i<active;
      return <div key={label} className={done?'done':i===active?'current':''}>
        <i>{done?<Check size={14}/>:i===active?<LoaderCircle className="bm-spin" size={14}/>:i+1}</i>
        {i===active?state.step:label}</div>;
    })}</div>
    {state.step && <p role="status">{state.journal?.engine} · {state.step}…</p>}
    {!state.step && build && <>
      <div className="bm-checks">{build.checks.map(c=><span key={c}><Check size={13}/>{c}</span>)}</div>
      {!!build.tasks?.length && <div className="bm-manual"><strong>Try it yourself</strong>
        {build.tasks.map((task,i)=><label key={i}><input type="checkbox" checked={task.done}
          onChange={e=>void getBridgeAPI().checkFeature(build.id,i,e.target.checked).catch(err=>setError(String(err)))}/>{task.label}</label>)}
      </div>}
      {error && <p role="alert">{error}</p>}
    </>}
  </div>;
}

export function CanvasBuildMap({id}:{id:string}){
  const [state,setState]=useState<BuildState>();
  const [open,setOpen]=useState(false);
  useEffect(()=>{
    let epoch=0;
    const api=getBridgeAPI();
    const refresh=()=>{const v=++epoch;void api.buildState(id).then(s=>{if(v===epoch)setState(s);}).catch(()=>{});};
    refresh();const off=api.onRelayChange(refresh);
    return ()=>{epoch++;off();};
  },[id]);
  const build=state?.builds[0];
  if(!state || (!build&&!state.journal))return null;
  return <div className="canvas-map">
    <button className="btn" aria-expanded={open} onClick={()=>setOpen(!open)}><Workflow size={14}/>Build map</button>
    {open && <aside><div className="bm-between"><strong>{build?.title||'Current build'}</strong>
      <button className="btn-icon" onClick={()=>setOpen(false)} aria-label="Close map"><X size={15}/></button></div>
      {!state.step && state.journal?.step!=='Saved' && <p>Last attempt · {state.journal?.error||'Interrupted'}</p>}
      <BuildMap state={state} build={build}/>
    </aside>}
  </div>;
}
