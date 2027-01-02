import type { DatabaseSync } from 'node:sqlite';
import { defaults, type DiscoveryItem, type DiscoverySettings, type DiscoveryState } from '../shared/discovery';
import type { KnowledgeInput } from '../shared/evolve';
import type { HelmDB } from './db';
import { download, feeds, parseFeed, readCandidate, settingsSchema, type Candidate, type Feed, type Loader } from './discovery-feeds';

export const DAY=86400000;
type StoredItem=DiscoveryItem & Pick<Candidate,'blob'>;
type Inbox={
  settings:DiscoverySettings;
  last:number|null;
  reports:DiscoveryState['reports'];
  items:StoredItem[];
  decisions:Record<string,'saved'|'hidden'>;
  seen:Record<string,string[]>;
};
const ignore=new Set('build make create new with for from and the this that use using what when app next time keep change before after have try called your project more should'.split(' '));
function words(text:string) {
  return (text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu)??[])
    .filter(s=>s.length>=2&&s.length<=32&&!ignore.has(s));
}
const broad=new Set(['game','games','3d','2d','app','ui','design','video','audio','web','development','tool','tools','assets']);
function scoreItems(feed:Feed,candidates:Candidate[],focus:string,history:string,now:number) {
  const explicit=new Set(words(focus).slice(0,24));
  const keywords=new Set([...explicit,...words(history).slice(0,48)]);
  return candidates.map(item=>{
    const title=words(item.title),body=words(item.description),tags=words(feed.tags);
    let score=0;
    const matched:string[]=[];
    for(const term of keywords) {
      const hit=(v:string)=>v===term||term.length>=3&&(v.startsWith(term)||term===v+'s');
      const weight=title.some(hit)?8:body.some(hit)?3:tags.some(hit)?1:0;
      if(!weight)continue;
      const specificity=broad.has(term)?1:2;
      score+=weight*(explicit.has(term)?3:1)*specificity;
      matched.push(term);
    }
    const reason=matched.length?'Matches '+matched.slice(0,4).join(', '):'Explore · '+item.author;
    return {...item,reason,score,found:now,fresh:false};
  }).sort((a,b)=>b.score-a.score);
}

function failure(err:unknown) {
  const message=err instanceof Error?err.message:'';
  if(/^HTTP \d{3}$|^Index too large$|^Incomplete index$|^No supported entries$/.test(message))return message;
  return 'Could not read source';
}

export class Discovery {
  private jobs=new Map<string,AbortController>();
  private closed=false;
  private ticking=false;
  constructor(private sql:DatabaseSync,private db:HelmDB,private load:Loader=download) {
    sql.exec(`CREATE TABLE IF NOT EXISTS discovery (
      project TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
      due INTEGER, data TEXT NOT NULL
    )`);
  }

  private inbox(project:string):Inbox {
    if(!this.db.getProject(project))throw new Error('Unknown project.');
    const row=this.sql.prepare('SELECT data FROM discovery WHERE project=?').get(project);
    return row?JSON.parse(String(row.data)):{settings:defaults,last:null,items:[],reports:[],decisions:{},seen:{}};
  }
  private write(project:string,box:Inbox) {
    const due=box.settings.daily?(box.last===null?0:box.last+DAY):null;
    this.sql.prepare('INSERT OR REPLACE INTO discovery(project,due,data) VALUES(?,?,?)')
      .run(project,due,JSON.stringify(box));
  }
  state(project:string):DiscoveryState {
    const {settings,last,reports,items,decisions}=this.inbox(project);
    return {settings,last,reports,running:this.jobs.has(project),
      items:items.filter(i=>decisions[i.key]!=='saved').map(({blob,...item})=>({...item,hidden:decisions[item.key]==='hidden'}))};
  }
  configure(project:string,raw:unknown) {
    if(this.jobs.has(project))throw new Error('Stop the current check before changing sources.');
    const parsed=settingsSchema.safeParse(raw);
    if(!parsed.success)throw new Error('Choose a source or enter a public GitHub repository as owner/repo.');
    const box=this.inbox(project);
    const settings=parsed.data;
    const active=new Set(feeds(settings).map(f=>f.id));
    box.items=box.items.filter(i=>active.has(i.channel));
    box.reports=box.reports.filter(r=>active.has(r.channel));
    box.seen=Object.fromEntries(Object.entries(box.seen??{}).filter(([id])=>active.has(id)));
    box.settings=settings;
    this.write(project,box);
  }
  private decide(project:string,box:Inbox,key:string,value:'saved'|'hidden'|null) {
    delete box.decisions[key];
    if(value)box.decisions[key]=value;
    const keys=Object.keys(box.decisions);
    if(keys.length>1500)delete box.decisions[keys[0]];
    this.write(project,box);
  }
  private resolve(project:string,key:string) {
    const box=this.inbox(project);
    const item=box.items.find(i=>i.key===key);
    if(!item||box.decisions[key]==='saved')throw new Error('This result is no longer in the inbox.');
    return {box,item};
  }
  dismiss(project:string,key:string,hide:boolean) {
    const {box}=this.resolve(project,key);
    this.decide(project,box,key,hide?'hidden':null);
  }
  async preview(project:string,key:string) {
    const {item}=this.resolve(project,key);
    const draft=await readCandidate(item,this.load,AbortSignal.timeout(15000));
    if(this.closed||this.resolve(project,key).item.link!==item.link)throw new Error('Result changed. Try again.');
    return draft;
  }
  save(project:string,key:string,entry:KnowledgeInput) {
    const {box,item}=this.resolve(project,key);
    if(entry.source!==item.link||entry.kind!==(item.kind==='Skill'?'Skill':'Source'))
      throw new Error('The source changed. Review it again.');
    this.db.evolve.save(project,entry);
    this.decide(project,box,key,'saved');
  }

