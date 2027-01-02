import React, { useEffect, useRef, useState } from 'react';
import {
  Activity, BookOpen, Blocks, Brain, ChevronDown, Eye, FlaskConical, GitCompareArrows,
  LayoutDashboard, MessageCircle, Radio, Workflow, Wrench,
} from 'lucide-react';

const main = [
  ['build', 'Build', Blocks],
  ['head', 'Chat', MessageCircle],
  ['canvas', 'Canvas', LayoutDashboard],
  ['toolbox', 'Tools', Wrench],
] as const;

const more = [
  ['workflow','Workflow',Workflow,'Plan and run a series of tasks'],
  ['changes','Changes',GitCompareArrows,'Review edits and run tests'],
  ['timeline','Activity',Radio,'See what happened'],
  ['usage','Usage',Activity,'Review tokens and budgets'],
  ['evolve','Evolve',BookOpen,'Keep knowledge and encrypted backups'],
  ['memory','Memory',Brain,'Manage saved project notes'],
  ['supervisor','Supervisor',Eye,'Review work that needs attention'],
  ['benchmarks','Benchmarks',FlaskConical,'Compare AI performance'],
] as const;

export type TabId = typeof main[number][0] | typeof more[number][0] | 'providers';

export function ProjectNav({tab, select, exceptions, changes}: {
  tab:TabId; select:(tab:TabId)=>void; exceptions:number; changes:number;
}) {
  const [open,setOpen] = useState(false);
  const group = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const current = more.find(([id]) => tab === id);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => { if (!group.current?.contains(e.target as Node)) setOpen(false); };
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setOpen(false); trigger.current?.focus(); }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  return <nav aria-label="Project" className="project-nav">
    {main.map(([id,name,Icon]) => <button key={id} data-tab={id} aria-current={tab===id ? 'page' : undefined}
      onClick={() => {setOpen(false);select(id);}}><Icon size={16}/>{name}</button>)}
    <div ref={group} className="extra-nav" onBlur={e => {if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);}}>
      <button ref={trigger} aria-expanded={open} aria-current={current ? 'page' : undefined} onClick={() => setOpen(!open)}>
        {current?.[1] ?? 'More'}{exceptions > 0 && <span className="tag tag-warn">{exceptions}</span>}<ChevronDown size={14}/>
      </button>
      <div className="project-menu" hidden={!open}>
        {more.map(([id,name,Icon,description]) => <button key={id} data-tab={id} aria-current={id === tab ? 'page' : undefined}
          onClick={() => {setOpen(false);select(id);trigger.current?.focus();}}>
          <Icon size={17}/><span>{name}<small>{description}</small></span>
          {id==='changes' && changes>0 && <span className="tab-count">{changes}</span>}
          {id==='supervisor' && exceptions>0 && <span className="tag tag-warn">{exceptions}</span>}
        </button>)}
      </div>
    </div>
  </nav>;
}
