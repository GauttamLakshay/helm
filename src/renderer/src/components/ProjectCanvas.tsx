import { CanvasBuildMap } from "./BuildMap";
import { CompactLog } from './Toolbox';
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  ArrowRight, Bot, Check, Copy, Globe, GripVertical, Link2, LoaderCircle,
  Maximize2, Minimize2, Minus, Play, Plus, Scan, StickyNote, X,
} from 'lucide-react';
import { cardLimit, sourceText, type CanvasCard, type WebFormat } from '@shared/canvas';
import type { AgentConfig, ProjectRecord, RelayWorker } from '@shared/types';
import { getBridgeAPI } from '../api';
import { canvasSession } from '../canvas-store';
import './project-canvas.css';

const W = 346, H = 390, gap = 44;
const labels = {agent:'Agent', web:'Web', note:'Note'};
const icons = {agent: Bot, web: Globe, note: StickyNote};
const limit = (n: number) => Math.max(-100000, Math.min(100000, n));
const scale = (n: number) => Math.max(0.25, Math.min(1.5, n));

function useWorkers(project: ProjectRecord, agents: AgentConfig[]) {
  const [workers, setWorkers] = useState<RelayWorker[]>([]);
  useEffect(() => {
    if (!project.relayOnly) return;
    let live = true;
    const api = getBridgeAPI();
    const refresh = () => void api.relayState(project.id).then(s => {
      if (live) setWorkers(s.workers);
    }).catch(() => { if (live) setWorkers([]); });
    refresh();
    const off = api.onRelayChange(refresh);
    const timer = setInterval(refresh, 6000);
    return () => {live = false; off(); clearInterval(timer);};
  }, [project.id, project.relayOnly]);
  return useMemo(() => {
    const channels = new Set(agents.filter(a => a.enabled && a.providerId === 'relay').map(a => a.model));
    return [...new Set(workers.filter(w => channels.has(w.channel))
      .flatMap(w => w.models.map(model => w.host + ' / ' + model)))];
  }, [agents, workers]);
}

type Drag = {id?: string; startX: number; startY: number; x: number; y: number};

