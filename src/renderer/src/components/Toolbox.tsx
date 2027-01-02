import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ChevronRight, Activity, Check, CodeXml, Copy, FileCode2, ListFilter, RefreshCw, X } from 'lucide-react';
import type { CodeMap, LocalUsage, LogPreview, UsageHost } from '@shared/toolbox';
import { getBridgeAPI } from '../api';
import { formatTokens } from '../lib/format';
import './toolbox.css';

const message = (err: unknown) => String(err).replace(/^Error: Error invoking remote method '[^']+': Error: /, '');

function CopyText({text}: {text:string}) {
  const [state,setState] = useState('Copy');
  return <button className="btn btn-sm" title="Copy to clipboard" onClick={async () => {
    try { await navigator.clipboard.writeText(text); setState('Copied'); }
    catch { setState('Copy failed'); }
    setTimeout(() => setState('Copy'), 1500);
  }}>{state === 'Copied' ? <Check size={12}/> : <Copy size={12}/>}{state}</button>;
}

function MapPanel({id}: {id:string}) {
  const [map, setMap] = useState<CodeMap>();
  const [error,setError] = useState('');
  const [query,setQuery] = useState('');
  const [live,setLive] = useState(true);
  const [selected,setSelected] = useState('');
  const [busy,setBusy] = useState(false);
  const pending = useRef(false);
  const refresh = useCallback(async () => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try { setMap(await getBridgeAPI().codeMap(id)); setError(''); }
    catch (err) { setError(message(err)); }
    finally { setBusy(false); pending.current = false; }
  }, [id]);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => { if (!document.hidden) void refresh(); }, 15000);
    return () => clearInterval(timer);
  }, [refresh,live]);

  const term = query.trim().toLowerCase();
  const files = (map?.files ?? []).flatMap(file => {
    if (file.path.toLowerCase().includes(term)) return [file];
    const symbols = file.symbols.filter(s => s.name.toLowerCase().includes(term));
    return symbols.length ? [{...file, symbols}] : [];
  });
  const current = files.find(f => f.path === selected) ?? files[0];
  return <section className="tool-section">
    <div className="tool-row">
      <input type="search" className="input" placeholder="Find a file or symbol…" aria-label="Find a file or symbol"
        value={query} onChange={e => setQuery(e.target.value)}/>
      <label><input type="checkbox" checked={live} onChange={e => setLive(e.target.checked)}/> Refresh every 15s</label>
      <button className="btn" disabled={busy} onClick={refresh}><RefreshCw size={13}/>{busy ? 'Scanning…' : 'Refresh'}</button>
    </div>
    {error && <div role="alert">{error}</div>}
    {map && <>
      <div className="tool-muted">{files.length} files · {files.reduce((n,f) => n+f.symbols.length,0)} symbols
        {map.limited && ' · Partial index'}</div>
      {current ? <div className="surface-flush tool-map">
        <div className="tool-files">{files.map(f => <button key={f.path} title={f.path} aria-pressed={f.path === current.path}
          onClick={() => setSelected(f.path)}><FileCode2 size={14}/><span>{f.path}</span><small>{f.symbols.length}</small></button>)}</div>
        <div className="tool-symbols">
          <div className="tool-row"><strong>{current.path}</strong><span className="tag">{current.engine}</span></div>
          {!current.symbols.length && <p>No declarations found in this file.</p>}
          {current.symbols.map((symbol,i) => {
            const location = current.path + ':' + symbol.startLine + '-' + symbol.endLine;
            return <div className="tool-symbol" key={location + i}>
              <div className="tool-row"><span className="tool-kind">{symbol.kind}</span><b>{symbol.name}</b>
                <small>L{symbol.startLine}–{symbol.endLine}</small>
                <CopyText text={location + '\n' + symbol.signature}/></div>
              <code>{symbol.signature}</code>
            </div>;
          })}
        </div>
      </div> : <div className="surface">{term ? 'No matching files or symbols.' : 'No supported source files found.'}</div>}
      <details className="tool-muted"><summary>How the map works</summary>
        Tree-sitter reads Python, Go and Rust. The TypeScript compiler reads JS and TS.
        Copy includes the location and signature only. Scans cover up to 200 files and 3,000 symbols.
        The last scan reused {map.cached} files.</details>
    </>}
  </section>;
}

