import { SkillMatches } from './Skills';
import { BuildLessons, PersonalLook } from './BuildMemory';
import React,{useEffect,useRef,useState} from 'react';
import {
  ArrowLeft,ArrowRight,ArrowUp,Check,ChevronDown,ChevronRight,Download,FolderOpen,History,ImagePlus,
  LoaderCircle,Monitor,MonitorPlay,Palette,Plus,RotateCcw,Server,Settings2,Smartphone,Square,Workflow,X,
} from 'lucide-react';
import {defaultLook,recipeFor,type Appearance,type AppBuild,type BuildRequest,type BuildState} from '@shared/build';
import type {ProjectRecord} from '@shared/types';
import {getBridgeAPI} from '../api';
import {HelmEmblem} from './HelmEmblem';
import {BuildMap} from './BuildMap';
import {readReference} from './build-reference';
import './build.css';

const examples=[
  {title:'Expense tracker',sub:'Charts & categories',text:'Build a dark expense tracker called Pocket Ledger in INR with category charts and CSV export.'},
  {title:'Inventory',sub:'Custom fields & stock',text:'Build a dark inventory app called Stockroom with fields Item, Quantity, Price, Supplier.'},
  {title:'Task manager',sub:'Priorities & progress',text:'Make a task manager called Daylist with priorities, due dates, search and a progress chart.'},
];
const describe=(e:unknown)=>String(e).split(/Error: /).pop()||'Build failed.';
const date=(v:AppBuild)=>new Date(v.createdAt).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
type Reference=Awaited<ReturnType<typeof readReference>>;
type Tool='design'|'history'|'map'|'publish'|'revise';
const tools=[['design','Design',Palette],['map','Checks',Workflow],['history','Versions',History],['publish','Export',Download]] as const;

function Miniature({kind}:{kind:number}) {
  return <svg aria-hidden="true" viewBox="0 0 46 36" className="bm-mini" fill="none"
    stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.4">
    {kind===0 ? <>
      <path opacity=".35" d="M4 5v26h38M5 23h36M5 15h36M5 7h36" strokeDasharray="1 4"/>
      <path d="m5 26 10-11 9 5L39 5M32 5h7v7"/>
      <path d="m5 26 10-11 9 5 15-15v26H5z" fill="currentColor" fillOpacity=".09" stroke="none"/>
    </> : kind===1 ? <>
      <path d="m23 2 16 8-16 8-16-8z" fill="currentColor" fillOpacity=".12"/>
      <path d="M7 10v16l16 8 16-8V10M23 18v16M15 6l16 8v6l-4 2v-6L11 8" />
      <path d="m11 23 6 3" opacity=".55"/>
    </> : <>
      {[4,15,26].map((y,i)=><g key={y} transform={`translate(6 ${y})`}>
        <rect width="7" height="7" rx="1.7" fill="currentColor" fillOpacity={i===2?0:1} strokeOpacity={i===2?.6:1}/>
        {i<2&&<path d="m1.4 3.3 1.6 1.6L5.8 2" stroke="#161616" strokeWidth="1.2"/>}
        <path d={i===1?'M13 3.5h16':'M13 3.5h21'} opacity={i===2?.6:1}/>
      </g>)}
    </>}
  </svg>;
}

