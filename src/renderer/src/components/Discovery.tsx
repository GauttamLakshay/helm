import { useEffect, useState } from 'react';
import { ArrowRight, BookOpen, Check, Compass, Copy, Layers, RefreshCw, SlidersHorizontal, X } from 'lucide-react';
import { channels, type Channel, type DiscoveryItem, type DiscoverySettings, type DiscoveryState } from '@shared/discovery';
import type { KnowledgeInput } from '@shared/evolve';
import type { ForgeDraft } from '@shared/forge';
import { getBridgeAPI } from '../api';
import './discovery.css';

const tabs=['For you','Skills','Resources','Updates','Dismissed'] as const;
type Tab=typeof tabs[number];
function filter(items:DiscoveryItem[],tab:Tab) {
  const visible=items.filter(i=>!i.hidden);
  if(tab==='Dismissed')return items.filter(i=>i.hidden);
  if(tab==='Skills')return visible.filter(i=>i.kind==='Skill');
  if(tab==='Resources')return visible.filter(i=>i.kind==='Resource');
  if(tab==='Updates')return visible.filter(i=>i.kind==='Article'||i.kind==='Release');
  const count=new Map<string,number>();
  return visible.filter(item=>{
    const n=count.get(item.channel)??0;
    count.set(item.channel,n+1);
    return n<3;
  }).slice(0,12);
}
function label(id:string) {
  return channels[id as Channel]??id.replace(/^repo:/,'');
}

