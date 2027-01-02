import { ForgeEditor, ForgeHistoryView } from './SkillForge';
import { DiscoveryPanel } from './Discovery';
import { SkillShelf } from './Skills';
import { ProjectHandoff } from './ProjectHandoff';
import { ProjectReviewPanel } from './ProjectReview';
import { useEffect, useState } from 'react';
import {
  Compass, Archive, ArrowLeft, ClipboardCheck, Copy, ArrowRight, BookOpen, Check, ChevronRight, FileText,
  FlaskConical, HardDrive, History, Layers, Link2, LockKeyhole, Plus, Search, Trash2,
} from 'lucide-react';
import { knowledgeKinds, type BackupAction, type KnowledgeInput, type LibraryPage } from '@shared/evolve';
import type { ForgeDraft } from '@shared/forge';
import type { MemoryEntry } from '@shared/types';
import { getBridgeAPI } from '../api';
import './evolve.css';

const icons = { Note: FileText, Source: Link2, Skill: Layers, Experiment: FlaskConical };
const actions = {save:'Back up now', daily:'Daily backup', verify:'Verify file', restore:'Restore'};
const blank: KnowledgeInput = { title:'', body:'', kind:'Note', source:'' };
const bytes = (value:number) => value >= 1048576 ? (value/1048576).toFixed(1)+' MiB'
  : value >= 1024 ? (value/1024).toFixed(1)+' KiB' : value+' B';

