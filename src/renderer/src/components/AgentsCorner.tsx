import React, { useEffect, useState } from 'react';
import type { AgentActivity, AgentConfig, NativeQueueTask, TaskRecord } from '@shared/types';
import { getBridgeAPI } from '../api';
import './corner.css';

type Status = AgentActivity['status'] | 'sleeping';
const labels = { working:'Working', asking:'Approval', waiting:'Waiting', sleeping:'Sleeping' };
const palette = ['#80ead6','#baabff','#ffbe85','#98c4ff','#f4a7ce'];

function Desk({name,status,index}: {name:string; status:Status; index:number}) {
  const asleep = status === 'sleeping';
  return <div className={'bot-desk '+status} title={name+' · '+labels[status]} style={{color:palette[index % palette.length]}}>
    <svg viewBox="0 0 126 81" aria-hidden="true" fill="none" strokeLinecap="round" strokeLinejoin="round">
      <rect x="7" y="6" width="112" height="69" rx="10" fill="currentColor" opacity=".042"/>
      <path d="M13 17h13M20 10v14M98 12h7m-3.5-3v6" stroke="currentColor" opacity=".21"/>
      <ellipse cx="64" cy="69" rx="54" ry="7" fill="#070a10" opacity=".5"/>
      <rect x="21" y="40" width="33" height="28" rx="10" fill="#3e4257"/>
      <path d="M31 64V53Q31 43 43 43H48Q57 43 58 54L60 64" fill="currentColor"/>
      <rect x="36" y="51" width="15" height="12" rx="4" fill="#273346"/>
      <path d="M40 55h5" stroke="currentColor" strokeWidth="2"/>
      <g className="bot-head">
        <path d="M42 23V14" stroke="#8392a4" strokeWidth="2"/>
        <circle cx="42" cy="13" r="3" fill="currentColor"/>
        <rect x="21" y="20" width="46" height="28" rx="11" fill="currentColor"/>
        <rect x="18" y="28" width="7" height="12" rx="3" fill="#748196"/>
        <path d="M26 27q3-5 11-5" stroke="white" strokeOpacity=".65" strokeWidth="2"/>
        <rect x="30" y="25" width="34" height="19" rx="8" fill="#131c2c"/>
        {asleep ? <path d="M39 35q3 3 6 0m7 0q3 3 6 0" stroke="currentColor" strokeWidth="2"/> :
          <g className="bot-eyes" fill="currentColor"><rect x="41" y="30" width="4" height="8" rx="2"/><rect x="54" y="30" width="4" height="8" rx="2"/></g>}
      </g>
      <path d="M91 51v9m-8 1h16" stroke="#718099" strokeWidth="3"/>
      <rect x="71" y="24" width="39" height="29" rx="4" fill="#414e66"/>
      <rect x="74" y="27" width="33" height="22" rx="2" fill="#101927"/>
      {status === 'working' ? <g stroke="currentColor" strokeWidth="2">
        <path d="M79 32h9m4 0h8m-18 5h15m-18 5h7" className="bot-code"/>
        <path d="M90 42h3" stroke="white"/>
      </g> : <text x="90" y="42" textAnchor="middle" fontSize="13" fill="currentColor">{asleep?'·':status==='asking'?'?':'…'}</text>}
      <path d="M15 64H112" stroke="#788497" strokeWidth="4"/>
      <path d="M19 67v6m88-6v6" stroke="#485269" strokeWidth="4"/>
      <path d="M53 61h26" stroke="#c0ccdc" strokeWidth="3"/>
      <g stroke="currentColor" strokeWidth="7">
        <path className="bot-arm one" d="M55 52l6 5 9 1"/><path className="bot-arm two" d="M35 53q6 10 19 4"/>
      </g>
      {asleep && <text className="bot-zzz" x="67" y="20" fill="currentColor" fontSize="10" fontWeight="700">z Z</text>}
    </svg>
    <strong>{name}</strong><span>{labels[status]}</span>
  </div>;
}

export function AgentsCorner({projectId, agents, tasks, native}: {
  projectId:string; agents:AgentConfig[]; tasks:TaskRecord[]; native:NativeQueueTask[];
}) {
  const [running,setRunning] = useState<AgentActivity[]>([]);
  useEffect(() => {
    const api = getBridgeAPI();
    let revision = 0;
    async function refresh() {
      const id = ++revision;
      const next = await api.agentActivity(projectId);
      if (id === revision) setRunning(next);
    }
    const off = api.onRelayChange(refresh);
    void refresh();
    return () => { revision++; off(); };
  },[projectId]);
  const desks = new Map<string,{name:string; status:Status}>();
  for (const a of agents.filter(a => a.enabled)) {
    const task = tasks.find(t => t.agentId === a.id && ['running','awaiting_approval'].includes(t.status));
    desks.set(a.id,{name:a.name,status:task?.status === 'awaiting_approval' ? 'asking' : task ? 'working' : 'sleeping'});
  }
  const occupied = new Set<string>();
  for (const r of running) {
    const agent = agents.find(a => a.id === r.agentId) ?? agents.find(a => a.providerId === 'relay' && a.model === r.channel);
    const id = agent && !occupied.has(agent.id) ? agent.id : r.channel + '/' + r.name;
    occupied.add(id);
    const label = r.name === 'codex' ? 'Codex' : r.name === 'claude' ? 'Claude' : r.name === 'antigravity' ? 'Antigravity' : r.name;
    desks.set(id, {name:label, status:r.status});

  }
  for (const t of native) {
    if (t.projectId !== projectId) continue;
    const key = 'native:'+t.toAgent;
    if (['accepted','in_progress'].includes(t.status)) desks.set(key,{name:t.toAgent,status:'working'});
    else if (!desks.has(key)) desks.set(key,{name:t.toAgent,status:'sleeping'});
  }
  const seats = [...desks.values()].sort((a,b) => Number(a.status === 'sleeping')-Number(b.status === 'sleeping'));
  return <details open className="agents-corner">
    <summary>Agents Corner <span>{seats.filter(s => s.status === 'working').length} working</span></summary>
    {seats.length ? <div className="bot-grid">{seats.map((s,i) => <Desk key={i} {...s} index={i}/>)}</div> : <p>Add an agent to fill a desk.</p>}
  </details>;
}