export function DiscoveryPanel({id,refreshLibrary,onForge}:{id:string;refreshLibrary:()=>void;onForge?:(draft:ForgeDraft)=>void}) {
  const api=getBridgeAPI();
  const [data,setData]=useState<DiscoveryState>();
  const [form,setForm]=useState<DiscoverySettings>();
  const [tab,choose]=useState<Tab>('For you');
  const [config,show]=useState(false);
  const [page,move]=useState(0);
  const [note,edit]=useState<{key:string;entry:KnowledgeInput}>();
  const [error,fail]=useState('');
  const [message,notify]=useState('');
  const [busy,setBusy]=useState(false);
  const [checking,check]=useState(false);
  async function refresh() {
    const next=await api.discovery(id);
    setData(next);
    setForm(prev=>prev??next.settings);
  }
  useEffect(()=>{
    void refresh().catch(()=>fail('Could not load the inbox.'));
    const timer=setInterval(()=>void refresh().catch(()=>{}),5000);
    return ()=>clearInterval(timer);
  },[id]);

  function clear(){fail('');notify('');}
  async function run(job:()=>Promise<void>) {
    clear();setBusy(true);
    try {await job();await refresh();}
    catch(e){fail((e instanceof Error?e.message:String(e)).replace(/^.*?Error: /,''));}
    finally {setBusy(false);}
  }
  if(!data||!form)return <p>{error||'Opening discovery…'}</p>;
  const running=checking||data.running;
  const failed=data.reports.filter(r=>r.error);
  const fresh=data.items.filter(item=>item.fresh&&!item.hidden).length;
  const matches=filter(data.items,tab);
  const offset=Math.min(page*8, Math.max(0,Math.floor((matches.length-1)/8)*8));
  const status=<>{error&&<div className="ev-status" role="alert">{error}</div>}
    {message&&<div className="ev-status" role="status"><Check size={15}/>{message}</div>}</>;

  if(note) {
    const {entry,key}=note;
    const skill=entry.kind==='Skill';
    return <div className="ev-form ds-preview">

      {status}
      <strong>{skill?'Review skill':'Review source'}</strong>
      <p>{skill?'Only this Markdown file will be saved. Scripts and supporting files stay out.':'Save a reference to this page. Helm has not visited the destination.'} Check the text and usage rights before saving.</p>
      <label>Title<input className="input" maxLength={160} value={entry.title} onChange={e=>edit({key,entry:{...entry,title:e.target.value}})}/></label>
      <label>{skill?'Instructions':'Notes'}<textarea className="input" rows={skill?10:5} maxLength={64000} value={entry.body}
        onChange={e=>edit({key,entry:{...entry,body:e.target.value}})}/></label>
      <div className="ds-source"><span>{entry.source}</span>
        <button className="btn" onClick={()=>void navigator.clipboard.writeText(entry.source).then(()=>notify('Source link copied.')).catch(()=>fail('Select the link to copy it manually.'))}><Copy size={14}/> Copy link</button>
      </div>
      <div className="ev-buttons">
        <button disabled={busy||!entry.title.trim()||!entry.body.trim()} className="btn btn-primary" onClick={()=>void run(async()=>{
          await api.saveDiscovery(id,key,entry);
          refreshLibrary();edit(undefined);notify('Saved to '+(skill?'project skills':'your library')+'. Private until you share it.');
        })}>Save {skill?'skill':'source'}</button>
        {onForge&&<button disabled={busy||!entry.title.trim()||!entry.body.trim()} className="btn" onClick={()=>void run(async()=>{
          const draft=await api.startForgeFromDiscovery(id,key,entry);
          onForge(draft);
        })}><Layers size={14}/> Draft in Forge</button>}
        <button className="btn btn-ghost" disabled={busy} onClick={()=>{clear();edit(undefined);}}>Back to inbox</button>
      </div>
    </div>;
  }
  async function scan(settings:DiscoverySettings) {
    clear();check(true);
    try {
      await api.configureDiscovery(id,settings);
      show(false);move(0);choose('For you');
      await api.scanDiscovery(id);
      await refresh();
    } catch(e){ fail((e instanceof Error?e.message:String(e)).replace(/^.*?Error: /,'')); }
    finally {check(false);}
  }
  const options=<div className="ds-config">
    <label>What are you working on? <small>Optional</small>
      <input className="input" aria-label="Discovery interests" placeholder="3D horror game, lighting, sound design" maxLength={200}
        value={form.topics} onChange={e=>setForm({...form,topics:e.target.value})}/>
    </label>
    <p>Helm matches your interests, recent builds and reviews locally. Only public source requests leave this device.</p>
    <details open={config||undefined}>
      <summary>Sources · {form.sources.length+(form.repository.trim()?1:0)} selected</summary>
      <div className="ds-grid">{(Object.keys(channels) as Channel[]).map(key=>
        <label key={key}><input type="checkbox" checked={form.sources.includes(key)}
          onChange={e=>setForm({...form,sources:e.target.checked?[...form.sources,key]:form.sources.filter(k=>k!==key)})}/>{channels[key]}</label>)}</div>
      <label>Follow another public GitHub skill repository
        <input className="input" maxLength={200} placeholder="owner/repo" value={form.repository}
          onChange={e=>setForm({...form,repository:e.target.value})}/></label>
    </details>
    <label className="ds-auto"><input type="checkbox" checked={form.daily} onChange={e=>setForm({...form,daily:e.target.checked})}/>
      Check daily while Helm is open</label>
    <div className="ev-buttons">
      <button className="btn btn-primary" disabled={busy||running} onClick={()=>void scan(form)}>{data.last?'Save and check':'Discover now'} <ArrowRight size={14}/></button>
      {config&&<><button className="btn" disabled={busy||running} onClick={()=>void run(async()=>{
        await api.configureDiscovery(id,form);show(false);notify('Discovery settings saved.');
      })}>Save settings</button>
      <button className="btn btn-ghost" disabled={busy||running} onClick={()=>{clear();setForm(data.settings);show(false);}}>Cancel</button></>}
    </div>
  </div>;

  return <div className="ds">
    {status}
    {running?<div className="ds-toolbar"><p role="status">Checking public sources…</p>
      <button className="btn" disabled={busy} onClick={()=>void run(async()=>{await api.stopDiscovery(id);notify('Check stopped. Earlier results are unchanged.');})}>Stop</button></div>:
    config||!data.last?<>{!data.last&&<div className="ds-intro"><Compass size={25}/><div><strong>Find skills and resources for this project</strong>
      <p>Check GitHub, tool directories and web.dev. You decide what enters your library.</p></div></div>}{options}</>:
    <div className="ds-toolbar">
      <p>{data.settings.daily?'Daily checks on':'Manual checks'} · Last checked {new Date(data.last).toLocaleString()}</p>
      <div className="ev-buttons"><button className="btn" disabled={busy} onClick={()=>{clear();setForm(data.settings);show(true);}}><SlidersHorizontal size={14}/> Settings</button>
        <button className="btn btn-primary" disabled={busy} onClick={()=>void scan(data.settings)}><RefreshCw size={14}/> Check now</button></div>
    </div>}
    {data.last&&!config&&<>
      <details className="ds-report">
        <summary>{failed.length?failed.length+' '+(failed.length===1?'source':'sources')+' unavailable · Keeping previous results':'Checked '+data.reports.length+' '+(data.reports.length===1?'source':'sources')} · {data.reports.reduce((n,r)=>n+r.count,0).toLocaleString()} entries scanned{fresh?' · '+fresh+' new in inbox':''}</summary>
        {data.reports.map(r=><p key={r.channel}>{label(r.channel)} · {r.error??r.count+' entries'}</p>)}
      </details>
      <div className="ev-tabs">{tabs.map(t=><button key={t} className="btn" aria-pressed={tab===t}
        onClick={()=>{clear();choose(t);move(0);}}>{t}</button>)}</div>
      {!matches.length&&<div className="ev-empty"><BookOpen size={24}/><p>{tab==='Dismissed'?'No dismissed results.':'No results here. Try other sources or check again later.'}</p></div>}
      {matches.slice(offset,offset+8).map(item=><div className="ds-row" key={item.key}>
        {item.kind==='Skill'?<Layers size={17}/>:<BookOpen size={17}/>}
        <div><strong>{item.fresh&&<span className="ds-new">New</span>}{item.title}</strong><small>{item.author} · {item.kind}{item.score?' · '+item.reason:''}</small>
          {item.kind!=='Skill'&&<p>{item.description}</p>}</div>
        {!item.hidden&&<button className="btn" disabled={busy||running} onClick={()=>void run(async()=>{
          const entry=await api.previewDiscovery(id,item.key);edit({key:item.key,entry});
        })}>Review</button>}
        <button className="btn btn-ghost" disabled={busy} aria-label={(item.hidden?'Restore ':'Dismiss ')+item.title}
          onClick={()=>void run(async()=>{await api.dismissDiscovery(id,item.key,!item.hidden);})}>{item.hidden?'Restore':<X size={15}/>}</button>
      </div>)}
      {matches.length>8&&<div className="ev-pager">
        <button className="btn" disabled={!offset} onClick={()=>move(offset/8-1)}>Previous</button>
        {offset+1}–{Math.min(offset+8,matches.length)} of {matches.length}
        <button className="btn" disabled={offset+8>=matches.length} onClick={()=>move(offset/8+1)}>Next</button>
      </div>}
    </>}
  </div>;
}