function Design({look,change,save,disabled,template}:{template:boolean;look:Appearance;change:(v:Appearance)=>void;save:()=>void;disabled:boolean}){
  const set=(v:Partial<Appearance>)=>change({...look,...v});
  return <div className="bm-design">
    <label>App name<input className="input" maxLength={64} placeholder="Keep original" value={look.title} onChange={e=>set({title:e.target.value})}/></label>
    <label>Accent color</label><div className="bm-row swatches">
      {['#f5f5f5','#cdcdcd','#a0a0a0','#686868','#262626'].map(color=>
        <button key={color} style={{background:color,color:parseInt(color.slice(1,3),16)<125?'white':'black'}} aria-label={color} aria-pressed={look.accent===color} onClick={()=>set({accent:color})}>
          {look.accent===color&&<Check size={14}/>}</button>)}
      <input type="color" aria-label="Custom color" value={look.accent} onChange={e=>set({accent:e.target.value})}/>
    </div>
    {template&&<label>Starting theme<select className="select" value={look.dark===undefined?'default':look.dark?'dark':'light'}
      onChange={e=>set({dark:e.target.value==='default'?undefined:e.target.value==='dark'})}>
      <option value="default">Keep original</option><option value="light">Light</option><option value="dark">Dark</option>
    </select></label>}
    <label>Typeface<select className="select" value={look.font} onChange={e=>set({font:e.target.value as Appearance['font']})}>
      <option value="system">System</option><option value="serif">Serif</option><option value="mono">Monospace</option>
    </select></label>
    <label>Spacing<select className="select" value={look.density} onChange={e=>set({density:e.target.value as Appearance['density']})}>
      <option value="compact">Compact</option><option value="normal">Regular</option><option value="airy">Airy</option>
    </select></label>
    <label>Corners · {look.radius}px<input type="range" min="0" max="30" value={look.radius} onChange={e=>set({radius:Number(e.target.value)})}/></label>
    <button className="btn btn-primary" disabled={disabled} onClick={save}>Save version</button>
    <PersonalLook look={look} change={change} template={template}/>
    <p>Free local edits. Previous versions stay available.</p>
  </div>;
}

