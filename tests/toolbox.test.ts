import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SecurityGuard } from '../src/backend/security';
import { HelmService, type SecretVaultBackend } from '../src/backend/service';
import { initSyntax, parseSymbols } from '../src/backend/syntax';
import { localUsage, readCodeMap, summarizeLog } from '../src/backend/toolbox';

describe('Local Toolbox', () => {
  let root: string;
  beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolbox test ')); });
  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(root, {recursive:true,force:true});
  });

  it('uses bundled grammars for multi-line declarations, methods, and true end lines', async () => {
    await initSyntax();
    const py = parseSymbols('.py','api.py','p', [
      'from pkg import foo','class App:','  @staticmethod','  def run(', '      arg: str', '  ):',
      '    return foo(arg)', '# def fake():', 'after = 1',
    ].join('\n'));
    expect(py?.map(s => s.name)).toEqual(['App','run']);
    expect(py?.[1]).toMatchObject({kind:'method', imports:['pkg'], startLine:3, endLine:7});
    expect(py?.[1].signature).not.toContain('return');
    const go = parseSymbols('.go','api.go','g','package demo\nimport "fmt"\nfunc (r *Repo) Save() {\n fmt.Println("saved")\n}');
    expect(go?.[0]).toMatchObject({name:'Save', kind:'method', endLine:5, exported:true, imports:['fmt']});
    const rust = parseSymbols('.rs','api.rs','r','pub struct Store {}\nimpl Store {\n pub fn fetch(&self) {}\n}');
    expect(rust?.[1]).toMatchObject({name:'fetch', kind:'method', exported:true, startLine:3, endLine:3});
  });

  it('shares compiler indexes, invalidates edits, and skips sensitive files and removed files', async () => {
    await initSyntax();
    const forbidden = () => { throw new Error('Unexpected vault access'); };
    const vault: SecretVaultBackend = {encryptionBackend:'memory-only', save:forbidden, revoke:forbidden,
      getDecrypted:forbidden, getStatus:forbidden, listStatuses:forbidden};
    const svc = new HelmService(path.join(root,'db'),vault);
    const workspacePath = path.join(root,'src');
    fs.mkdirSync(workspacePath);
    const file = path.join(workspacePath,'api.py');
    fs.writeFileSync(file,'def run(): return 1');
    fs.writeFileSync(path.join(workspacePath,'.env.py'),'def leak(): pass');
    fs.writeFileSync(path.join(workspacePath,'main.ts'),'export function start() { return 5 }');
    try {
      const {project} = await svc.createProject({name:'Toolbox',workspacePath,preset:'relay'});
      const first = await readCodeMap(svc, project.id);
      expect(first.files.map(f => f.engine)).toEqual(['Tree-sitter','TypeScript']);
      expect((await readCodeMap(svc,project.id)).cached).toBe(2);
      fs.writeFileSync(file,'def changed():\n  return 12');
      const next = await readCodeMap(svc, project.id);
      expect(next.cached).toBe(1);
      expect(next.files[0].symbols[0]).toMatchObject({name:'changed',endLine:2});
      fs.unlinkSync(file);
      expect((await readCodeMap(svc,project.id)).files).toHaveLength(1);
      await expect(readCodeMap(svc, 'wrong')).rejects.toThrow('Unknown project');
    } finally { await svc.shutdown(); }
  });

  it('reads synthetic Codex and Claude histories via the offline native ccusage binary', async () => {
    const claude = path.join(root,'.claude'), codex = path.join(root,'.codex');
    vi.stubEnv('CLAUDE_CONFIG_DIR',claude);
    vi.stubEnv('CODEX_HOME',codex);
    vi.stubEnv('HOME',root);
    vi.stubEnv('USERPROFILE',root);
    const timestamp = new Date().toISOString();
    const date = timestamp.slice(0,10);
    const folder = path.join(codex,'sessions',...date.split('-'));
    fs.mkdirSync(folder,{recursive:true});
    const usage = {input_tokens:120,cached_input_tokens:30,output_tokens:60,reasoning_output_tokens:10,total_tokens:180};
    const events = [
      {type:'session_meta',payload:{id:'1234',timestamp,cwd:root,model_provider:'openai'}},
      {type:'turn_context',payload:{model:'gpt-5'}},
      {type:'event_msg',payload:{type:'token_count',info:{total_token_usage:usage,last_token_usage:usage}}},
    ];
    fs.writeFileSync(path.join(folder,'rollout-'+timestamp.slice(0,19).replaceAll(':','-')+'-12345678-1234-1234-1234-123456789012.jsonl'),
      events.map(e => JSON.stringify({...e,timestamp})).join('\n')+'\n');
    const projects = path.join(claude,'projects','demo');
    fs.mkdirSync(projects,{recursive:true});
    fs.writeFileSync(path.join(projects,'a.jsonl'),JSON.stringify({timestamp, type:'assistant',requestId:'req_123',
      message:{id:'msg_123',type:'message',role:'assistant',model:'claude-sonnet-4-20250514',
        usage:{input_tokens:100,output_tokens:20,cache_creation_input_tokens:5,cache_read_input_tokens:10}}})+'\n');
    expect((await localUsage('codex')).days[0]).toMatchObject({totalTokens:180,cacheReadTokens:30});
    expect((await localUsage('claude')).days[0]).toMatchObject({totalTokens:135,cacheCreationTokens:5});
    await expect(localUsage('other' as 'codex')).rejects.toThrow('Unsupported');
  });

  it.runIf(process.platform !== 'win32')('passes redacted logs via stdin only, without executing input or inheriting credentials', async () => {
    const guard = new SecurityGuard();
    vi.stubEnv('PATH',root+path.delimiter+process.env.PATH);
    vi.stubEnv('OPENAI_API_KEY','must-not-leak');
    fs.writeFileSync(path.join(root,'rtk'), `#!/usr/bin/env node
const input = require('node:fs').readFileSync(0,'utf8');
if (process.argv.slice(2).join() !== 'log' || process.env.OPENAI_API_KEY || !process.env.RTK_TELEMETRY_DISABLED ||
  input.includes('sk-12345') || !input.includes('$(touch')) process.exit(1);
console.log('ERROR: fixture');
`,{mode:0o700});
    const marker = path.join(root,'executed');
    const result = await summarizeLog('OK\n'.repeat(80)+'sk-123456789012345678901234 $(touch "'+marker+'")',guard);
    expect(result.compactEstimate).toBeLessThan(result.originalEstimate);
    expect(fs.existsSync(marker)).toBe(false);
    vi.stubEnv('PATH','');
    await expect(summarizeLog('x',guard)).rejects.toThrow('Install RTK');
    await expect(summarizeLog('x'.repeat(128001),guard)).rejects.toThrow('128,000');
  });
});
