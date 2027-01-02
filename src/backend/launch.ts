import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { z } from 'zod';
import type { LaunchProfile } from '../shared/types';

export const launchSpec = z.object({
  host: z.string().regex(/^[a-z][a-z0-9_-]{0,47}$/),
  channel: z.string().regex(/^[a-z][a-z0-9_-]{0,47}$/),
  models: z.array(z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/+-]{0,127}$/)).min(1).max(128),
  specialty: z.enum(['general','architecture','implementation','debugging','code_review','ui_design','research','testing','documentation']),
  policy: z.enum(['prefer','normal','reserve']),
});

// Resolve once at setup. Never search the project folder when a task arrives.
export function findProgram(host: string): string | undefined {
  const name = ({rtk:'rtk',obscura:'obscura',codex:'codex',claude:'claude',antigravity:'agy',gguf:process.platform === 'win32' ? 'python' : 'python3'} as Record<string,string>)[host];
  if (typeof name !== 'string') return;
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!path.isAbsolute(dir)) continue;
    const file = path.join(dir, name + (process.platform === 'win32' ? '.exe' : ''));
    try {
      if (fs.statSync(file).isFile()) {
        fs.accessSync(file, fs.constants.X_OK);
        return file;
      }
    } catch { /* Try the next directory. */ }
  }
}

export function runInstalled(profile: LaunchProfile, model: string, prompt: string,
  cwd: string, signal: AbortSignal, ggufScript: string, maxOutput = 1024): Promise<{text:string; reportedModel:string|null}> {
  signal.throwIfAborted();
  if (!profile.models.includes(model) || !path.isAbsolute(profile.executable)) throw new Error('Unapproved launch target.');
  const agy = profile.host === 'antigravity';
  let args = ['--model', model];
  if (profile.host === 'codex') args = ['exec', '--sandbox', 'read-only', '--skip-git-repo-check', '--model', model, '-'];
  if (profile.host === 'claude') args = ['-p', '--tools=', '--model', model];
  if (agy) args = ['-p',prompt,'--model',model,'--output-format','json','--sandbox','--mode','plan','--print-timeout','120s'];
  if (profile.host === 'gguf') {
    if (!profile.ggufPath || !ggufScript) throw new Error('Missing GGUF model or helper.');
    args = ['-I', ggufScript, profile.ggufPath, '--max-output', String(Math.min(3800,maxOutput))];
  }
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(PATH|PATHEXT|HOME|USER|USERNAME|USERPROFILE|SYSTEMROOT|WINDIR|APPDATA|LOCALAPPDATA|TMPDIR|TEMP|TMP|LANG|LC_ALL|XDG_CONFIG_HOME|XDG_DATA_HOME|XDG_RUNTIME_DIR)$/i.test(key)));
  return new Promise((resolve, reject) => {
    const proc = spawn(profile.executable, args, { cwd, shell:false, windowsHide:true, env,
      stdio:['pipe','pipe','ignore'] });
    const chunks: Buffer[] = [];
    let bytes = 0;
    const stop = () => {
      if (proc.exitCode === null && proc.pid) {
        if (process.platform === 'win32') {
          const taskkill = path.join(process.env.SystemRoot || 'C:\\Windows','System32','taskkill.exe');
          spawn(taskkill, ['/pid',String(proc.pid),'/T','/F'], {windowsHide:true,stdio:'ignore'}).on('error', () => proc.kill());
        } else proc.kill('SIGKILL');
      }
    };
    signal.addEventListener('abort', stop, {once:true});
    proc.stdin.on('error', () => {});
    proc.stdout.on('data', chunk => {
      bytes += chunk.length;
      if (bytes > 262144) { if (bytes - chunk.length <= 262144) stop(); }
      else chunks.push(chunk);
    });
    proc.once('error', () => reject(new Error('Could not start ' + profile.host + '. Check the saved executable.')));
    proc.once('close', code => {
      signal.removeEventListener('abort', stop);
      if (signal.aborted) return reject(signal.reason);
      if (bytes > 262144) return reject(new Error('Output exceeded 256 KiB.'));
      if (code !== 0 || !bytes) return reject(new Error(profile.host + ' failed. Check its sign-in, model ID and command compatibility.'));
      let text = Buffer.concat(chunks).toString('utf8').trim();
      let reportedModel = null;
      if (agy) {
        try {
          const obj = JSON.parse(text.split(/\r?\n/).reverse().find(row => row.trim().startsWith('{')) ?? '');
          if (typeof obj.response !== 'string' || /fail|cancel|error/i.test(obj.status)) throw new Error();
          text = obj.response.trim();
          reportedModel = obj.model ?? obj.model_id ?? null;
        } catch { return reject(new Error('Invalid Antigravity response.')); }
      }
      if (reportedModel !== null && reportedModel !== model) return reject(new Error('Model mismatch. Reply rejected.'));
      if (!text) return reject(new Error('Empty assistant response.'));
      resolve({text, reportedModel});
    });
    proc.stdin.end(agy ? '' : prompt + '\n');
  });
}