export function DeviceUsage() {
  const [usage,setUsage] = useState<LocalUsage>();
  const [busy,setBusy] = useState<UsageHost>();
  const [error,setError] = useState('');
  const load = async (host: UsageHost) => {
    setBusy(host); setError(''); setUsage(undefined);
    try { setUsage(await getBridgeAPI().localUsage(host)); }
    catch (err) { setError(message(err)); }
    finally { setBusy(undefined); }
  };
  const peak = Math.max(1,...usage?.days.map(d => d.totalTokens) ?? []);
  return <section className="tool-section surface">
    <div className="tool-row"><strong>AI usage on this device</strong><span className="tag">Last 7 days</span></div>
    <div className="tool-muted">Choose an app to see how much AI you used across all projects. These totals may include this project. They can’t tell you how much quota is left.</div>
    <div className="tool-row">{(['codex','claude'] as const).map(host =>
      <button key={host} className="btn" aria-pressed={usage?.host === host} disabled={!!busy} onClick={() => load(host)}>
        {busy === host ? 'Reading…' : host === 'codex' ? 'Codex' : 'Claude Code'}</button>)}</div>
    {error && <div role="alert">{error}</div>}
    {usage && (!usage.days.length ? <p>No recorded activity found for {usage.host} in this period.</p> : <>
      <div className="tool-row"><strong>{usage.host} · {usage.days.reduce((n,d) => n+d.totalTokens,0).toLocaleString()} tokens</strong></div>
      <table className="tool-usage"><thead><tr><th>Date</th><th>Input</th><th>Output</th><th>Cache read</th><th>Cache write</th><th>Total</th></tr></thead>
        <tbody>{usage.days.map(day => <tr key={day.date}><td>{day.date}</td>
          {[day.inputTokens,day.outputTokens,day.cacheReadTokens,day.cacheCreationTokens,day.totalTokens].map((n,i) =>
            <td key={i} title={n.toLocaleString()}>{formatTokens(n)}{i===4 && <i style={{width:(100*n/peak)+'%'}}/>}</td>)}</tr>)}</tbody>
      </table>
    </>)}
  </section>;
}

export function CompactLog({input,onNote}: {input:string; onNote?:(text:string)=>void}) {
  const [open,setOpen] = useState(false);
  const [error,setError] = useState('');
  const [preview,setPreview] = useState<LogPreview>();
  const [busy,setBusy] = useState(false);
  const run = async () => {
    setOpen(true); setPreview(undefined); setBusy(true); setError('');
    try { setPreview(await getBridgeAPI().summarizeLog(input)); }
    catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  };
  return <>
    <button className="btn btn-sm" disabled={busy || !input.trim()} title="Summarize log with local RTK" onClick={run}>
      <ListFilter size={13}/> Shorten log</button>
    {open && createPortal(<div className="modal-backdrop" onClick={e=>{if(e.target===e.currentTarget)setOpen(false);}}
      onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation(); setOpen(false);}}}>
      <section role="dialog" aria-modal="true" aria-label="Log summary" className="modal-card tool-section">
        <div className="tool-row"><strong>Log summary</strong>
          <button className="btn-icon" autoFocus title="Close summary" onClick={() => setOpen(false)}><X size={16}/></button></div>
        {busy && <span>Compressing locally…</span>}
        {error && <div role="alert">{error}</div>}
        {preview && <>
          <div>Estimated tokens · {preview.originalEstimate.toLocaleString()} → {preview.compactEstimate.toLocaleString()}</div>
          <div className="tool-muted">Review for missing details. The original is unchanged. No prompt has been sent.</div>
          <pre className="stream-pre">{preview.text}</pre>
          <div className="tool-row"><CopyText text={preview.text}/>
            {onNote && <button className="btn btn-primary" disabled={preview.text.length>12000}
              title="Up to 12,000 characters" onClick={() => {onNote(preview.text);setOpen(false);}}>New summary note</button>}</div>
        </>}
      </section>
    </div>,document.body)}
  </>;
}

const tools = [
  ['map', 'Explore the code', 'Find a file or function and copy its location.', CodeXml],
  ['usage', 'Check AI usage', 'See the past week of Codex or Claude Code activity.', Activity],
  ['log', 'Shorten a log', 'Pull errors and warnings out of long terminal output.', ListFilter],
] as const;

export function Toolbox({id}:{id:string}) {
  const [active,setActive] = useState('');
  const [input,setInput] = useState('');
  const current = tools.find(([key]) => key === active);
  if (!current) return <section className="tool-home">
    <h1>Tools</h1>
    <p>These tools run on your computer without using AI credits.</p>
    {tools.map(([key,title,description,Icon]) => <button key={key} onClick={() => setActive(key)}>
      <span className="tool-tile"><Icon size={21}/></span>
      <span><b>{title}</b><small>{description}</small></span><ChevronRight size={17}/>
    </button>)}
  </section>;
  return <div className="tool-section tool-detail">
    <div className="tool-row">
      <button className="btn btn-ghost" onClick={()=>setActive('')}><ArrowLeft size={15}/>All tools</button>
      <strong>{current[1]}</strong>
    </div>
    {active==='map' ? <MapPanel id={id}/> : active==='usage' ? <DeviceUsage/> :
      <div className="tool-section surface">
        <strong>Paste the output from your terminal</strong>
        <div className="tool-muted">Helm uses the RTK app on your computer to highlight errors and warnings. Pasted commands never run.</div>
        <textarea rows={12} className="textarea mono" placeholder="Paste up to 128,000 characters…" value={input}
          onChange={e=>setInput(e.target.value)} maxLength={128000}/>
        <div className="tool-row"><CompactLog input={input}/><span>{input.length.toLocaleString()} characters</span></div>
      </div>}
  </div>;
}
