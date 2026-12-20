import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SecurityGuard } from '../src/backend/security';
import { WorkspaceManager } from '../src/backend/workspace';

describe('WorkspaceManager & Git integration', () => {
  it('scans files safely, reads git diffs, snapshots, and rolls back changes', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-ws-'));
    try {
      fs.writeFileSync(path.join(dir, 'index.ts'), 'export const greet = () => "hello";\n');
      fs.writeFileSync(path.join(dir, '.env'), 'SECRET=topsecret\n');
      execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.email', 'test@helm.local'], { cwd: dir, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir, stdio: 'ignore' });
      execFileSync('git', ['add', 'index.ts'], { cwd: dir, stdio: 'ignore' });
      execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' });

      const ws = new WorkspaceManager(new SecurityGuard());
      const scanned = ws.scanFiles(dir);
      expect(scanned.find((f) => f.path === '.env')?.sensitive).toBe(true);
      expect(() => ws.readFileSafe(dir, '.env')).toThrow(/sensitive file/);

      const manifest = ws.createManifestSnapshot(dir);
      fs.writeFileSync(path.join(dir, 'index.ts'), 'export const greet = () => "modified";\n');

      const status = await ws.getGitStatus(dir);
      expect(status.isGitRepo).toBe(true);
      expect(status.changedFiles.some((f) => f.path === 'index.ts')).toBe(true);

      const diff = await ws.getFileDiff(dir, 'index.ts');
      expect(diff).toContain('-export const greet = () => "hello";');
      expect(diff).toContain('+export const greet = () => "modified";');

      const restored = ws.restoreManifestSnapshot(dir, manifest);
      expect(restored).toEqual(['index.ts']);
      expect(fs.readFileSync(path.join(dir, 'index.ts'), 'utf8')).toContain('"hello"');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
