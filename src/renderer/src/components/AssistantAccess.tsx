import { useEffect, useState } from 'react';
import { ChevronDown, SlidersHorizontal } from 'lucide-react';
import { assistantNames, type Availability, type AvailabilityScope } from '@shared/availability';
import { getBridgeAPI } from '../api';
import './assistant-access.css';

export function AssistantAccess({projectId}:{projectId:string}) {
  const [scope,setScope] = useState<AvailabilityScope>('project');
  const [items,setItems] = useState<Availability[]>([]);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  useEffect(()=>{
    let live = true;
    let version = 0;
    const api = getBridgeAPI();
    function load() {
      const current = ++version;
      void api.availability(projectId).then(rows=>{
        if (live && current===version) setItems(rows);
      }).catch(()=>{ if (live) setError('Could not load AI access.'); });
    }
    load();
    const unsubscribe = api.onRelayChange(load);
    return ()=>{live=false; unsubscribe();};
  },[projectId]);

  async function toggle(target:string,off:boolean) {
    setBusy(true);
    setError('');
    try { setItems(await getBridgeAPI().setAvailability(projectId,scope,target,off)); }
    catch { setError('Could not update access. Check the current setting before continuing.'); }
    finally { setBusy(false); }
  }

  const count = items.filter(row=>row.globalOff || row.projectOff).length;
  return <details className="assistant-access">
    <summary><SlidersHorizontal size={14}/> AI access <small>{count ? count+' off' : ''}</small><ChevronDown size={15}/></summary>
    <div className="aa-scope">
      <button aria-pressed={scope==='project'} onClick={()=>setScope('project')}>This project</button>
      <button aria-pressed={scope==='global'} onClick={()=>setScope('global')}>All projects</button>
    </div>
    <p>Off blocks new requests, even in Turbo. Helm asks running tools to stop. External apps may keep working.</p>
    {error && <p role="alert">{error}</p>}
    {items.map(({target,globalOff,projectOff})=>{
      const locked = scope==='project' && globalOff;
      const off = globalOff || (scope==='project' && projectOff);
      const label = Object.hasOwn(assistantNames,target) ? assistantNames[target] : target;
      return <div key={target} className="aa-row">
        <span>{label}</span>
        <small>{locked?'Off globally':off?'Off':'Allowed'}</small>
        <button role="switch" aria-label={label} aria-checked={!off} disabled={busy || locked}
          onClick={()=>toggle(target,!off)}><span/></button>
      </div>;
    })}
    <p>Allowing a tool keeps its usual sign-in and approval rules. Local Relay controls all relay workers.</p>
  </details>;
}
