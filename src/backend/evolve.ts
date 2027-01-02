import type { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { knowledgeKinds, type KnowledgeEntry, type KnowledgeInput } from '../shared/evolve';
import type { RevisionBackup } from './forge';

const text = (max: number) => z.string().trim().max(max).refine(s => !s.includes('\0'));
const input = z.strictObject({
  kind: z.enum(knowledgeKinds),
  title: text(160).min(1),
  body: text(64000).min(1),
  source: text(2048),
});
const entry = input.extend({ updated: z.iso.datetime() });
export const snapshotV1Schema = z.strictObject({
  version: z.literal(1),
  project: z.string().max(4096),
  created: z.iso.datetime(),
  entries: z.array(entry),
});
export const snapshotSchema = snapshotV1Schema;
export type SnapshotV1 = z.infer<typeof snapshotV1Schema>;
export type SnapshotV2 = {
  version: 2;
  project: string;
  created: string;
  entries: SnapshotV1['entries'];
  skillRevisions: RevisionBackup[];
};
export type Snapshot = SnapshotV1 | SnapshotV2;

export interface EvolveForgeHook {
  beforeDirectEdit?(project: string, skillId: string): void;
  afterDirectEdit?(project: string, skillId: string): void;
  exportRevisions(project: string): RevisionBackup[];
  importRevisions(project: string, revisions: RevisionBackup[]): number;
}

// Keep both the file reader and the largest possible export bounded.
export const MAX_PAYLOAD = 64 * 1024 * 1024;
type Settings = {
  revision: number;
  saved: number;
  lastBackup: string | null;
  folder: string | null;
  secret: string | null;
  error: string | null;
  lastDaily: string | null;
};
function digest({ kind, title, body, source }: KnowledgeInput) {
  return createHash('sha256').update(JSON.stringify([kind, title, body, source])).digest('hex');
}

export class EvolveStore {
  private readonly fts: boolean;
  private forgeHook?: EvolveForgeHook;

  constructor(private db: DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS evolve_notes (
        rowid INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, project TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, source TEXT NOT NULL,
        updated TEXT NOT NULL, digest TEXT NOT NULL, bytes INTEGER NOT NULL,
        UNIQUE(project,digest)
      );
      CREATE INDEX IF NOT EXISTS evolve_recent ON evolve_notes(project,updated DESC,id);
      CREATE TABLE IF NOT EXISTS evolve_settings (
        project TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
        revision INTEGER NOT NULL DEFAULT 0, saved INTEGER NOT NULL DEFAULT 0,
        lastBackup TEXT, folder TEXT, secret TEXT, error TEXT, lastDaily TEXT, dailyRevision INTEGER
      );
    `);
    this.fts = !!db.prepare("SELECT sqlite_compileoption_used('ENABLE_FTS5') AS ok").get()?.ok;
    if (this.fts) {
      const rebuild = !db.prepare("SELECT 1 FROM sqlite_master WHERE name='evolve_search'").get();
      db.exec(`
        CREATE VIRTUAL TABLE IF NOT EXISTS evolve_search USING fts5(title, body, source, kind);
        CREATE TRIGGER IF NOT EXISTS evolve_insert AFTER INSERT ON evolve_notes BEGIN
          INSERT INTO evolve_search(rowid,title,body,source,kind) VALUES(new.rowid,new.title,new.body,new.source,new.kind);
        END;
        CREATE TRIGGER IF NOT EXISTS evolve_delete AFTER DELETE ON evolve_notes BEGIN
          DELETE FROM evolve_search WHERE rowid=old.rowid;
        END;
        CREATE TRIGGER IF NOT EXISTS evolve_update AFTER UPDATE ON evolve_notes BEGIN
          UPDATE evolve_search SET title=new.title, body=new.body, source=new.source, kind=new.kind WHERE rowid=old.rowid;
        END;
      `);
      if (rebuild) db.exec('INSERT INTO evolve_search(rowid,title,body,source,kind) SELECT rowid,title,body,source,kind FROM evolve_notes');
    }
  }

  settings(project: string) {
    if (!this.db.prepare('SELECT 1 FROM projects WHERE id=?').get(project)) throw new Error('Unknown project.');
    this.db.prepare('INSERT OR IGNORE INTO evolve_settings(project) VALUES (?)').run(project);
    return this.db.prepare('SELECT * FROM evolve_settings WHERE project=?').get(project) as unknown as Settings;
  }

  page(project: string, query: string, offset: number) {
    const state = this.settings(project);
    const terms = z.string().max(256).parse(query).match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
    z.number().int().min(0).max(1_000_000).parse(offset);
    const indexed = this.fts && terms.length > 0;
    const filter = indexed ? ' AND rowid IN (SELECT rowid FROM evolve_search WHERE evolve_search MATCH ?)'
      : query.trim() ? " AND instr(lower(title||' '||body||' '||source||' '||kind),lower(?))>0" : '';
    const args = indexed ? [terms.map(t => '"'+t+'"*').join(' AND ')] : filter ? [query.trim()] : [];
    const where = ' FROM evolve_notes WHERE project=?' + filter;
    const { total, bytes } = this.size(project);
    const matches = filter ? Number(this.db.prepare('SELECT count(*) n'+where).get(project,...args)?.n) : total;
    const entries = this.db.prepare('SELECT id,kind,title,body,source,updated'+where+
      ' ORDER BY updated DESC,id LIMIT 20 OFFSET ?').all(project,...args,offset) as unknown as KnowledgeEntry[];
    return { entries, total, matches, bytes, lastBackup:state.lastBackup, dirty:state.revision !== state.saved,
      dailyFolder:state.folder, backupError:state.error };
  }

  size(project: string) {
    const row = this.db.prepare('SELECT count(*) n, sum(bytes) b FROM evolve_notes WHERE project=?').get(project)!;
    return { total:Number(row.n), bytes:Number(row.b ?? 0) };
  }

  private change(project: string, write: () => number) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.settings(project);
      const count = write();
      if (count) {
        if (this.size(project).bytes > MAX_PAYLOAD - 32768) throw new Error('Library exceeds the 64 MiB backup limit.');
        this.db.prepare('UPDATE evolve_settings SET revision=revision+1 WHERE project=?').run(project);
      }
      this.db.exec('COMMIT');
      return count;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  private put(project: string, note: Snapshot['entries'][number], id?: string) {
    const fields = [note.kind,note.title,note.body,note.source,note.updated,digest(note),Buffer.byteLength(JSON.stringify(note))+1];
    if (id !== undefined) {
      if (note.kind === 'Skill') this.forgeHook?.beforeDirectEdit?.(project, id);
      const result = this.db.prepare(`UPDATE evolve_notes SET kind=?,title=?,body=?,source=?,updated=?,digest=?,bytes=?
        WHERE project=? AND id=?`).run(...fields,project,id);
      if (!result.changes) throw new Error('Entry no longer exists.');
      if (note.kind === 'Skill') this.forgeHook?.afterDirectEdit?.(project, id);
      return 1;
    }
    return Number(this.db.prepare(`INSERT INTO evolve_notes(kind,title,body,source,updated,digest,bytes,project,id)
      VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(project,digest) DO NOTHING`).run(...fields,project,randomUUID()).changes);
  }

  save(project: string, raw: KnowledgeInput, id?: string) {
    const parsed = input.safeParse(raw);
    if (!parsed.success) throw new Error('Check entry type, title, details and source length.');
    this.change(project, () => {
      if (this.db.prepare('SELECT 1 FROM evolve_notes WHERE project=? AND digest=? AND id<>?')
        .get(project,digest(parsed.data),id ?? '')) throw new Error('This exact entry is already saved.');
      return this.put(project,{...parsed.data,updated:new Date().toISOString()},id);
    });
  }

  readForHandoff(project:string, id:string, updated:string) {
    const note = this.db.prepare('SELECT title,body FROM evolve_notes WHERE project=? AND id=? AND updated=?')
      .get(project,id,updated);
    if (!note) throw new Error('A selected note changed or was removed. Select it again.');
    return {title:String(note.title),body:String(note.body)};
  }

  remove(project: string, id: string) {
    this.change(project, () => Number(this.db.prepare('DELETE FROM evolve_notes WHERE project=? AND id=?').run(project,id).changes));
  }

  projectName(project: string) {
    const row = this.db.prepare('SELECT name FROM projects WHERE id=?').get(project);
    if (!row) throw new Error('Unknown project.');
    return String(row.name).slice(0,4096);
  }

  attachForge(hook: EvolveForgeHook) {
    this.forgeHook = hook;
  }

  snapshot(project: string): Snapshot {
    const name = this.projectName(project);
    const entries = this.db.prepare('SELECT kind,title,body,source,updated FROM evolve_notes WHERE project=? ORDER BY updated DESC,id')
      .all(project) as unknown as Snapshot['entries'];
    const skillRevisions = this.forgeHook?.exportRevisions(project) ?? [];
    if (skillRevisions.length > 0) {
      return { version: 2, project: name, created: new Date().toISOString(), entries, skillRevisions };
    }
    return { version: 1, project: name, created: new Date().toISOString(), entries };
  }

  merge(project: string, snapshot: Snapshot) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.settings(project);
      const addedEntries = snapshot.entries.reduce((n, note) => n + this.put(project, note), 0);
      const addedRevisions =
        snapshot.version === 2 && this.forgeHook
          ? this.forgeHook.importRevisions(project, snapshot.skillRevisions)
          : 0;
      if (addedEntries || addedRevisions) {
        if (this.size(project).bytes > MAX_PAYLOAD - 32768) {
          throw new Error('Library exceeds the 64 MiB backup limit.');
        }
        this.db.prepare('UPDATE evolve_settings SET revision=revision+1 WHERE project=?').run(project);
      }
      this.db.exec('COMMIT');
      return addedEntries;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  saved(project: string, revision: number, created: string, daily?: { folder:string; secret:string }) {
    if (daily) {
      this.db.prepare(`UPDATE evolve_settings SET saved=?,dailyRevision=?,lastBackup=?,folder=?,secret=?,lastDaily=?,error=NULL WHERE project=?`)
        .run(revision,revision,created,daily.folder,daily.secret,created,project);
    } else this.db.prepare('UPDATE evolve_settings SET saved=?,lastBackup=? WHERE project=?').run(revision,created,project);
  }

  disable(project: string) {
    this.db.prepare('UPDATE evolve_settings SET folder=NULL,secret=NULL,error=NULL,lastDaily=NULL WHERE project=?').run(project);
  }

  due(before: string) {
    return this.db.prepare('SELECT project FROM evolve_settings WHERE secret IS NOT NULL AND dailyRevision<>revision AND lastDaily<=?')
      .all(before).map(row => String(row.project));
  }

  failed(project: string) {
    this.db.prepare("UPDATE evolve_settings SET error='Daily backup failed. Check the folder and re-enable daily backups.' WHERE project=?").run(project);
  }
}