export function EvolvePanel({id, memory, review}: {id:string; memory:MemoryEntry[]; review?:string}) {
  const api = getBridgeAPI();
  const [page,setPage] = useState<LibraryPage>();
  const [query,setQuery] = useState('');
  const [offset,setOffset] = useState(0);
  const [refresh,reload] = useState(0);
  const [view,show] = useState<'list'|'editor'|'backup'|'review'|'handoff'|'discover'|'forge'|'history'>(review?'review':'list');
  const [forgeDraft,setForgeDraft] = useState<ForgeDraft|null>(null);
  const [historySkillId,setHistorySkillId] = useState<string>('');
  const [initial,setInitial]=useState(review);
  const [skills,setSkills] = useState(false);
  const [discoveries,setDiscoveries]=useState(0);
  useEffect(()=>{
    if(view!=='list'||skills)return;
    let live=true;
    const read=()=>void api.discovery(id).then(data=>{
      if(live)setDiscoveries(data.items.filter(item=>item.fresh&&!item.hidden).length);
    }).catch(()=>{});
    read();
    const timer=setInterval(read,60000);
    return ()=>{live=false;clearInterval(timer);};
  },[view,skills,id]);
  const [editing,edit] = useState<string>();
  const [note,setNote] = useState(blank);
  const [confirmDelete,setConfirmDelete] = useState(false);
  const [mode,setMode] = useState<keyof typeof actions>('save');
  const [password,setPassword] = useState('');
  const [repeat,setRepeat] = useState('');
  const [message,notify] = useState('');
  const [error,fail] = useState('');
  const [busy,setBusy] = useState(false);
  const exporting = mode === 'save' || mode === 'daily';

  useEffect(()=>{
    let live = true;
    const load = () => api.library(id,query,offset).then(next=>{
      if (!live) return;
      if (offset && !next.entries.length) setOffset(0);
      else setPage(next);
    }).catch(e=>{ if (live) fail(e.message); });
    const timer = setTimeout(load,query ? 150 : 0);
    const interval = setInterval(load,60000);
    return ()=>{ live=false; clearTimeout(timer); clearInterval(interval); };
  },[id,query,offset,refresh]);

  function clear() {
    setPassword(''); setRepeat(''); notify(''); fail(''); setConfirmDelete(false);
  }
  function openEditor(entry: KnowledgeInput = blank, key?:string) {
    clear(); edit(key); setNote(entry); show('editor');
  }
  function openForge(draft: ForgeDraft | null) {
    clear(); setForgeDraft(draft); show('forge');
  }
  function openHistory(skillId: string) {
    clear(); setHistorySkillId(skillId); show('history');
  }
  async function run(work:()=>Promise<void>) {
    if (busy) return;
    setBusy(true); fail(''); notify('');
    try { await work(); reload(r=>r+1); }
    catch (err) { fail(String(err instanceof Error ? err.message : err).replace(/^.*?Error: /,'')); }
    finally { setBusy(false); }
  }
  function back() { clear(); setForgeDraft(null); show('list'); }
  function backup(action:BackupAction) {
    void run(async()=>{
      const result = await api.knowledgeBackup(id,action,action === 'disable' ? '' : password);
      if (result) {
        clear(); notify(result);
        if (action==='restore') { setOffset(0); setQuery(''); }
      }
    });
  }
  const last = page?.lastBackup ? new Date(page.lastBackup).toLocaleString() : 'No backup yet';

  return <section className="evolve">
    <div className="ev-head">
      <div>
        {view==='list' && skills && <button className="ev-back" onClick={()=>setSkills(false)}><ArrowLeft size={14}/> Evolve</button>}
        {view !== 'list' && <button disabled={busy} className="ev-back" onClick={back}><ArrowLeft size={14}/> {skills?'Project skills':'Evolve'}</button>}
        <h1>{view==='list'?(skills?'Project skills':'Evolve'):view==='discover'?'Discover':view==='backup'?'Backups':view==='review'?'Project review':view==='handoff'?'Hand off to another AI':view==='forge'?'Skill Forge':view==='history'?'Version history':editing?'Edit entry':'New entry'}</h1>
        {view==='list' && !skills && <p>Keep the ideas, sources and techniques that worked in this project.</p>}
      </div>
      {view==='list' && !skills && <div className="ev-buttons">
        <button className="btn" onClick={()=>{clear();setInitial(undefined);show('review');}}><ClipboardCheck size={15}/> Review work</button>
        <button className="btn" onClick={()=>{clear();show('handoff');}}><Copy size={15}/> Hand off</button>
        <button className="btn" onClick={()=>{clear();setMode('save');show('backup');}}><Archive size={15}/> Backups</button>
        <button className="btn btn-primary" onClick={()=>openEditor()}><Plus size={15}/> New entry</button>
      </div>}
    </div>
    {error && <div className="ev-status" role="alert">{error}</div>}
    {message && <div className="ev-status" role="status"><Check size={16}/>{message}</div>}
    {page?.backupError && <div className="ev-status" role="alert">{page.backupError}</div>}
    {view==='discover' && <DiscoveryPanel id={id} refreshLibrary={()=>{setQuery('');setOffset(0);reload(n=>n+1);}} onForge={draft=>{setSkills(true);openForge(draft);}}/>}
    {view==='handoff' && <ProjectHandoff id={id}/>}
    {view==='review' && <ProjectReviewPanel id={id} initial={initial} preview={openEditor} onForge={draft=>{setSkills(true);openForge(draft);}}/>}
    {view==='forge' && <ForgeEditor id={id} initialDraft={forgeDraft}
      onDone={msg=>{setSkills(true);setQuery('');setOffset(0);reload(n=>n+1);back();notify(msg);}}
      onApproved={(_skillId,version)=>{setSkills(true);setQuery('');setOffset(0);reload(n=>n+1);back();notify(`Approved v${version} in Project skills. It stays private until you share it.`);}}
      onCancel={back}/>}
    {view==='history' && historySkillId && <ForgeHistoryView id={id} skillId={historySkillId}
      onOpenDraft={draft=>{setSkills(true);openForge(draft);}}
      onChanged={msg=>{reload(n=>n+1);notify(msg);}}/>}
    {view==='list' && skills && <SkillShelf id={id} edit={openEditor} onForge={openForge} onHistory={openHistory}/>}
    {view==='list' && !skills && <>
      <div className="sk-nav">
      <label className="ev-search"><Search size={17}/><input type="search" maxLength={256} aria-label="Search knowledge"
        placeholder="Search this library" value={query} onChange={e=>{setQuery(e.target.value);setOffset(0);}}/></label>
        <button className="btn" onClick={()=>{clear();show('discover');}}><Compass size={15}/> Discover{discoveries>0&&<span className="ds-new">{discoveries} new</span>}</button>
        <button className="btn" onClick={()=>{clear();setSkills(true);}}><Layers size={15}/> Skills</button>
      </div>
      {!page ? !error && <p>Opening library…</p> : <>
        <div className="ev-meta"><span><HardDrive size={14}/>{page.total} {page.total===1?'entry':'entries'} · {bytes(page.bytes)} of 64 MiB</span>
          <span>{page.dailyFolder && 'Daily backups on · '}{page.dirty ? 'Changes to back up' : page.lastBackup ? 'Last backup '+last : 'On this device'}</span>
        </div>
        {!page.matches ? <div className="ev-empty">
          <BookOpen size={32} strokeWidth={1.35}/>
          <h2>{query?'No matching entries':'Start with one useful detail'}</h2>
          <p>{query?'Try another word or clear the search.':'Save a design decision, a link or the steps that fixed a tricky bug.'}</p>
          {!query && !!memory.length && <button className="btn" onClick={()=>openEditor()}>Choose from project memory</button>}
        </div> : page.entries.map(item=>{
          const Icon = icons[item.kind];
          return <button className="ev-row" key={item.id} onClick={()=>openEditor({
            kind:item.kind, title:item.title, body:item.body, source:item.source,
          },item.id)}>
            <Icon size={18}/><span><strong>{item.title}</strong><small>{item.body}</small></span>
            <small>{item.kind}</small><small>{new Date(item.updated).toLocaleDateString()}</small><ChevronRight size={15}/>
          </button>;
        })}
        {page.matches>20 && <div className="ev-pager">
          <button className="btn" disabled={!offset} onClick={()=>setOffset(offset-20)}><ArrowLeft size={14}/> Previous</button>
          {offset+1}–{offset+page.entries.length} of {page.matches}
          <button className="btn" disabled={offset+20>=page.matches} onClick={()=>setOffset(offset+20)}>Next <ArrowRight size={14}/></button>
        </div>}
        <p className="ev-help"><LockKeyhole size={13}/> Private by default. You choose which skills to share.</p>
      </>}
    </>}
    {view==='editor' && <form className="ev-form" onSubmit={e=>{
      e.preventDefault();
      void run(async()=>{
        await api.saveKnowledge(id,note,editing);
        if(note.kind!=='Skill')setSkills(false);
        setQuery(''); setOffset(0); back(); notify('Entry saved on this device.');
      });
    }}>
      {note.kind==='Skill'&&<p>Review this text before saving. Helm never runs scripts or installs dependencies from a skill. {editing?'Editing clears ratings and ends sharing.':'Include task keywords in the title and opening lines.'}</p>}
      {!editing && note.kind!=='Skill' && !note.source.startsWith('Evolve review · ') && !!memory.length && <label>Start from project memory
        <select className="select" value="" onChange={e=>{
          const item=memory.find(m=>m.id===e.target.value);
          if (item) setNote({...blank,title:item.title,body:item.content,source:'Project memory · '+item.category});
        }}><option value="">Choose a note to copy (optional)</option>
          {memory.map(item=><option value={item.id} key={item.id}>{item.title}</option>)}
        </select></label>}
      <div className="ev-fields">
        <label>Title<input className="input" required maxLength={160} autoFocus value={note.title}
          placeholder="What should you remember?" onChange={e=>setNote({...note,title:e.target.value})}/></label>
        <label>Type<select className="select" value={note.kind} onChange={e=>setNote({...note,kind:e.target.value as KnowledgeInput['kind']})}>
          {knowledgeKinds.map(k=><option key={k}>{k}</option>)}</select></label>
      </div>
      <label>Details<textarea className="input" required rows={8} maxLength={64000} placeholder="What worked, when to use it and what to avoid"
        value={note.body} onChange={e=>setNote({...note,body:e.target.value})}/></label>
      <label>Source (optional)<input className="input" maxLength={2048} placeholder="Link, author or file reference"
        value={note.source} onChange={e=>setNote({...note,source:e.target.value})}/></label>
      <div className="ev-buttons">
        <button className="btn btn-primary" disabled={busy || !note.title.trim() || !note.body.trim()}>Save entry</button>
        <button className="btn btn-ghost" type="button" disabled={busy} onClick={back}>Cancel</button>
        {editing && note.kind==='Note' && <button className="btn" type="button" disabled={busy}
          onClick={()=>openEditor({...note,kind:'Skill'})}>Copy as skill</button>}
        {editing && note.kind!=='Skill' && <button className="btn" type="button" disabled={busy}
          onClick={()=>void run(async()=>{const d=await api.startForgeFromEntry(id,editing);setSkills(true);openForge(d);})}>Turn into skill</button>}
        {editing && note.kind==='Skill' && <>
          <button className="btn" type="button" disabled={busy}
            onClick={()=>void run(async()=>{const d=await api.startForgeFromEntry(id,editing);setSkills(true);openForge(d);})}>Revise in Forge</button>
          <button className="btn" type="button" disabled={busy}
            onClick={()=>{setSkills(true);openHistory(editing);}}><History size={14}/> History</button>
        </>}
        {editing && <button disabled={busy} type="button" className="btn ev-delete" onClick={()=>{
          if (!confirmDelete) {setConfirmDelete(true);return;}
          void run(async()=>{ await api.removeKnowledge(id,editing); back(); notify('Entry deleted. Existing backups are unchanged.'); });
        }}><Trash2 size={14}/>{confirmDelete?'Confirm deletion':'Delete'}</button>}
      </div>
    </form>}
    {view==='backup' && page && <div className="ev-form">
      <p>Backups contain this project’s Evolve entries only. Files, chat history and account settings are excluded.</p>
      <div className="ev-info">
        <div><HardDrive size={16}/> {page.total} {page.total===1?'entry':'entries'} · {bytes(page.bytes)}<span>{page.lastBackup?'Last backup '+last:last}</span></div>
        {page.dailyFolder && <div><span>Daily · {page.dailyFolder}</span>
          <button className="btn" disabled={busy} onClick={()=>backup('disable')}>Turn off</button></div>}
      </div>
      <div className="ev-tabs">{(Object.keys(actions) as (keyof typeof actions)[]).map(action=>
        <button key={action} className="btn" disabled={busy} aria-pressed={action===mode}
          onClick={()=>{clear();setMode(action);}}>{actions[action]}</button>)}</div>
      <p>{mode==='daily'?'Save now, then once a day when entries change and Helm is open. Your system keychain protects the saved passphrase. Older files stay until you remove them.':
        mode==='save'?'Choose a local, external or synced folder. Helm encrypts and verifies each new file before saving it.':
        mode==='verify'?'Open and check a backup without changing your library.':
        'Choose a backup and confirm the merge. Your existing entries stay intact. Exact duplicates are skipped.'}</p>
      {mode==='daily' && !page.canSchedule ? <p role="status">Daily backups require a secure system keychain. Use Back up now instead.</p> :
      <form className="ev-form" onSubmit={e=>{e.preventDefault();backup(mode);}}>
        <div className="ev-fields ev-passwords">
          <label>Passphrase<input className="input" type="password" required minLength={12} maxLength={512} autoComplete={exporting?'new-password':'current-password'}
            placeholder="At least 12 characters" value={password} onChange={e=>setPassword(e.target.value)}/></label>
          {exporting && <label>Repeat passphrase<input className="input" type="password" required maxLength={512} autoComplete="new-password"
            value={repeat} onChange={e=>setRepeat(e.target.value)}/></label>}
        </div>
        {exporting && <p>{repeat && password!==repeat?'Passphrases do not match.':'Keep this passphrase somewhere safe. You need it to restore on another device.'}</p>}
        <div><button className="btn btn-primary" disabled={busy || password.trim().length<12 || (exporting && repeat!==password)}>
          {busy?'Working…':exporting?'Choose backup folder':'Choose backup file'}<ArrowRight size={14}/></button></div>
      </form>}
    </div>}
  </section>;
}
