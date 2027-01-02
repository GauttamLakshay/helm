import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { z } from 'zod';
import type { CodeMap, LocalUsage, LogPreview, UsageHost } from '../shared/toolbox';
import { CODE_EXTENSIONS } from './context-compiler';
import { estimateTokens } from './efficiency';
import { findProgram } from './launch';
import type { SecurityGuard } from './security';
import type { HelmService } from './service';
import { hasGrammar } from './syntax';

const count = z.number().int().nonnegative();
const daily = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), totalTokens: count, inputTokens: count,
  outputTokens: count, cacheReadTokens: count, cacheCreationTokens: count,
});

// Run a fixed command away from project configuration. Neither tool receives
// inherited provider credentials. Don't return stderr (it may contain local data).
async function run(executable: string, args: string[], env: NodeJS.ProcessEnv, dir: string, input = '') {
  return new Promise<string>((resolve, reject) => {
    const child = execFile(executable, args, {
      cwd: dir, windowsHide: true, timeout: 30000, maxBuffer: 1024 * 1024, killSignal: 'SIGKILL', env,
    }, (error, stdout) => {
      if (error) reject(new Error('Local tool failed or timed out. Check its installation and input.'));
      else resolve(stdout);
    });
    child.stdin?.on('error', () => {}).end(input);
  });
}

function environment(dir: string): NodeJS.ProcessEnv {
  const permitted = Object.entries(process.env).filter(([name]) => /^(PATH|SYSTEMROOT|WINDIR|LANG|TZ)$/i.test(name));
  return {...Object.fromEntries(permitted), TEMP:dir, TMP:dir, TMPDIR:dir, NO_COLOR:'1'};
}

export async function summarizeLog(input: string, guard: SecurityGuard): Promise<LogPreview> {
  if (typeof input !== 'string' || input.length > 128000 || !input.trim()) throw new Error('Enter 1–128,000 characters.');
  const executable = findProgram('rtk');
  if (!executable) throw new Error('Install RTK OSS on PATH and restart Helm.');
  const clean = guard.redact(input).text;
  const dir = await mkdtemp(path.join(tmpdir(), 'helm-log-'));
  try {
    const output = await run(executable, ['log'], {
      ...environment(dir), HOME: dir, USERPROFILE: dir, APPDATA: dir, LOCALAPPDATA: dir,
      XDG_CONFIG_HOME: dir, XDG_DATA_HOME: dir, RTK_TELEMETRY_DISABLED: '1', DO_NOT_TRACK: '1',
    }, dir, clean);
    const text = guard.redact(output.trim()).text;
    if (!text) throw new Error('No summary available for this log.');
    return {text, originalEstimate:estimateTokens(clean), compactEstimate:estimateTokens(text)};
  } finally { await rm(dir, {recursive:true, force:true, maxRetries:2}); }
}

function ccusageExecutable() {
  const name = process.platform === 'win32' ? 'ccusage.exe' : 'ccusage';
  const pkg = '@ccusage/ccusage-' + process.platform + '-' + process.arch;
  try {
    const resolved = require.resolve(pkg + '/bin/' + name, {paths:[path.dirname(require.resolve('ccusage/package.json'))]});
    return resolved.replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');
  } catch { throw new Error('ccusage unavailable. Install Helm with optional dependencies for this OS and CPU.'); }
}

function dateKey(day: Date) {
  return [day.getFullYear(), String(day.getMonth()+1).padStart(2,'0'), String(day.getDate()).padStart(2,'0')].join('-');
}

export async function localUsage(host: UsageHost): Promise<LocalUsage> {
  if (host !== 'codex' && host !== 'claude') throw new Error('Unsupported usage source.');
  const exe = ccusageExecutable();
  const today = new Date(), from = new Date(today);
  from.setDate(today.getDate()-6);
  const home = homedir();
  const dir = await mkdtemp(path.join(tmpdir(), 'helm-usage-'));
  try {
    const config = path.join(dir, 'empty.json');
    await writeFile(config, '{}');
    const args = [host, 'daily', '--offline', '--no-cost', '--json', '--config', config,
      '--since', dateKey(from), '--until', dateKey(today)];
    const stdout = await run(exe, args, {
      ...environment(dir), HOME:home, USERPROFILE:home, DO_NOT_TRACK:'1',
      CODEX_HOME:process.env.CODEX_HOME || path.join(home,'.codex'),
      CLAUDE_CONFIG_DIR:process.env.CLAUDE_CONFIG_DIR || path.join(home,'.claude'),
    }, dir);
    const result = z.object({daily:z.array(daily).max(7)}).safeParse(JSON.parse(stdout));
    if (!result.success) throw new Error('Unsupported ccusage daily report.');
    return {host, days:result.data.daily.sort((a,b) => b.date.localeCompare(a.date))};
  } finally { await rm(dir, {recursive:true,force:true,maxRetries:2}); }
}

export async function readCodeMap(svc: HelmService, projectId: string): Promise<CodeMap> {
  const project = svc.db.getProject(projectId);
  if (!project) throw new Error('Unknown project.');
  const root = project.workspacePath;
  const candidates = svc.workspace.scanFiles(root, 201, CODE_EXTENSIONS);
  const result: CodeMap = {files:[], cached:0, limited:candidates.length > 200};
  let remaining = 3000;
  for (const file of candidates.slice(0,200)) {
    const indexed = svc.compiler.indexFile(root, file.path, file.hash);
    if (indexed.cacheHit) result.cached++;
    const engine = !indexed.astUsed ? 'Text' : hasGrammar(path.extname(file.path).toLowerCase()) ? 'Tree-sitter' : 'TypeScript';
    const symbols = indexed.symbols.slice(0,remaining).map(({name, kind, startLine, endLine, signature}) => ({
      name, kind, startLine, endLine, signature:svc.security.redact(signature).text,
    }));
    result.files.push({path:file.path, engine, symbols});
    remaining -= symbols.length;
    if (!remaining) {result.limited = true; break;}
    if (!indexed.cacheHit) await setImmediate();
  }
  return result;
}