export function ProjectCanvas({project, agents}: {project: ProjectRecord; agents: AgentConfig[]}) {
  const session = useMemo(() => canvasSession(project.id), [project.id]);
  const {board, hasObscura, errors, running, error, saving} = useSyncExternalStore(session.subscribe, session.snapshot);
  const options = useWorkers(project, agents);
  const viewport = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [front, setFront] = useState('');
  const [focus, setFocus] = useState('');
  const [preview, setPreview] = useState('');
  const [selection, setSelection] = useState<{id:string; text:string}>();
  const [copied, setCopied] = useState('');
  const [deleting, setDeleting] = useState('');
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {setFocus(''); setDeleting(''); setPreview('');}
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, []);
  if (!board) return <div className="canvas-message">{error || 'Opening canvas…'}</div>;
  const {cards, zoom, x, y} = board;
  const full = cards.length >= cardLimit;
  const fit = (items = cards) => {
    const view = viewport.current;
    if (!view || !items.length) return;
    const left = Math.min(...items.map(c => c.x)), top = Math.min(...items.map(c => c.y));
    const width = Math.max(...items.map(c => c.x)) + W - left;
    const height = Math.max(...items.map(c => c.y)) + H - top;
    const z = Math.min(1, scale(Math.min((view.clientWidth - 60) / width, (view.clientHeight - 60) / height)));
    session.update({zoom: z, x: limit((view.clientWidth - width*z)/2 - left*z), y: limit((view.clientHeight - height*z)/2 - top*z)});
  };
  const zoomAt = (value: number, cx = viewport.current!.clientWidth/2, cy = viewport.current!.clientHeight/2) => {
    const z = scale(value);
    session.update({zoom: z, x: limit(cx - (cx-x)*z/zoom), y: limit(cy - (cy-y)*z/zoom)});
  };
  const add = (kind: CanvasCard['kind'], source?: CanvasCard, input = '') => {
    if (full) return;
    const col = Math.max(2, Math.floor(viewport.current!.clientWidth / (W + gap)));
    let px = source ? source.x + W + gap : 0, py = source?.y ?? 0;
    for (let n = 1; cards.some(c => Math.abs(c.x-px) < W+8 && Math.abs(c.y-py) < H+8); n++) {
      if (source) py += H + gap;
      else {px = n % col * (W+gap); py = Math.floor(n/col) * (H+gap);}
    }
    const id = crypto.randomUUID();
    let number = 1;
    while (cards.some(c => c.title === labels[kind] + ' ' + number)) number++;
    const card: CanvasCard = {
      kind, id, x: limit(px), y: limit(py), source: source?.id ?? null, target: null,
      title: labels[kind] + ' ' + number, input, format: 'text', result: null,
    };
    const items = [...cards, card];
    session.update({cards: items});
    fit(items);
    setFocus(''); setFront(id); setSelection(undefined);
  };
  const start = (e: React.PointerEvent, c?: CanvasCard) => {
    if (focus || e.button !== 0) return;
    e.preventDefault();
    viewport.current!.setPointerCapture(e.pointerId);
    drag.current = {id: c?.id, startX:e.clientX, startY:e.clientY, x:c?.x ?? x, y:c?.y ?? y};
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const divisor = d.id ? zoom : 1;
    const offset = {x:limit(d.x+(e.clientX-d.startX)/divisor), y:limit(d.y+(e.clientY-d.startY)/divisor)};
    if (d.id) session.patch(d.id, offset);
    else session.update(offset);
  };
  const cardView = (c: CanvasCard) => {
    const Icon = icons[c.kind], busy = running.has(c.id), big = focus === c.id;
    const patch = (fields: Partial<CanvasCard>) => session.patch(c.id, fields);
    const selected = c.target ? c.target.host + ' / ' + c.target.model : '';
    const missing = !!selected && !options.includes(selected);
    const source = cards.find(item => item.id === c.source);
    const excerpt = sourceText(source);
    const blocked = c.kind === 'agent' ? !options.length || missing || !!(source && (!excerpt || running.has(source.id))) : !hasObscura;
    const reviewing = preview === c.id && !!source;
    const result = c.result;
    return <article key={c.id} className={'desk-card desk-' + c.kind + (big ? ' desk-focus' : '')}
      aria-label={c.title} onPointerDown={() => { setFront(c.id); if (deleting !== c.id) setDeleting(''); }}
      style={big ? undefined : {left:c.x, top:c.y, width:W, height:H, zIndex:front === c.id ? 2 : 1}}>
      <div className="desk-head">
        <span className="desk-grip" title="Drag card" onPointerDown={e => start(e, c)}><GripVertical size={16}/><Icon size={16}/></span>
        <input aria-label="Card title" maxLength={64} value={c.title} onChange={e => patch({title:e.target.value})}/>
        {busy && <LoaderCircle className="desk-spin" size={15}/>}
        <button className="btn-icon" title={big ? 'Restore' : 'Expand'} onClick={() => setFocus(big ? '' : c.id)}>
          {big ? <Minimize2 size={14}/> : <Maximize2 size={14}/>}</button>
        {deleting === c.id && <button className="btn btn-sm" disabled={busy} onClick={() => {
          session.remove(c.id); setDeleting(''); setFocus('');
        }}>Remove</button>}
        <button className="btn-icon" disabled={busy} title={deleting === c.id ? 'Keep card' : 'Remove card'}
          onClick={() => setDeleting(deleting === c.id ? '' : c.id)}><X size={15}/></button>
      </div>
      {c.kind === 'note' ? <textarea className="desk-paper" aria-label="Note" placeholder="Write a brief, decisions or a checklist…"
        maxLength={12000} value={c.input} onChange={e => patch({input:e.target.value})}/> :
        <>
          {c.kind === 'web' ? <>
            <input className="input" aria-label="Page URL" type="url" maxLength={2048} placeholder="https://example.org" disabled={busy}
              value={c.input} onChange={e => patch({input:e.target.value})}/>
            <div className="desk-line"><Globe size={14}/> Obscura
              <select className="select" aria-label="Capture format" value={c.format} disabled={busy} onChange={e => patch({format:e.target.value as WebFormat})}>
                <option value="text">Text</option><option value="markdown">Markdown</option><option value="links">Links</option>
              </select>
            </div>
          </> : <>
            <select className="select" aria-label="Agent model" disabled={busy} value={selected} onChange={e => {
              const [host, model] = e.target.value.split(' / ');
              patch({target: host ? {host,model} : null});
            }}>
              <option value="">Choose an AI for me</option>
              {missing && <option value={selected}>{selected} · unavailable</option>}
              {options.map(name => <option key={name}>{name}</option>)}
            </select>
            <div className="desk-line"><Link2 size={15}/>
              <select className="select" aria-label="Source card" disabled={busy} value={c.source ?? ''} onChange={e => {
                patch({source:e.target.value || null}); setPreview('');
              }}>
                <option value="">Prompt only</option>
                {cards.filter(item => item.id !== c.id).map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
              </select>
              {source && <button className="btn btn-sm" onClick={() => setPreview(reviewing ? '' : c.id)}>
                {reviewing ? 'Back' : 'Preview · ' + excerpt.length}</button>}
            </div>
          </>}
          <div className="desk-output" tabIndex={0} onMouseUp={e => {
            const range = window.getSelection();
            const text = range?.toString().trim();
            setSelection(result && !busy && !reviewing && text && range &&
              e.currentTarget.contains(range.anchorNode) && e.currentTarget.contains(range.focusNode)
              ? {id: c.id, text: text.slice(0,12000)} : undefined);
          }}>
            {reviewing ? <><strong>Linked excerpt · {excerpt.length} characters</strong>{excerpt || 'Source is empty.'}</>
              : busy ? (c.kind === 'web' ? 'Capturing page…' : 'Waiting for Local Relay…')
              : result ? <><strong>{result.label}{result.clipped && ' · truncated'}</strong>{result.text}</>
              : c.kind === 'web' ? (hasObscura ? 'Capture a public page as plain text. No model call.' :
                'Install Obscura on PATH and restart Helm. On Windows, keep the bundled DLLs beside obscura.exe.')
              : !options.length ? 'Use Connect AI at the top to add an assistant.'
              : source && !excerpt ? 'Add text or run the source card first.'
              : 'One request per run. Only your prompt and any linked excerpt are sent.'}
          </div>
          {errors[c.id] && !busy && <div className="desk-error" role="alert">{errors[c.id]}</div>}
          {c.kind === 'agent' && <textarea className="textarea" rows={2} aria-label="Agent prompt" maxLength={12000}
            placeholder="Give this agent a task…" disabled={busy} value={c.input} onChange={e => patch({input:e.target.value})}/>}
        </>}
      <div className="desk-line desk-foot">
        {c.kind === 'note' ? <span>{c.input.length.toLocaleString()} chars</span> :
          <button className="btn btn-sm btn-primary" disabled={busy || blocked || !c.input.trim()}
            onClick={() => {setPreview(''); setSelection(undefined); void session.run(c.id);}}><Play size={12}/>{c.kind === 'web' ? 'Capture' : 'Run'}</button>}
        {c.kind === 'note' && <CompactLog input={c.input} onNote={full ? undefined : text => add('note',undefined,text)}/>}
        {result && <button className="btn-icon" title="Copy result" onClick={async () => {
          await navigator.clipboard.writeText(result.text); setCopied(c.id); setTimeout(() => setCopied(''), 1500);
        }}>{copied === c.id ? <Check size={14}/> : <Copy size={14}/>}</button>}
        {selection?.id === c.id && !busy && !reviewing && <button className="btn btn-sm"
          title="Save selection as a note (up to 12,000 characters)" disabled={full}
          onClick={() => add('note', undefined, selection.text)}>Clip note</button>}
        {project.relayOnly && <button className="btn btn-sm" style={{marginLeft:'auto'}} disabled={full || busy}
          title="Create a linked agent. Review the first 2,400 characters before running."
          onClick={() => add('agent', c)}>Link agent <ArrowRight size={13}/></button>}
      </div>
    </article>;
  };

  return <section className="project-desk">
    <div className="desk-controls">
      {(['note','web','agent'] as const).map(kind => {
        const Icon = icons[kind], unavailable = kind === 'agent' && !project.relayOnly;
        return <button key={kind} className="btn" disabled={full || unavailable} onClick={() => add(kind)}
          title={unavailable ? 'Open a Local Relay project for agent cards' : 'Add ' + labels[kind]}>
          <Icon size={14}/>{labels[kind]}</button>;
      })}
      <CanvasBuildMap key={project.id} id={project.id}/>
      <span className="desk-status">{error ? 'Save failed' : full ? 'Card limit reached' : running.size ? running.size + ' working' : saving ? 'Saving…' : 'Saved locally'}</span>
      <button className="btn-icon" title="Zoom out" onClick={() => zoomAt(zoom-0.1)}><Minus size={15}/></button>
      <button className="btn btn-sm" title="Actual size" onClick={() => zoomAt(1)}>{Math.round(zoom*100)}%</button>
      <button className="btn-icon" title="Zoom in" onClick={() => zoomAt(zoom+0.1)}><Plus size={15}/></button>
      <button className="btn-icon" title="Fit cards" onClick={() => fit()}><Scan size={15}/></button>
    </div>
    {error && <div className="desk-error" role="alert">{error}</div>}
    <div ref={viewport} className="desk-view" style={{backgroundPosition:x+'px '+y+'px', backgroundSize:24*zoom+'px '+24*zoom+'px'}}
      onPointerDown={e => {if (e.currentTarget === e.target) {start(e);setDeleting('');}}}
      onPointerMove={move} onLostPointerCapture={() => drag.current = null}
      onWheel={e => {
        if (e.target !== e.currentTarget) return;
        const rect = e.currentTarget.getBoundingClientRect();
        zoomAt(zoom * Math.exp(-e.deltaY/800), e.clientX-rect.left, e.clientY-rect.top);
      }}>
      {!cards.length && <div className="desk-empty">
        <div><StickyNote/><ArrowRight size={15}/><Bot/><ArrowRight size={15}/><Globe/></div>
        <h2>Your canvas for {project.name}</h2>
        <p>Gather notes and web pages here.{project.relayOnly && ' Link a card to an AI when you want help.'}</p>
        <button className="btn btn-primary" onClick={() => add('note')}><Plus size={14}/> New note</button>
      </div>}
      <div className="desk-world" style={{transform:'translate('+x+'px,'+y+'px) scale('+zoom+')'}}>
        <svg width="1" height="1" style={{overflow:'visible',pointerEvents:'none'}} aria-hidden>
          <defs><marker id="canvas-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path fill="var(--ink-secondary)" d="M0 0L10 5L0 10Z"/></marker></defs>
          {cards.map(c => {
            const s = cards.find(parent => parent.id === c.source);
            if (!s) return null;
            if (Math.abs(c.x - s.x) < W && Math.abs(c.y - s.y) >= H) {
              const dir = c.y >= s.y ? 1 : -1;
              const x1 = s.x + W/2, x2 = c.x + W/2;
              const y1 = s.y + (dir > 0 ? H : 0), y2 = c.y + (dir > 0 ? 0 : H);
              const mid = (y1+y2)/2;
              return <path key={c.id} d={`M ${x1} ${y1} C ${x1} ${mid}, ${x2} ${mid}, ${x2} ${y2}`}
                fill="none" stroke="var(--ink-secondary)" strokeWidth={2} markerEnd="url(#canvas-arrow)"/>;
            }
            const dir = c.x >= s.x ? 1 : -1;
            const x1 = s.x + (dir > 0 ? W : 0), x2 = c.x + (dir > 0 ? 0 : W);
            const y1 = s.y + H/2, y2 = c.y + H/2;
            const dx = dir * Math.max(32, Math.abs(x2-x1)/2);
            return <path key={c.id} d={`M ${x1} ${y1} C ${x1+dx} ${y1}, ${x2-dx} ${y2}, ${x2} ${y2}`}
              fill="none" stroke="var(--ink-secondary)" strokeWidth={2} markerEnd="url(#canvas-arrow)"/>;
          })}
        </svg>
        {cards.filter(c => c.id !== focus).map(cardView)}
      </div>
      {focus && <div className="desk-overlay">{cards.filter(c => c.id === focus).map(cardView)}</div>}
    </div>
    <footer>Drag to move around · Scroll to zoom{project.relayOnly && ' · Links share up to 2,400 characters'}</footer>
  </section>;
}
