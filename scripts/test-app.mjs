import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import electron from 'electron';

const dir = mkdtempSync(join(tmpdir(),'helm-preview-test-'));
try {
  const outfile = join(dir,'check.cjs');
  await build({entryPoints:['tests/app-preview.smoke.ts'],bundle:true,platform:'node',external:['electron'],outfile});
  const result = spawnSync(electron, ['--user-data-dir='+dir,outfile], {stdio:'inherit',timeout:60_000});
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(dir,{recursive:true,force:true,maxRetries:3});
}
