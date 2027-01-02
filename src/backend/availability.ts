import type { DatabaseSync } from 'node:sqlite';
import { assistantNames, type AvailabilityScope } from '../shared/availability';

const aliases = new Map([
  ['claude-api','claude'], ['anthropic','claude'], ['gemini-api','gemini'],
  ['openai','openai-api'], ['agy','antigravity'], ['local-gguf','gguf'],
]);

// Match known adapter IDs and CLI names. Treat other advertised hosts as distinct identities.
export function assistantId(raw: string) {
  const id = raw.trim().toLowerCase().replace(/[ _]+/g,'-').replace(/(-(?:cli|code|agent|sdk))+$/, '');
  return aliases.get(id) ?? id;
}

export class AvailabilityStore {
  constructor(private db:DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS assistant_off (
        scope TEXT NOT NULL, target TEXT NOT NULL, PRIMARY KEY(scope,target)
      );
      CREATE TRIGGER IF NOT EXISTS clear_project_access AFTER DELETE ON projects BEGIN
        DELETE FROM assistant_off WHERE scope=old.id;
      END;
    `);
  }

  blocked(project:string, target:string) {
    return !!this.db.prepare("SELECT 1 FROM assistant_off WHERE scope IN ('',?) AND target=?")
      .get(project,assistantId(target));
  }

  restricted(project:string) {
    return !!this.db.prepare("SELECT 1 FROM assistant_off WHERE scope IN ('',?) LIMIT 1").get(project);
  }

  require(project:string, target:string) {
    if (this.blocked(project,target)) throw new Error(target+' is off. Check Team → AI access.');
  }

  private checkProject(project:string) {
    if (!project || !this.db.prepare('SELECT 1 FROM projects WHERE id=?').get(project)) throw new Error('Unknown project.');
  }

  list(project:string, extra:string[]) {
    this.checkProject(project);
    const targets = new Set([...Object.keys(assistantNames), ...extra.map(assistantId)]);
    const rows = this.db.prepare("SELECT scope,target FROM assistant_off WHERE scope IN ('',?)").all(project);
    for (const row of rows) targets.add(String(row.target));
    return [...targets].filter(t=>t && t!=='mock').map(target=>({
      target,
      globalOff:rows.some(row=>row.scope==='' && row.target===target),
      projectOff:rows.some(row=>row.scope===project && row.target===target),
    }));
  }

  set(project:string, scope:AvailabilityScope, raw:string, off:boolean) {
    this.checkProject(project);
    const target = assistantId(raw);
    if (!['project','global'].includes(scope) || typeof off!=='boolean' ||
        !/^[a-z][a-z0-9-]{0,63}$/.test(target) || target==='mock') throw new Error('Invalid availability setting.');
    const key = scope==='global' ? '' : project;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (off) {
        this.db.prepare('INSERT OR IGNORE INTO assistant_off(scope,target) VALUES(?,?)').run(key,target);
        const jobs = this.db.prepare(`SELECT id,to_agent FROM native_tasks WHERE (?='' OR project_id=?)
          AND status IN ('pending','accepted','in_progress')`).all(key,key);
        const now = new Date().toISOString();
        for (const job of jobs) {
          if (assistantId(String(job.to_agent))===target) {
            this.db.prepare("UPDATE native_tasks SET status='cancelled',error='Assistant turned off',updated_at=?,completed_at=? WHERE id=?")
              .run(now,now,job.id);
          }
        }
      } else this.db.prepare('DELETE FROM assistant_off WHERE scope=? AND target=?').run(key,target);
      this.db.exec('COMMIT');
    } catch(err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }
}
