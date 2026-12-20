import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ActivityEventKind, ActivityEventRecord } from '../shared/types';
import { HelmDB } from './db';
import { OrchestrationEventBus } from './event-bus';
import { SecurityGuard } from './security';

const WATCH_IGNORED = ['node_modules', '.git', 'dist', 'dist-electron', '.helm', '__pycache__', '.venv', 'coverage'];
const ARTIFACT_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.mp4', '.mkv', '.webm', '.mov', '.glb', '.gltf']);

/**
 * Deterministic, zero-AI-call incremental project activity index.
 * Records agent task lifecycle, file modifications (with SHA-256 hashes),
 * artifacts, builds, and tests into SQLite, selectively invalidating only
 * evidence cache entries whose referenced file/artifact hashes changed.
 */
export class ActivityIndex {
  private readonly watchers = new Map<string, fs.FSWatcher>();
  private readonly debounceTimers = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly db: HelmDB,
    private readonly bus: OrchestrationEventBus,
    private readonly security: SecurityGuard
  ) {}

  record(
    projectId: string,
    kind: ActivityEventKind,
    summary: string,
    opts?: {
      agentId?: string | null;
      taskId?: string | null;
      relativePath?: string | null;
      fileHash?: string | null;
      data?: Record<string, unknown> | null;
    }
  ): ActivityEventRecord {
    const cleanSummary = this.security.redact(summary).text;
    const evt = this.db.insertActivityEvent({
      projectId,
      kind,
      agentId: opts?.agentId ?? null,
      taskId: opts?.taskId ?? null,
      path: opts?.relativePath ? opts.relativePath.replace(/\\/g, '/') : null,
      fileHash: opts?.fileHash ?? null,
      summary: cleanSummary,
      data: opts?.data ?? null,
    });
    if (evt.path && evt.fileHash) {
      this.db.invalidateEvidenceByFileHash(projectId, evt.path, evt.fileHash);
    }
    return evt;
  }

  getChangesSince(projectId: string, sinceIso?: string, limit = 80): {
    events: ActivityEventRecord[];
    counts: Record<string, number>;
    modifiedFiles: string[];
  } {
    const events = this.db.listActivityEvents(projectId, sinceIso, limit);
    const counts: Record<string, number> = {};
    const files = new Set<string>();
    for (const e of events) {
      counts[e.kind] = (counts[e.kind] ?? 0) + 1;
      if (e.path && (e.kind === 'file_modified' || e.kind === 'artifact_created')) {
        files.add(e.path);
      }
    }
    return {
      events,
      counts,
      modifiedFiles: Array.from(files),
    };
  }

  watchProject(projectId: string, workspacePath: string): void {
    if (this.watchers.has(projectId)) return;
    if (!fs.existsSync(workspacePath)) return;
    try {
      const watcher = fs.watch(workspacePath, { recursive: true }, (_eventType, filename) => {
        if (!filename) return;
        const rel = filename.toString().replace(/\\/g, '/');
        if (WATCH_IGNORED.some((seg) => rel === seg || rel.startsWith(`${seg}/`) || rel.includes(`/${seg}/`))) {
          return;
        }
        if (this.security.isSensitivePath(rel)) return;

        const key = `${projectId}:${rel}`;
        const prev = this.debounceTimers.get(key);
        if (prev) clearTimeout(prev);

        this.debounceTimers.set(
          key,
          setTimeout(() => {
            this.debounceTimers.delete(key);
            const full = path.join(workspacePath, rel);
            if (!fs.existsSync(full)) return;
            try {
              const stat = fs.statSync(full);
              if (!stat.isFile() || stat.size > 4 * 1024 * 1024) return;
              const hash = crypto
                .createHash('sha256')
                .update(fs.readFileSync(full))
                .digest('hex')
                .slice(0, 16);
              const ext = path.extname(rel).toLowerCase();
              const kind: ActivityEventKind = ARTIFACT_EXTS.has(ext) ? 'artifact_created' : 'file_modified';
              this.record(projectId, kind, `${kind === 'artifact_created' ? 'Artifact updated' : 'File modified'}: ${rel}`, {
                relativePath: rel,
                fileHash: hash,
                data: { sizeBytes: stat.size },
              });
              this.bus.emitStateChanged(projectId);
            } catch {
              // File may have been moved/deleted before hashing.
            }
          }, 400)
        );
      });
      this.watchers.set(projectId, watcher);
    } catch {
      // Recursive watch may be unsupported on some mounts; deterministic manual indexing still works.
    }
  }

  unwatchProject(projectId: string): void {
    const w = this.watchers.get(projectId);
    if (w) {
      w.close();
      this.watchers.delete(projectId);
    }
    for (const [key, timer] of this.debounceTimers.entries()) {
      if (key.startsWith(`${projectId}:`)) {
        clearTimeout(timer);
        this.debounceTimers.delete(key);
      }
    }
  }

  stopAll(): void {
    for (const id of Array.from(this.watchers.keys())) {
      this.unwatchProject(id);
    }
  }
}
