// Run from a trusted directory with Node 22+. The worker never interprets
// model output as code. Only the operator chooses the command and arguments.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const [folder, channel, ...command] = process.argv.slice(2);
const routed = command[0] === '--route';
const [, host, choices, specialty, policy] = routed ? command.splice(0, 5) : [];
const [program, ...args] = command;
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  /^(PATH|PATHEXT|HOME|USER|USERNAME|USERPROFILE|SYSTEMROOT|WINDIR|APPDATA|LOCALAPPDATA|TMPDIR|TEMP|TMP|LANG|LC_ALL|XDG_CONFIG_HOME|XDG_DATA_HOME|XDG_RUNTIME_DIR)$/i.test(key)));
if (!program || !/^[a-z][a-z0-9_-]{0,47}$/.test(channel) || !fs.statSync(folder).isDirectory()) {
  console.error('Usage: node relay-worker.mjs <project-folder> <channel> <executable> [arguments...]');
  process.exit(1);
}

const workerId = randomUUID();
const advert = path.join(folder, workerId + '.worker.json');
const agy = routed && host === 'antigravity' && args.length === 0;
const gguf = routed && host === 'gguf' && path.basename(args[0] || '') === 'relay_gguf.py';
const validId = /^[a-zA-Z0-9][a-zA-Z0-9._:/+-]{0,127}$/;
let models = choices?.split(',') ?? [];
if (agy) {
  // Only expose IDs from the installed CLI. Never guess a model from a family name.
  const available = execFileSync(program, ['models'], { env, timeout: 10000, encoding: 'utf8' })
    .split(/\r?\n/).map(line => line.split('\t')[0].trim())
    .filter(id => validId.test(id) && !/^(model|name|id)$/i.test(id));
  if (choices === 'discover') models = available;
  else if (models.some(id => !available.includes(id))) throw new Error('Model not listed by agy models.');
} else if (gguf) {
  if (!args[1] || !fs.statSync(args[1]).isFile()) throw new Error('Supply a local GGUF path.');
  models = [path.basename(args[1], '.gguf').replace(/[^A-Za-z0-9._+-]/g, '_')];
} else if (routed && !args.includes('{model}')) {
  throw new Error('A routed command must include {model} as a separate argument.');
}
if (routed && (!/^[a-z][a-z0-9_-]{0,47}$/.test(host) || !models.length || models.length > 128 ||
    !models.every(id => validId.test(id)) || !['prefer','normal','reserve'].includes(policy) ||
    !['general','architecture','implementation','debugging','code_review','ui_design','research','testing','documentation'].includes(specialty))) {
  throw new Error('Invalid worker settings. Check host, exact model IDs, specialty and quota preference.');
}
let busy = false;
function advertise() {
  const profile = { id: workerId, host, models, channel, specialty, policy, busy,
    selection: agy ? 'agy' : gguf ? 'gguf' : 'argument' };
  fs.writeFileSync(advert + '.tmp', JSON.stringify(profile), { mode: 0o600, flag: 'wx' });
  fs.renameSync(advert + '.tmp', advert);
}
if (routed) {
  advertise();
  setInterval(advertise, 4000).unref();
  process.on('exit', () => fs.rmSync(advert, { force: true }));
  for (const sig of ['SIGINT','SIGTERM']) process.on(sig, () => process.exit(0));
  console.log(host, models.join(', '), specialty, policy);
}

function invoke(job, file) {
  return new Promise((resolve) => {
    // Keep the CLI's installed user profile but omit inherited provider keys.
    const model = job.route?.model ?? models[0];
    const argv = agy ? ['-p', job.prompt, '--model', model, '--output-format', 'json', '--sandbox', '--mode', 'plan', '--print-timeout', '120s']
      : args.map(arg => routed && arg === '{model}' ? model : arg);
    const child = spawn(program, argv, { shell: false, env, stdio: ['pipe', 'pipe', 'inherit'] });
    let bytes = 0;
    const chunks = [];
    const timer = setInterval(() => {
      if (!fs.existsSync(file) || Date.now() >= job.expiresAt) child.kill();
    }, 500);
    child.on('error', () => {
      clearInterval(timer);
      resolve({ error: 'Cannot start the relay program. Check its path and permissions.' });
    });
    child.stdin.on('error', () => {}); // A command may exit before reading input.
    child.stdout.on('data', chunk => {
      bytes += chunk.length;
      if (bytes > 262144) child.kill();
      else chunks.push(chunk);
    });
    child.on('close', code => {
      clearInterval(timer);
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (bytes > 262144) resolve({ error: 'Worker output exceeded 256 KiB.' });
      else if (code !== 0 || !text) resolve({ error: 'Worker returned no usable response. Check its terminal.' });
      else if (agy) {
        try {
          const line = text.split(/\r?\n/).reverse().find(row => row.trim().startsWith('{'));
          const result = JSON.parse(line);
          if (!result.response || /fail|error|cancel/i.test(result.status)) throw new Error();
          resolve({ text: result.response, reportedModel: result.model ?? result.model_id ?? null });
        } catch { resolve({ error: 'Invalid or unsuccessful agy response.' }); }
      } else resolve({ text });
    });
    child.stdin.end(agy ? '' : job.prompt + '\n');
  });
}

console.log('Waiting for Local Relay requests on channel ' + channel);
for (;;) {
  for (const name of fs.readdirSync(folder)) {
    if (!/^[a-f0-9-]{36}\.request\.json$/.test(name)) continue;
    const file = path.join(folder, name);
    const id = name.slice(0, 36);
    const base = path.join(folder, id);
    const output = base + '.reply.json';
    const lock = base + '.lock';
    let claimed = false;
    try {
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.size > 4 * 1024 * 1024) continue;
      const job = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (job.channel !== channel || job.id !== id || !(job.expiresAt > Date.now()) || typeof job.prompt !== 'string') continue;
      if (job.route && (!routed || job.route.workerId !== workerId || job.route.host !== host || !models.includes(job.route.model))) continue;
      if (!job.route && policy === 'reserve') continue;
      if (fs.existsSync(output)) continue;
      fs.writeFileSync(lock, '', { flag: 'wx', mode: 0o600 });
      claimed = true;
      if (!fs.existsSync(file) || fs.existsSync(output)) continue;
      console.log('Processing ' + id);
      busy = true;
      if (routed) advertise();
      const result = await invoke(job, file).catch(() => ({ error: 'Could not launch relay command.' }));
      if (!fs.existsSync(file) || Date.now() >= job.expiresAt) continue;
      fs.writeFileSync(output + '.tmp', JSON.stringify({ id, workerId, model: job.route?.model, ...result }), { flag: 'wx', mode: 0o600 });
      fs.renameSync(output + '.tmp', output);
    } catch (err) {
      if (!['ENOENT','EEXIST'].includes(err.code)) console.error(err.message);
    } finally {
      if (busy) {
        busy = false;
        if (routed) advertise();
      }
      if (claimed) fs.rmSync(lock, { force: true });
    }
  }
  await sleep(500);
}
