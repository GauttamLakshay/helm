import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { GitStatusInfo, TaskTestResult, WorkspaceFileInfo } from '../shared/types';
import { SecurityGuard } from './security';

const execFileAsync = promisify(execFile);

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'dist-electron',
  'release',
  'build',
  '.next',
  '.venv',
  '__pycache__',
  '.helm',
  'coverage',
]);

const TEXT_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json', '.md', '.txt', '.css', '.scss',
  '.html', '.yml', '.yaml', '.toml', '.py', '.rs', '.go', '.java', '.cs', '.c', '.h',
  '.cpp', '.sql', '.sh', '.ps1', '.bat', '.xml', '.svg',
]);

export class WorkspaceManager {
  // Reuse content hashes only for the visible map. Ordinary context and change
  // scans always read current bytes, even if a tool preserved file timestamps.
  private mapHashes = new Map<string, { stamp:string; hash:string }>();
  constructor(private readonly security: SecurityGuard) {}

  scanFiles(workspacePath: string, maxFiles = 200, codeOnly?: ReadonlySet<string>): WorkspaceFileInfo[] {
    if (!fs.existsSync(workspacePath)) return [];
    const results: WorkspaceFileInfo[] = [];
    const nextHashes = new Map<string, { stamp:string; hash:string }>();

    const walk = (dir: string) => {
      if (results.length >= maxFiles) return;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (results.length >= maxFiles) break;
        if (IGNORED_DIRS.has(entry.name)) continue;
        const full = path.join(dir, entry.name);
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.isFile()) {
          try {
            if (codeOnly && !codeOnly.has(path.extname(full).toLowerCase())) continue;
            const stat = fs.statSync(full);
            if (stat.size > 512 * 1024) continue;
            const rel = path.relative(workspacePath, full).replace(/\\/g, '/');
            const sensitive = this.security.isSensitivePath(rel);
            if (codeOnly && sensitive) continue;
            const stamp = [stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':');
            const previous = codeOnly && this.mapHashes.get(full);
            const hash = sensitive ? 'sensitive' : previous?.stamp === stamp ? previous.hash
              : crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex').slice(0, 16);
            if (codeOnly) nextHashes.set(full, {stamp, hash});
            results.push({
              path: rel,
              sizeBytes: stat.size,
              modifiedAt: stat.mtime.toISOString(),
              hash,
              sensitive,
            });
          } catch {
            // Skip unreadable files.
          }
        }
      }
    };

    walk(workspacePath);
    if (codeOnly) this.mapHashes = nextHashes;
    return results.sort((a, b) => a.path.localeCompare(b.path));
  }

  readFileSafe(workspacePath: string, relativePath: string, maxBytes = 64 * 1024): string {
    const resolved = this.security.resolveWithinWorkspace(workspacePath, relativePath);
    if (this.security.isSensitivePath(relativePath)) {
      throw new Error(`Access blocked: sensitive file requires explicit approval (${relativePath})`);
    }
    const buf = fs.readFileSync(resolved);
    const slice = buf.length > maxBytes ? buf.subarray(0, maxBytes) : buf;
    const text = slice.toString('utf8');
    return this.security.redact(text).text + (buf.length > maxBytes ? '\n\n... [truncated]' : '');
  }

  writeFileSafe(workspacePath: string, relativePath: string, content: string): { path: string; hash: string } {
    const resolved = this.security.resolveWithinWorkspace(workspacePath, relativePath);
    if (this.security.isSensitivePath(relativePath)) {
      throw new Error(`Write blocked: sensitive file requires explicit approval (${relativePath})`);
    }
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    fs.writeFileSync(resolved, content, 'utf8');
    const hash = crypto.createHash('sha256').update(content, 'utf8').digest('hex').slice(0, 16);
    return { path: relativePath.replace(/\\/g, '/'), hash };
  }

  computeFileHashes(workspacePath: string, relPaths: string[]): Record<string, string> {
    const hashes: Record<string, string> = {};
    for (const rel of relPaths) {
      try {
        const resolved = this.security.resolveWithinWorkspace(workspacePath, rel);
        if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
          hashes[rel] = crypto.createHash('sha256').update(fs.readFileSync(resolved)).digest('hex').slice(0, 16);
        } else {
          hashes[rel] = 'missing';
        }
      } catch {
        hashes[rel] = 'error';
      }
    }
    return hashes;
  }

  createManifestSnapshot(
    workspacePath: string,
    includeContentMaxBytes = 40 * 1024,
    maxFiles = 80
  ): Record<string, { hash: string; content?: string }> {
    const files = this.scanFiles(workspacePath, maxFiles);
    const manifest: Record<string, { hash: string; content?: string }> = {};
    for (const f of files) {
      if (f.sensitive) continue;
      const ext = path.extname(f.path).toLowerCase();
      if (f.sizeBytes <= includeContentMaxBytes && TEXT_EXTENSIONS.has(ext)) {
        try {
          const resolved = this.security.resolveWithinWorkspace(workspacePath, f.path);
          manifest[f.path] = { hash: f.hash, content: fs.readFileSync(resolved, 'utf8') };
          continue;
        } catch {
          // Fallback to hash only.
        }
      }
      manifest[f.path] = { hash: f.hash };
    }
    return manifest;
  }

  restoreManifestSnapshot(
    workspacePath: string,
    manifest: Record<string, { hash: string; content?: string }>
  ): string[] {
    const restored: string[] = [];
    for (const [rel, entry] of Object.entries(manifest)) {
      if (entry.content === undefined) continue;
      if (this.security.isSensitivePath(rel)) continue;
      const resolved = this.security.resolveWithinWorkspace(workspacePath, rel);
      const currentHash = fs.existsSync(resolved)
        ? crypto.createHash('sha256').update(fs.readFileSync(resolved)).digest('hex').slice(0, 16)
        : null;
      if (currentHash !== entry.hash) {
        fs.mkdirSync(path.dirname(resolved), { recursive: true });
        fs.writeFileSync(resolved, entry.content, 'utf8');
        restored.push(rel);
      }
    }
    return restored;
  }

  // ---------------- Git Integration ----------------

  private async runGit(workspacePath: string, args: string[], timeoutMs = 15000): Promise<string> {
    const { stdout } = await execFileAsync('git', args, {
      cwd: workspacePath,
      timeout: timeoutMs,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
    });
    return stdout;
  }

  async getGitStatus(workspacePath: string): Promise<GitStatusInfo> {
    if (!fs.existsSync(workspacePath)) {
      return { isGitRepo: false, branch: null, headRef: null, changedFiles: [], worktrees: [], conflicts: [], error: 'Directory does not exist.' };
    }
    try {
      await this.runGit(workspacePath, ['rev-parse', '--is-inside-work-tree']);
    } catch {
      return { isGitRepo: false, branch: null, headRef: null, changedFiles: [], worktrees: [], conflicts: [] };
    }

    try {
      const [branchOut, headOut, porcelainOut, numstatOut, wtOut] = await Promise.all([
        this.runGit(workspacePath, ['branch', '--show-current']).catch(() => ''),
        this.runGit(workspacePath, ['rev-parse', '--short', 'HEAD']).catch(() => ''),
        this.runGit(workspacePath, ['status', '--porcelain=v1']).catch(() => ''),
        this.runGit(workspacePath, ['diff', '--numstat']).catch(() => ''),
        this.runGit(workspacePath, ['worktree', 'list', '--porcelain']).catch(() => ''),
      ]);

      const numstatMap = new Map<string, { additions: number; deletions: number }>();
      for (const line of numstatOut.split(/\r?\n/)) {
        const parts = line.split('\t');
        if (parts.length >= 3) {
          numstatMap.set(parts[2], {
            additions: parts[0] === '-' ? 0 : Number(parts[0]) || 0,
            deletions: parts[1] === '-' ? 0 : Number(parts[1]) || 0,
          });
        }
      }

      const changedFiles: GitStatusInfo['changedFiles'] = [];
      const conflicts: string[] = [];
      for (const line of porcelainOut.split(/\r?\n/)) {
        if (!line || line.length < 4) continue;
        const xy = line.slice(0, 2);
        const filePath = line.slice(3).trim();
        if (xy === 'UU' || xy === 'AA' || xy === 'DD') {
          conflicts.push(filePath);
        }
        const stats = numstatMap.get(filePath) ?? { additions: 0, deletions: 0 };
        changedFiles.push({
          path: filePath,
          status: xy.trim() || 'M',
          staged: xy[0] !== ' ' && xy[0] !== '?',
          additions: stats.additions,
          deletions: stats.deletions,
        });
      }

      const worktrees: GitStatusInfo['worktrees'] = [];
      let currentWt: { path: string; branch: string | null; head: string | null } | null = null;
      for (const line of wtOut.split(/\r?\n/)) {
        if (line.startsWith('worktree ')) {
          if (currentWt) worktrees.push(currentWt);
          currentWt = { path: line.slice(9).trim(), branch: null, head: null };
        } else if (line.startsWith('HEAD ') && currentWt) {
          currentWt.head = line.slice(5, 12).trim();
        } else if (line.startsWith('branch ') && currentWt) {
          currentWt.branch = line.slice(7).replace('refs/heads/', '').trim();
        }
      }
      if (currentWt) worktrees.push(currentWt);

      return {
        isGitRepo: true,
        branch: branchOut.trim() || null,
        headRef: headOut.trim() || null,
        changedFiles,
        worktrees,
        conflicts,
      };
    } catch (err) {
      return {
        isGitRepo: true,
        branch: null,
        headRef: null,
        changedFiles: [],
        worktrees: [],
        conflicts: [],
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async getFileDiff(workspacePath: string, relativePath: string): Promise<string> {
    if (!relativePath) {
      try {
        const diff = await this.runGit(workspacePath, ['diff']);
        return this.security.redact(diff || '(No unstaged git diff)').text;
      } catch {
        return '(Not a git repository or no diff available)';
      }
    }
    this.security.resolveWithinWorkspace(workspacePath, relativePath);
    if (this.security.isSensitivePath(relativePath)) {
      return '[Diff redacted: sensitive file requires explicit approval]';
    }
    try {
      const diff = await this.runGit(workspacePath, ['diff', 'HEAD', '--', relativePath]);
      if (diff.trim()) return this.security.redact(diff).text;
      const staged = await this.runGit(workspacePath, ['diff', '--cached', '--', relativePath]);
      if (staged.trim()) return this.security.redact(staged).text;
      // Handle untracked new files honestly.
      const resolved = this.security.resolveWithinWorkspace(workspacePath, relativePath);
      if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
        const content = fs.readFileSync(resolved, 'utf8');
        const lines = content.split(/\r?\n/).slice(0, 150);
        const fakePatch = [
          `--- /dev/null`,
          `+++ b/${relativePath}`,
          `@@ -0,0 +1,${lines.length} @@`,
          ...lines.map((l) => `+${l}`),
        ].join('\n');
        return this.security.redact(fakePatch).text;
      }
      return `(No changes for ${relativePath})`;
    } catch {
      return `(Git diff unavailable for ${relativePath})`;
    }
  }

  async getCompactDiffSummary(workspacePath: string, maxChars = 6000): Promise<string> {
    try {
      const diff = await this.runGit(workspacePath, ['diff']);
      if (!diff.trim()) return '';
      const clean = this.security.redact(diff).text;
      return clean.length > maxChars ? `${clean.slice(0, maxChars)}\n... [diff truncated for token budget]` : clean;
    } catch {
      return '';
    }
  }

  /**
   * Collects changed/untracked files, flags any edits outside `allowedFiles`,
   * and returns one compact redacted diff summary for the Head AI to inspect.
   */
  async collectChangeReport(
    workspacePath: string,
    allowedFiles: string[] = [],
    maxDiffChars = 3500
  ): Promise<{ changedFiles: string[]; outOfScopeFiles: string[]; diffSummary: string }> {
    const status = await this.getGitStatus(workspacePath);
    if (!status.isGitRepo) {
      return { changedFiles: [], outOfScopeFiles: [], diffSummary: '' };
    }
    const changedFiles = status.changedFiles
      .map((f) => f.path.replace(/\\/g, '/'))
      .filter((p) => !p.startsWith('.helm/'));

    const normAllowed = allowedFiles
      .map((f) => f.trim().replace(/\\/g, '/').replace(/^\.\//, ''))
      .filter(Boolean);

    const outOfScopeFiles =
      normAllowed.length > 0
        ? changedFiles.filter(
            (cf) => !normAllowed.some((a) => cf === a || (a.endsWith('/') && cf.startsWith(a)))
          )
        : [];

    const chunks: string[] = [];
    let used = 0;
    for (const rel of changedFiles.slice(0, 8)) {
      if (used >= maxDiffChars) break;
      const d = await this.getFileDiff(workspacePath, rel);
      const piece = d.slice(0, Math.max(0, maxDiffChars - used));
      chunks.push(piece);
      used += piece.length + 1;
    }
    const diffSummary = this.security.redact(chunks.join('\n')).text;
    return {
      changedFiles,
      outOfScopeFiles,
      diffSummary:
        diffSummary.length > maxDiffChars
          ? `${diffSummary.slice(0, maxDiffChars)}\n... [diff truncated]`
          : diffSummary,
    };
  }

  async createGitSnapshotRef(workspacePath: string, label: string): Promise<string | null> {
    try {
      const status = await this.getGitStatus(workspacePath);
      if (!status.isGitRepo) return null;
      const head = await this.runGit(workspacePath, ['rev-parse', '--short', 'HEAD']).catch(() => '');
      const stashCreate = await this.runGit(workspacePath, ['stash', 'create', `helm:${label}`]).catch(() => '');
      return stashCreate.trim() || head.trim() || null;
    } catch {
      return null;
    }
  }

  async createAgentWorktree(
    workspacePath: string,
    runId: string,
    agentSlug: string
  ): Promise<{ worktreePath: string; branchName: string } | null> {
    const status = await this.getGitStatus(workspacePath);
    if (!status.isGitRepo || !status.headRef) return null;
    const safeSlug = agentSlug.toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 20);
    const branchName = `helm/${runId.slice(-6)}-${safeSlug}`;
    const wtRoot = path.join(workspacePath, '.helm', 'worktrees');
    fs.mkdirSync(wtRoot, { recursive: true });
    const worktreePath = path.join(wtRoot, `${runId.slice(-6)}-${safeSlug}`);
    if (fs.existsSync(worktreePath)) {
      return { worktreePath, branchName };
    }
    await this.runGit(workspacePath, ['worktree', 'add', '-b', branchName, worktreePath, 'HEAD']);
    return { worktreePath, branchName };
  }

  async removeAgentWorktree(workspacePath: string, worktreePath: string): Promise<void> {
    try {
      await this.runGit(workspacePath, ['worktree', 'remove', '--force', worktreePath]);
    } catch {
      // Best-effort cleanup.
    }
  }

  async runCommand(
    workspacePath: string,
    command: string,
    timeoutMs = 120_000,
    signal?: AbortSignal
  ): Promise<TaskTestResult> {
    const started = Date.now();
    return new Promise((resolve) => {
      const isWin = process.platform === 'win32';
      const child = spawn(isWin ? 'powershell.exe' : 'sh', isWin ? ['-NoProfile', '-Command', command] : ['-c', command], {
        cwd: workspacePath,
        windowsHide: true,
        env: { ...process.env },
      });

      let output = '';
      let killed = false;
      const append = (chunk: Buffer) => {
        output += chunk.toString('utf8');
        if (output.length > 32_000) output = output.slice(-24_000);
      };

      child.stdout.on('data', append);
      child.stderr.on('data', append);

      const timer = setTimeout(() => {
        killed = true;
        child.kill('SIGTERM');
      }, timeoutMs);

      const onAbort = () => {
        killed = true;
        child.kill('SIGTERM');
      };
      signal?.addEventListener('abort', onAbort, { once: true });

      child.on('close', (code) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        const durationMs = Date.now() - started;
        const cleanTail = this.security.redact(output.slice(-4000)).text;
        const passed = !killed && code === 0;
        resolve({
          command,
          passed,
          exitCode: killed ? null : code,
          summary: killed
            ? `Command timed out or cancelled after ${durationMs}ms`
            : passed
              ? `Passed (exit 0) in ${(durationMs / 1000).toFixed(1)}s`
              : `Failed (exit ${code}) in ${(durationMs / 1000).toFixed(1)}s`,
          outputTail: cleanTail,
          durationMs,
          executedAt: new Date().toISOString(),
        });
      });

      child.on('error', (err) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolve({
          command,
          passed: false,
          exitCode: null,
          summary: `Spawn error: ${err.message}`,
          outputTail: err.message,
          durationMs: Date.now() - started,
          executedAt: new Date().toISOString(),
        });
      });
    });
  }
}

export function buildUnifiedLineDiff(filePath: string, before: string, after: string): string {
  const beforeLines = before.split(/\r?\n/);
  const afterLines = after.split(/\r?\n/);
  const out = [`--- a/${filePath}`, `+++ b/${filePath}`, `@@ -1,${beforeLines.length} +1,${afterLines.length} @@`];
  const maxLen = Math.max(beforeLines.length, afterLines.length);
  for (let i = 0; i < maxLen; i += 1) {
    const b = beforeLines[i];
    const a = afterLines[i];
    if (b === a && b !== undefined) {
      out.push(` ${b}`);
    } else {
      if (b !== undefined) out.push(`-${b}`);
      if (a !== undefined) out.push(`+${a}`);
    }
  }
  return out.join('\n');
}