  scan(project:string) {
    return this.runScan(project);
  }

  private async runScan(project:string,batch?:Map<string,Buffer>) {
    if(this.closed||this.jobs.has(project))return;
    const start=this.inbox(project);
    const controller=new AbortController();
    const active=()=>!controller.signal.aborted&&!this.closed&&this.jobs.get(project)===controller;
    this.jobs.set(project,controller);
    try {
      const builds=this.db.appBuilds(project).slice(0,3);
      const checks=builds.flatMap(b=>b.tasks?.filter(t=>!t.done).map(t=>t.label)??[]);
      const notes=this.sql.prepare(`SELECT substr(body,1,500) body FROM evolve_notes
        WHERE project=? AND kind='Note' AND source LIKE 'Evolve review · %' ORDER BY updated DESC LIMIT 3`).all(project);
      const history=[...checks,...builds.map(b=>b.title),...notes.map(n=>String(n.body).split('Recorded evidence')[0])].join(' ');
      const results:StoredItem[]=[];
      const reports:DiscoveryState['reports']=[];
      const sources=feeds(start.settings);
      const seen={...start.seen};
      const previous=new Map(start.items.map(i=>[i.key,i]));
      const worker=async()=>{
        while(active()) {
          const feed=sources.shift();
          if(!feed)return;
          try {
            const bytes=batch?.get(feed.url)??await this.load(feed.url,controller.signal,768*1024);
            if(!active())return;
            const data=parseFeed(feed,bytes.toString('utf8'));
            // The batch holds only downloaded public bytes. Ranking and decisions remain project-specific.
            batch?.set(feed.url,bytes);
            const ranked=scoreItems(feed,data,start.settings.topics,history,Date.now());
            // Remember even candidates below the display cut-off, so rotating pages do not look like new finds.
            const past=new Set(seen[feed.id]);
            seen[feed.id]=data.map(i=>i.key.slice(0,20));
            for(const item of ranked) {
              item.found=previous.get(item.key)?.found??item.found;
              item.fresh=past.size>0&&!past.has(item.key.slice(0,20));
            }
            ranked.sort((a,b)=>b.score-a.score||Number(b.fresh)-Number(a.fresh));
            results.push(...ranked.filter(i=>!start.decisions[i.key]).slice(0,24),
              ...ranked.filter(i=>start.decisions[i.key]==='hidden').slice(0,24));
            reports.push({channel:feed.id,count:data.length});
          } catch(err) {
            if(!active())return;
            results.push(...start.items.filter(i=>i.channel===feed.id));
            reports.push({channel:feed.id,count:0,error:failure(err)});
          }
        }
      };
      await Promise.all([worker(),worker()]);
      if(!active()||!this.db.getProject(project))return;
      const box=this.inbox(project);
      const unique=new Map<string,StoredItem>();
      for(const item of results.sort((a,b)=>b.score-a.score||Number(!!b.fresh)-Number(!!a.fresh)||a.title.localeCompare(b.title))) {
        if(!unique.has(item.key))unique.set(item.key,item);
      }
      this.write(project,{...box,last:Date.now(),reports,seen,items:[...unique.values()]});
    } finally {if(this.jobs.get(project)===controller)this.jobs.delete(project);}
  }

  stop(project:string) {
    if(!this.jobs.has(project))return;
    if(!this.closed)this.sql.prepare('UPDATE discovery SET due=? WHERE project=? AND due IS NOT NULL').run(Date.now()+DAY,project);
    this.jobs.get(project)?.abort();
    this.jobs.delete(project);
  }
  async tick() {
    if(this.closed||this.ticking)return;
    this.ticking=true;
    try {
      const rows=this.sql.prepare('SELECT project FROM discovery WHERE due<=? ORDER BY due LIMIT 4').all(Date.now());
      const batch=new Map<string,Buffer>();
      for(const row of rows) {
        if(this.closed)return;
        const id=String(row.project);
        if(this.sql.prepare('SELECT 1 FROM discovery WHERE project=? AND due<=?').get(id,Date.now()))
          await this.runScan(id,batch);
      }
    } finally {this.ticking=false;}
  }
  close() {
    this.closed=true;
    for(const id of this.jobs.keys())this.stop(id);
  }
}