export function BuildPanel({project,active,review}:{project:ProjectRecord;active:boolean;review:(version:string)=>void}){
  const api=getBridgeAPI(),id=project.id;
  const [state,setState]=useState<BuildState>();
  const [prompt,setPrompt]=useState('');
  const [choice,setChoice]=useState('');
  const [options,setOptions]=useState(false);
  const [repair,setRepair]=useState(false);
  const [pending,setPending]=useState(false);
  const [error,setError]=useState('');
  const [reference,setReference]=useState<Reference>();
  const [home,setHome]=useState<boolean>();
  const [selected,setSelected]=useState('');
  const [tool,setTool]=useState<Tool>();
  const [look,setLook]=useState<Appearance>(defaultLook);
  const [phone,setPhone]=useState(false);
  const [picture,setPicture]=useState('');
  const [drawing,setDrawing]=useState(false);
  const [limit,setLimit]=useState('');
  const image=useRef<HTMLInputElement>(null);
  const field=useRef<HTMLTextAreaElement>(null);
  const refreshSeq=useRef(0);
  const refresh=async()=>{
    const seq=++refreshSeq.current;
    try{
      const next=await api.buildState(id);
      if(seq===refreshSeq.current)setState(next);
    }catch(e){if(seq===refreshSeq.current)setError(describe(e));}
  };
  useEffect(()=>{
    if(!active)return;
    const off=api.onRelayChange(refresh);
    void refresh();
    const timer=setInterval(refresh,7000);
    return ()=>{refreshSeq.current++;off();clearInterval(timer);};
  },[id,active]);
  useEffect(()=>{setLimit(String(state?.quota.limit??''));},[state?.quota.limit]);
  const latest=state?.builds[0];
  const build=state?.builds.find(b=>b.id===selected)??latest;
  const workspace=!!build&&!home;
  const busy=pending||!!state?.step;
  const design=tool==='design'?look:undefined;
  useEffect(()=>{
    if(!active||!workspace||!build||busy)return;
    let live=true;
    setDrawing(true);
    const timeout=setTimeout(()=>{
      void api.renderBuild(id,build.id,design,phone).then(url=>{if(live)setPicture(url);})
        .catch(e=>{if(live)setError(describe(e));}).finally(()=>{if(live)setDrawing(false);});
    },design?320:50);
    return ()=>{live=false;clearTimeout(timeout);};
  },[id,active,workspace,build?.id,design,phone,busy]);
  const targets=new Map(state?.targets.map(t=>[JSON.stringify(t),t]));
  const recommended=state?.recommendation;
  const recipe=recipeFor(prompt);
  const revision=workspace&&tool==='revise';
  const target=choice?targets.get(choice):!recipe&&!revision&&recommended?.local?recommended:undefined;
  const out=!!state&&state.quota.limit!==null&&state.quota.used>=state.quota.limit;
  const ready=state&&!busy&&!state.paused&&prompt.trim()&&(target?true:!revision&&!choice&&recipe);
  const interrupted=state?.journal&&!busy&&state.journal.step!=='Saved'&&state.journal.step!=='Stopped';
  const select=(b:AppBuild)=>{if(b.id!==build?.id)setPicture('');setSelected(b.id);setHome(false);setTool(undefined);setError('');};
  const run=async(request:BuildRequest)=>{
    if(busy)return;
    setPending(true);setError('');
    try{
      const result=await api.buildApp(id,request);
      select(result);setReference(undefined);setPrompt('');setChoice('');setOptions(false);
    }catch(e){setError(describe(e));}
    finally{await refresh();setPending(false);}
  };
  const submit=()=>{
    if(!ready)return;
    const text=prompt.trim()+(target&&reference?'\n'+reference.description:'');
    void run({prompt:text,target,repair:!!target&&repair,design:reference?.design,from:revision?build?.id:undefined});
  };
  const action=async(action:Parameters<typeof api.openBuild>[2])=>{
    if(!build)return;
    setError('');
    try{
      if(action==='preview'&&design)await api.previewDraft(id,build.id,design,phone);
      else await api.openBuild(id,build.id,action);
      await refresh();
    }catch(e){setError(describe(e));}
  };
  const attach=async(file?:File)=>{
    if(!file)return;
    try{setReference(await readReference(file));setError('');}catch(e){setError(describe(e));}
  };
  const toggle=(t:Tool)=>{
    if(t==='design')setLook(build?.design??defaultLook);
    if(t==='revise'){setChoice(recommended?JSON.stringify(recommended):'');setPrompt('');}
    setTool(tool===t?undefined:t);setError('');
    if(t==='revise'&&tool!=='revise')requestAnimationFrame(()=>field.current?.focus());
  };
  const composer=<>
    <div className="bm-composer" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();void attach(e.dataTransfer.files[0]);}}>
      {reference&&<div className="bm-row bm-ref"><i style={{background:reference.design.accent}}/>{reference.description}
        <button className="btn-icon" aria-label="Remove reference" onClick={()=>setReference(undefined)}><X size={14}/></button></div>}
      <textarea ref={field} value={prompt} onChange={e=>{setPrompt(e.target.value);setError('');}} maxLength={2250}
        aria-label="Describe your app" placeholder={revision?'What should change in this version?':'Build a personal expense tracker with category charts…'}
        onKeyDown={e=>{if((e.metaKey||e.ctrlKey)&&e.key==='Enter')submit();}}/>
      <div className="bm-between">
        <div className="bm-row">
          <input type="file" hidden ref={image} accept="image/png,image/jpeg,image/webp" onChange={e=>{void attach(e.target.files?.[0]);e.target.value='';}}/>
          <button className="btn-icon" aria-label="Use reference image" title="Extract colors and layout from an image locally" onClick={()=>image.current?.click()}><ImagePlus size={18}/></button>
          <button className="btn-icon" aria-label="Build options" title="Build options" aria-expanded={options} onClick={()=>setOptions(!options)}><Settings2 size={17}/></button>
          <div className="bm-engine"><select aria-label="Build with" value={choice} onChange={e=>{setChoice(e.target.value);setError('');}}>
            <option value="">{revision?'Select assistant':target&&!choice?'Local · '+target.model:'Offline · 0 tokens'}</option>
            {choice&&!target&&<option value={choice}>Unavailable</option>}
            {Array.from(targets,([key,t])=><option value={key} key={key}>{t.host} / {t.model}{t.workerId===recommended?.workerId&&t.model===recommended?.model?' · recommended':''}</option>)}
          </select><ChevronDown size={13}/></div>
        </div>
        <button className="btn btn-primary bm-submit" disabled={!ready} onClick={submit}>{revision?'Update app':'Build app'}<ArrowUp size={16}/></button>
      </div>
    </div>
    {active&&<SkillMatches id={id} text={prompt} action={item=>{
      if(!target||!choice)return <p>Select an assistant above to add this reference to your prompt.</p>;
      const extra='\n\nReference only · '+item.title+'\n'+item.excerpt+(item.shortened?'…':'');
      const full=prompt.length+extra.length>2250;
      const added=prompt.includes(extra);
      return <button className="btn" disabled={added||full} onClick={()=>{
        setPrompt(prompt+extra);
        field.current?.focus();
      }}>{added?'In your prompt':full?'Shorten your prompt to add this':'Add to prompt · '+extra.length+' characters'}</button>;
    }}/>}
    {options&&state&&<div className="bm-options">
      <div className="bm-between"><label>Daily AI requests · {state.quota.used} used today (UTC)</label>
        <div className="bm-row"><input type="number" aria-label="Daily AI request limit" min="0" max="10000" className="input" placeholder="Unlimited" value={limit} onChange={e=>setLimit(e.target.value)}/>
        <button className="btn" onClick={()=>void api.buildLimit(id,limit===''?null:Number(limit)).catch(e=>setError(describe(e)))}>Set limit</button></div>
      </div>
      <label><input type="checkbox" checked={repair} onChange={e=>setRepair(e.target.checked)}/> Allow one extra AI request if checks fail</label>
      <BuildLessons key={recipe??'custom'} id={id} topic={recipe??'custom'}/>
      <p>Drop an image for its colors and approximate layout. Only the style description goes to an assistant.</p>
    </div>}
    <div className="bm-help">
      {state?.paused?'Access is paused. Enable it in AI connections.':target?
        (out?'Daily limit reached. Matching saved results can still be reused.':
          (revision?'Sends this version’s HTML with your prompt. ':'')+(target.local?'Runs on this device.':'This assistant may use account quota.')):
        revision||prompt.trim()&&!recipe || choice ? (targets.size?
        <>{recommended?<button className="bm-link" onClick={()=>setChoice(JSON.stringify(recommended))}>Use recommended · {recommended.host} / {recommended.model} <ArrowRight size={13}/></button>:'Select an available model for this request.'}</>:
        project.relayOnly?'For custom apps, use Connect AI above or end with “fields Name, Email, Phone”.':'Create a project with “Use my own AI” for custom apps.'):
        recipe?'Using the '+(recipe==='records'?'custom list':recipe)+' template. Choose an assistant for custom behavior.':''}
    </div>
  </>;
  const alert=error&&<div className="bm-alert" role="alert">{error}<button className="btn-icon" aria-label="Dismiss" onClick={()=>setError('')}><X size={15}/></button></div>;
  if(!state)return <div className="build-panel">{alert||'Opening workshop…'}</div>;
  if(busy)return <section className="build-panel bm-busy">
    <HelmEmblem/><h1>Building your app</h1><BuildMap state={state}/>
    <button className="btn" onClick={()=>void api.stopBuild(id).catch(e=>setError(describe(e)))}><Square size={12}/>Stop build</button>
  </section>;
  const recovery=interrupted&&!error&&<div className="bm-retry bm-between"><span>{state.journal?.step==='Failed'?'Last build failed':'Interrupted build'} · Your saved versions are safe.</span>
    <button className="btn" onClick={()=>{setHome(true);setPrompt(state.journal!.prompt);setTool(undefined);}}>Recover prompt</button></div>;
  if(!workspace||!build)return <section className="build-panel bm-home">
    {latest&&<button className="bm-link" onClick={()=>select(latest)}><ArrowLeft size={14}/>Back to {latest.title??'latest app'}</button>}
    <div className="bm-hero"><HelmEmblem/><h1>What do you want to build?</h1>
      <p>Describe your app. Helm will build and test it locally.</p></div>
    {recovery}{composer}{alert}
    <div className="bm-between bm-caption"><span>Start from a template</span><span>No AI required</span></div>
    <div className="bm-examples">{examples.map((ex,i)=>
      <button key={ex.title} onClick={()=>{setChoice('');setPrompt(ex.text);setError('');field.current?.focus();}}>
        <Miniature kind={i}/><strong>{ex.title}<ArrowRight size={15}/></strong><small>{ex.sub}</small>
      </button>)}</div>
  </section>;
  const latestVersion=build.id===latest?.id;
  const version=state.builds.length-state.builds.findIndex(b=>b.id===build.id);
  return <section className="build-panel bm-studio">
    <div className="bm-between bm-heading">
      <div><div className="bm-row"><h1>{build.title??'Browser app'}</h1><span className="bm-tag"><Check size={13}/> {latestVersion?'App saved':'Version '+version}</span></div>
        <p>{build.engine} · {build.calls===0?'0 tokens':build.calls+' AI request'+(build.calls===1?'':'s')} · {date(build)}</p></div>
      <div className="bm-row">
        <button className="btn" onClick={()=>{setHome(true);setTool(undefined);setError('');setChoice('');setPrompt('');}}><Plus size={15}/>New app</button>
        <button className="btn btn-primary" onClick={()=>void action('preview')}><MonitorPlay size={16}/>Preview</button>
      </div>
    </div>
    {alert}{recovery}
    <div className="bm-frame">
      <div className="bm-between bm-bar">
        <div className="bm-row">{tools.map(([key,label,Icon])=><button key={key} className="bm-tool" aria-pressed={tool===key} onClick={()=>toggle(key)}>
          <Icon size={15}/>{label}{key==='history'&&state.builds.length>1&&<span>{state.builds.length}</span>}</button>)}</div>
        <div className="bm-row">{drawing&&<LoaderCircle className="bm-spin" size={14}/>}
          <button className="btn-icon" aria-pressed={!phone} aria-label="Desktop layout" onClick={()=>setPhone(false)}><Monitor size={16}/></button>
          <button className="btn-icon" aria-pressed={phone} aria-label="Phone layout" onClick={()=>setPhone(true)}><Smartphone size={16}/></button>
        </div>
      </div>
      <div className="bm-stage">
        <div className="bm-preview">
          {picture?<button onClick={()=>void action('preview')} title="Open in Preview"><img alt="Rendered app" className={phone?'phone':''} src={picture}/></button>:
            <p>{drawing?'Rendering app…':'Preview unavailable'}</p>}
        </div>
        {tool&&tool!=='revise'&&<aside>
          <div className="bm-between bm-aside-title"><strong>{tool==='history'?'Versions':tool==='publish'?'Run & export':tool==='map'?'Build map':'Design'}</strong>
            <button className="btn-icon" aria-label="Close panel" onClick={()=>setTool(undefined)}><X size={15}/></button></div>
          {tool==='design'&&<Design template={!!build.recipe} look={look} change={setLook} disabled={state.paused} save={()=>void run({prompt:'Apply design',from:build.id,design:look,repair:false})}/>}
          {tool==='map'&&<><BuildMap state={state} build={build}/><p>Checks run in an isolated copy. Confirm the remaining actions in Preview.</p>
            <button className="bm-link" onClick={()=>review(build.id)}>Review in Evolve <ArrowRight size={13}/></button></>}
          {tool==='history'&&<>{state.builds.map(b=><button className="bm-version" key={b.id} aria-current={b.id===build.id}
            onClick={()=>{if(b.id!==build.id){setSelected(b.id);setPicture('');}}}><strong>{b.title??'App'}</strong><small>{date(b)} · {b.engine}</small></button>)}</>}
          {tool==='publish'&&<div className="bm-publish">
            <button className="btn" onClick={()=>void action('export')}><Download size={14}/>Download ZIP</button>
            <button className="btn" onClick={()=>void action('folder')}><FolderOpen size={14}/>Show files</button>
            <p>Includes a standalone page and an optional server. Private records stay on this device.</p>
            <hr/><strong>Local server</strong><p>Run this app in your browser with a separate SQLite database for this version.</p>
            <button className="btn" disabled={state.paused} onClick={()=>void action('launch')}><Server size={14}/>{state.liveId===build.id?'Open running app':'Launch locally'}</button>
            {state.liveId&&<button className="btn" onClick={()=>void action('stop')}><Square size={12}/>Stop server</button>}
          </div>}
        </aside>}
      </div>
    </div>
    <div className="bm-between bm-foot"><button className="bm-link" onClick={()=>toggle('map')}><Check size={14}/>{build.checks.length} checks passed<ChevronRight size={14}/></button>
      <div className="bm-row">
        {(!latestVersion||tool==='history')&&<button className="btn" disabled={state.paused} onClick={()=>void run({prompt:'Restore version',from:build.id,repair:false})}><RotateCcw size={14}/>Restore as copy</button>}
        {state.liveId&&<button className="bm-link" onClick={()=>void action('stop')}>Stop local server</button>}
        <button className="btn" onClick={()=>toggle('revise')}>Revise with AI <ArrowRight size={14}/></button>
      </div></div>
    {revision&&composer}
  </section>;
}
