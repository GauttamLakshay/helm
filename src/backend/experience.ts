import type { DatabaseSync } from 'node:sqlite';
import { appearance, type AppBuild, type Appearance, type Recipe } from '../shared/build';
import { lessonSource, type ProjectReview } from '../shared/experience';
import type { HelmDB } from './db';

function buildReview(build: AppBuild, parent?: AppBuild): ProjectReview {
  const tasks = build.tasks ?? [];
  const pending = tasks.filter(task=>!task.done);
  const evidence = [
    build.engine+' · '+build.calls+' AI request'+(build.calls===1?'':'s'),
    build.checks.length ? 'Passed checks · '+build.checks.join(', ') : 'No automated checks recorded',
  ];
  if (tasks.length) evidence.push('Manual checks · '+(tasks.length-pending.length)+' of '+tasks.length+' marked done');
  if (pending.length) evidence.push('Still to try · '+pending.map(t=>t.label).join(', '));
  if (build.design) {
    const look = build.design;
    evidence.push('Design · '+[look.font,look.density,look.radius+'px corners',look.accent].join(' / '));
    if (parent?.design) {
      const before = parent.design;
      const changed = (['font','density','radius','accent','dark'] as const)
        .filter(key=>before[key]!==look[key])
        .map(key=>key+' '+(before[key]??'default')+' → '+(look[key]??'default'));
      if (changed.length) evidence.push('Since the previous design · '+changed.join(', '));
    }
  }
  let suggestion = 'Which part would you use again?';
  if (build.origin==='reuse') suggestion='Helm reused a saved result. Which part is worth keeping as a starting point?';
  else if (build.calls>1) suggestion='This version needed a repair. Which requirement would you make clearer next time?';
  else if (build.origin==='edit') suggestion='Which visual change made the app easier to use?';
  else if (pending.length) suggestion='Try the remaining checks before treating this as a proven approach.';
  return {
    id:build.id,label:build.title || 'Browser app',date:build.createdAt,
    source:lessonSource(build.recipe ?? 'custom')+build.id,evidence,suggestion,
  };
}

// Only project-scoped metadata leaves this reader. Never read full task transcripts, prompts or source files.
export class ExperienceStore {
  constructor(private sql:DatabaseSync) {
    sql.exec(`CREATE TABLE IF NOT EXISTS personal_look (
      id INTEGER PRIMARY KEY CHECK(id=1), settings TEXT NOT NULL
    )`);
  }

  reviews(db: HelmDB, project:string):ProjectReview[] {
    if (!db.getProject(project)) throw new Error('Unknown project.');
    const builds = db.appBuilds(project);
    const reviews = builds.map(build=>buildReview(build,builds.find(b=>b.id===build.parent)));
    const journal = db.buildJournal(project);
    if (journal && (journal.step==='Failed'||journal.step==='Stopped')) {
      reviews.push({id:'attempt-'+journal.at, date:journal.at, label:journal.step+' build',
        source:lessonSource('custom')+journal.at,
        evidence:[journal.engine+' · '+journal.step,'No saved version from this attempt'],
        suggestion:'What would you change before trying again?'});
    }
    const runs = this.sql.prepare(`SELECT id,mode,status,coalesce(completed_at,started_at) AS date
      FROM workflow_runs WHERE project_id=? AND status IN ('completed','failed','cancelled')
      ORDER BY date DESC LIMIT 25`).all(project);
    const tasks = this.sql.prepare(`SELECT count(*) total, count(*) FILTER (WHERE status='completed') done,
      count(*) FILTER (WHERE status='failed') failed, coalesce(sum(max(attempts-1,0)),0) retries,
      count(reused_from_task_id) reused,
      count(*) FILTER (WHERE json_extract(test_result_json,'$.passed')=1) passed,
      count(*) FILTER (WHERE json_extract(test_result_json,'$.passed')=0) broken
      FROM tasks WHERE project_id=? AND run_id=?`);
    const usage = this.sql.prepare(`SELECT provider_id AS provider, model, simulated,
      count(*) n, count(*) FILTER (WHERE usage_available=1 AND input_tokens IS NOT NULL AND output_tokens IS NOT NULL) measured,
      sum(input_tokens) inputs, sum(output_tokens) outputs
      FROM usage_records WHERE project_id=? AND run_id=? GROUP BY provider_id,model,simulated ORDER BY n DESC LIMIT 10`);
    for (const run of runs) {
      const t = tasks.get(project,run.id)!;
      const evidence = [
        'Tasks · '+t.done+' of '+t.total+' completed, '+t.failed+' failed',
        'Retries · '+t.retries+'   /   Reused tasks · '+t.reused,
        t.passed || t.broken ? 'Task checks · '+t.passed+' passed, '+t.broken+' failed' : 'No task checks recorded',
      ];
      for (const u of usage.all(project,run.id)) {
        const detail = u.simulated ? 'simulated' : u.n===u.measured ? u.inputs+' input / '+u.outputs+' output tokens' : 'token totals unavailable';
        evidence.push(u.provider+' / '+u.model+' · '+detail);
      }
      reviews.push({id:String(run.id),label:run.mode+' workflow · '+run.status,date:String(run.date),
        source:lessonSource('workflow')+run.id,evidence,
        suggestion:t.failed || t.broken || t.retries ? 'What should change to avoid the same issue next time?'
          : 'Which step should become part of the next workflow?'});
    }
    return reviews.sort((a,b)=>b.date.localeCompare(a.date));
  }

  lessons(project:string, topic: Recipe | 'custom') {
    if (!['expenses','tasks','records','custom'].includes(topic)) throw new Error('Invalid lesson topic.');
    const prefix=lessonSource(topic);
    return this.sql.prepare(`SELECT id,title,substr(body,1,500) excerpt FROM evolve_notes
      WHERE project=? AND substr(source,1,length(?))=? ORDER BY updated DESC,id LIMIT 3`)
      .all(project,prefix,prefix) as unknown as {id:string; title:string; excerpt:string}[];
  }

  look(): Appearance | null {
    const row=this.sql.prepare('SELECT settings FROM personal_look WHERE id=1').get();
    return row ? appearance.parse(JSON.parse(String(row.settings))) : null;
  }

  remember(look: Appearance | null) {
    if (look === null) this.sql.exec('DELETE FROM personal_look');
    else {
      // A device-wide preference contains style values only. Discard titles and unknown fields.
      const style = appearance.parse({...look,title:''});
      this.sql.prepare('INSERT OR REPLACE INTO personal_look (id,settings) VALUES (1,?)').run(JSON.stringify(style));
    }
    return this.look();
  }
}
