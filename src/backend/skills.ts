import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { KnowledgeEntry } from '../shared/evolve';
import type { SkillResult } from '../shared/skills';
import type { SecurityGuard } from './security';

const workId=z.string().min(1).max(128);
const query=z.strictObject({
  text:z.string().max(2400), offset:z.number().int().min(0).max(1000000).default(0),
  work:workId.optional(), suggest:z.boolean().default(false),
});
const stop=new Set('a an the for my me in on as it or and of to from with this that is be make build create add please want need app application using use should can i you your help do'.split(' '));
function words(text:string) {
  return text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
}

function rank(terms:string[],heading:string,intro:string,good:number,bad:number) {
  const title=terms.length?words(heading):[];
  const body=terms.length?words(intro):[];
  const matches:string[]=[];
  let weight=0;
  for(const term of terms) {
    const match=(word:string)=>word===term || (term.length>=3 && (word.startsWith(term)||term===word+'s'));
    const value=title.some(match)?3:body.some(match)?1:0;
    if(value) { weight+=value; matches.push(term); }
  }
  // Feedback breaks relevance ties. No number of votes promotes an unrelated skill.
  return {matches,score:weight+(good+1)/(good+bad+2)};
}

function preview(item:KnowledgeEntry,guard:SecurityGuard) {
  const body=Array.from(guard.redact(item.body).text);
  return {title:guard.redact(item.title).text,excerpt:body.slice(0,420).join(''),shortened:body.length>420};
}

export interface SkillForgeHook {
  recordRating(project: string, skillId: string, work: string, verdict: 'helped' | 'missed' | null): void;
  skillMeta(project: string, skillId: string, digest?: string): Partial<Pick<SkillResult, 'version' | 'verificationState' | 'licenseKnown' | 'limitation' | 'hasPendingDraft' | 'lintErrors' | 'lintWarnings'>>;
}

export class SkillStore {
  private forgeHook?: SkillForgeHook;

  constructor(private sql:DatabaseSync) {
    sql.exec(`
      CREATE INDEX IF NOT EXISTS evolve_skills ON evolve_notes(project,updated DESC) WHERE kind='Skill';
      CREATE TABLE IF NOT EXISTS skill_results (
        note TEXT NOT NULL REFERENCES evolve_notes(id) ON DELETE CASCADE,
        work TEXT NOT NULL, verdict TEXT NOT NULL CHECK(verdict IN ('helped','missed')),
        PRIMARY KEY(note,work)
      );
      CREATE TEMP TABLE IF NOT EXISTS shared_skills (
        note TEXT PRIMARY KEY, updated TEXT NOT NULL, digest TEXT NOT NULL,
        title TEXT NOT NULL, excerpt TEXT NOT NULL, expires INTEGER NOT NULL
      );
      CREATE TEMP TRIGGER IF NOT EXISTS stop_skill_sharing AFTER UPDATE ON main.evolve_notes
        BEGIN DELETE FROM shared_skills WHERE note=old.id; END;
      CREATE TEMP TRIGGER IF NOT EXISTS remove_skill_share AFTER DELETE ON main.evolve_notes
        BEGIN DELETE FROM shared_skills WHERE note=old.id; END;
      CREATE TRIGGER IF NOT EXISTS skill_reset AFTER UPDATE OF digest ON evolve_notes
        WHEN old.digest <> new.digest BEGIN DELETE FROM skill_results WHERE note=old.id; END;
    `);
  }

  attachForge(hook: SkillForgeHook) {
    this.forgeHook = hook;
  }

  private checkWork(project:string, work:string) {
    const found=this.sql.prepare(`SELECT 1 FROM app_builds WHERE project_id=? AND id=?
      UNION ALL SELECT 1 FROM workflow_runs WHERE project_id=? AND id=? AND status IN ('completed','failed','cancelled')`)
      .get(project,work,project,work);
    if (!found) throw new Error('Choose a saved build or finished workflow from this project.');
  }

  rate(project:string,id:string,updated:string,work:string,raw:unknown) {
    const verdict=z.enum(['helped','missed']).nullable().parse(raw);
    this.sql.exec('BEGIN IMMEDIATE');
    try {
      this.checkWork(project,workId.parse(work));
      if (!this.sql.prepare("SELECT 1 FROM evolve_notes WHERE project=? AND id=? AND updated=? AND kind='Skill'")
          .get(project,id,updated)) throw new Error('This skill changed. Refresh and review it again.');
      if (verdict===null) this.sql.prepare('DELETE FROM skill_results WHERE note=? AND work=?').run(id,work);
      else this.sql.prepare(`INSERT INTO skill_results VALUES(?,?,?)
        ON CONFLICT(note,work) DO UPDATE SET verdict=excluded.verdict`).run(id,work,verdict);
      this.forgeHook?.recordRating(project,id,work,verdict);
      this.sql.exec('COMMIT');
    } catch(err) { this.sql.exec('ROLLBACK'); throw err; }
  }

  read(project:string,id:string) {
    const item=this.sql.prepare("SELECT id,title,kind,body,source,updated FROM evolve_notes WHERE project=? AND id=? AND kind='Skill'")
      .get(project,id);
    if(!item)throw new Error('Skill no longer available.');
    return item as unknown as KnowledgeEntry;
  }

  // Grants exist only on the desktop database connection. Neither bridge has a grant endpoint.
  share(project:string,id:string,raw:unknown,guard:SecurityGuard) {
    const note=this.read(project,id);
    if(raw===null) {
      this.sql.prepare('DELETE FROM shared_skills WHERE note=?').run(id);
      return;
    }
    const request=z.strictObject({title:z.string(),updated:z.string(),excerpt:z.string()}).parse(raw);
    const content=preview(note,guard);
    if(request.updated!==note.updated||request.title!==content.title||request.excerpt!==content.excerpt)
      throw new Error('Preview changed. Open the skill again.');
    this.sql.prepare('DELETE FROM shared_skills WHERE expires<=?').run(Date.now());
    this.sql.prepare(`INSERT OR REPLACE INTO shared_skills
      SELECT id,updated,digest,?,?,? FROM evolve_notes WHERE project=? AND id=? AND updated=? AND kind='Skill'`)
      .run(content.title,content.excerpt,Date.now()+3600000,project,id,note.updated);
  }

  // Search only approved text. Body tails, prompts, sources and private skills cannot affect matches.
  shared(project:string,input:unknown,guard:SecurityGuard) {
    const text=z.string().trim().min(1).max(512).parse(input);
    const terms=[...new Set(words(text).filter(t=>!stop.has(t)&&t.length>1))].slice(0,24);
    if(!terms.length)return [];
    const rows=this.sql.prepare(`SELECT s.title,s.excerpt,
        (SELECT count(*) FROM skill_results WHERE note=n.id AND verdict='helped') good,
        (SELECT count(*) FROM skill_results WHERE note=n.id AND verdict='missed') bad
      FROM shared_skills s JOIN evolve_notes n ON n.id=s.note AND n.digest=s.digest AND n.updated=s.updated
      WHERE n.project=? AND n.kind='Skill' AND s.expires>? ORDER BY n.updated DESC,n.id`);
    const result:{title:string;excerpt:string;score:number}[]=[];
    for(const row of rows.iterate(project,Date.now())){
      const title=guard.redact(String(row.title)).text;
      const excerpt=guard.redact(String(row.excerpt)).text;
      const {matches,score}=rank(terms,title,excerpt,Number(row.good),Number(row.bad));
      if(matches.length)result.push({title,excerpt,score});
    }
    return result.sort((a,b)=>b.score-a.score).slice(0,3).map(({title,excerpt})=>({title,excerpt}));
  }

  stopSharing(project:string) {
    this.sql.prepare('DELETE FROM shared_skills WHERE note IN (SELECT id FROM evolve_notes WHERE project=?)').run(project);
  }

  find(project:string,raw:unknown,guard:SecurityGuard) {
    const {text,offset,work,suggest}=query.parse(raw);
    if(work)this.checkWork(project,work);
    const terms=[...new Set(words(text).filter(t=>!suggest || (!stop.has(t)&&t.length>1)))].slice(0,24);
    if(suggest&&!terms.length)return {items:[],total:0,shared:0,nextExpiry:null};
    const limit=suggest?3:10;
    const hits:{id:string;score:number;matches:string[]}[]=[];
    let total=0;
    // Only scan the title and introduction. Keep a bounded page of the strongest matches.
    const rows=this.sql.prepare(`SELECT n.id,n.title,substr(n.body,1,1600) intro,
        (SELECT count(*) FROM skill_results WHERE note=n.id AND verdict='helped') good,
        (SELECT count(*) FROM skill_results WHERE note=n.id AND verdict='missed') bad
      FROM evolve_notes n WHERE n.project=? AND n.kind='Skill' ORDER BY n.updated DESC,n.id`);
    for(const row of rows.iterate(project)) {
      const {matches,score}=rank(terms,String(row.title),String(row.intro),work?0:Number(row.good),work?0:Number(row.bad));
      if(terms.length&&!matches.length)continue;
      total++;
      const hit={id:String(row.id),matches,score};
      if(hits.length===offset+limit&&hits[hits.length-1].score>=score)continue;
      let lo=0, hi=hits.length;
      while(lo<hi) {
        const mid=(lo+hi)>>>1;
        if(hits[mid].score<score)hi=mid;else lo=mid+1;
      }
      hits.splice(lo,0,hit);
      if(hits.length>offset+limit)hits.pop();
    }
    const stats=this.sql.prepare(`SELECT count(*) FILTER (WHERE verdict='helped') helped,
      count(*) FILTER (WHERE verdict='missed') missed,max(CASE WHEN work=? THEN verdict END) verdict
      FROM skill_results WHERE note=?`);
    const expires=this.sql.prepare('SELECT expires FROM shared_skills WHERE note=? AND updated=? AND expires>?');
    const digestOf=this.sql.prepare("SELECT digest FROM evolve_notes WHERE project=? AND id=? AND kind='Skill'");
    const items:SkillResult[]=hits.slice(offset).map(({id,matches})=>{
      const item=this.read(project,id);
      const digestRow=digestOf.get(project,id);
      const meta=this.forgeHook?.skillMeta(project,id,digestRow?String(digestRow.digest):undefined)??{};
      const result=stats.get(work??null,id)!;
      const until=expires.get(id,item.updated,Date.now())?.expires;
      return {id,...preview(item,guard),updated:item.updated,
        matches,helped:Number(result.helped),missed:Number(result.missed),verdict:result.verdict as SkillResult['verdict'],
        sharedUntil:until?Number(until):null,...meta};
    });
    const active=this.sql.prepare(`SELECT count(*) count,min(s.expires) expiry
      FROM shared_skills s JOIN evolve_notes n ON n.id=s.note AND n.digest=s.digest AND n.updated=s.updated
      WHERE n.project=? AND s.expires>?`).get(project,Date.now())!;
    return {items,total,shared:Number(active.count),nextExpiry:active.expiry?Number(active.expiry):null};
  }
}
