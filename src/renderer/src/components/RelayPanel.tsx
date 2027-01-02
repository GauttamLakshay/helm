import React, { useEffect, useState } from 'react';
import { Cable, Copy, X } from 'lucide-react';
import type { AgentConfig, ProjectRecord, LaunchAccess, LaunchSpec } from '@shared/types';
import type { HelmAPI } from '@shared/ipc';
import { getBridgeAPI } from '../api';

export type ConnectionStatus = {
  projectId: string;
  manual: boolean;
  off: boolean;
  channels: string[];
};

interface Props {
  onStatus: (status: ConnectionStatus) => void;
  project: ProjectRecord;
  agents: AgentConfig[];
}

export function RelayPanel({ project, agents, onStatus }: Props) {
  const [state, setState] = useState<Awaited<ReturnType<HelmAPI['relayState']>>>();
  const [mode, setMode] = useState('codex');
  const [caller, setCaller] = useState('codex');
  const [modelIds, setModelIds] = useState('');
  const [hostName, setHostName] = useState('custom');
  const [specialty, setSpecialty] = useState('general');
  const [policy, setPolicy] = useState('normal');
  const [channel, setChannel] = useState('');
  const [pairCode, setPairCode] = useState('');
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState('');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const channels = [...new Set(agents.filter(a => a.enabled && a.providerId === 'relay').map(a => a.model))];
  const jobs = state?.jobs ?? [];
  const job = jobs.find(j => j.id === selected) ?? jobs[0];
  const manual = jobs.some(j => !j.asking && !j.route);
  useEffect(() => {
    if (state) onStatus({
      projectId: project.id, manual, off: state.settings.access === 'off',
      channels: state.workers.map(w => w.channel),
    });
  },[manual,project.id,onStatus,state]);
  const draft = job ? drafts[job.id] ?? '' : '';

  useEffect(() => {
    const api = getBridgeAPI();
    let version = 0;
    const refresh = async () => {
      const current = ++version;
      try {
        const next = await api.relayState(project.id);
        if (version !== current) return;
        setState(next);
        setDrafts(old => Object.fromEntries(next.jobs.map(j => [j.id, old[j.id] ?? ''])));
      } catch (e) {
        if (version === current) setError(String(e));
      }
    };
    const unsubscribe = api.onRelayChange(refresh);
    void refresh();
    const timer = open ? setInterval(refresh, 5000) : undefined;
    return () => { version++; unsubscribe(); clearInterval(timer); };
  }, [project.id, open]);

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setNotice('Copied');
      setError('');
    } catch { setError('Select and copy the text manually.'); }
  };

  const submit = async (text: string | null) => {
    if (!job || busy) return;
    setBusy(true);
    setError('');
    try { await getBridgeAPI().replyRelay(project.id, job.id, text); }
    catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  };

  // Quote each argument for PowerShell and POSIX shells (including apostrophes).
  const quote = (s: string) => "'" + s.replaceAll("'", navigator.platform.startsWith('Win') ? "''" : "'\\''") + "'";
  const host = mode === 'custom' ? hostName : mode;
  const ids = mode === 'gguf' ? 'local' : modelIds.trim() || (mode === 'antigravity' ? 'discover' : '');
  const routed = Boolean(ids);
  const valid = /^[a-z][a-z0-9_-]{0,47}$/.test(host) && (!ids || ids.split(',').every(x => /^[a-zA-Z0-9][a-zA-Z0-9._:/+-]{0,127}$/.test(x)));
  const prefix = routed ? ' --route ' + host + ' ' + quote(ids) + ' ' + specialty + ' ' + policy : '';
  const pin = routed ? ' --model ' + quote('{model}') : '';
  const suffix = mode === 'gguf' && state ? ' python ' + quote(state.gguf) + ' '
    : mode === 'antigravity' ? ' agy'
    : mode === 'codex' ? ' codex exec --sandbox read-only' + pin + ' -'
    : mode === 'claude' ? ' claude -p --tools=' + pin : ' ';
  const command = state && channels.length && valid
    ? 'node ' + quote(state.worker) + ' ' + quote(state.folder) + ' ' + (channels.includes(channel) ? channel : job?.channel ?? channels[0]) + prefix + suffix
    : '';
  const update = async (action: () => Promise<void>) => {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      await action();
      setState(await getBridgeAPI().relayState(project.id));
    } catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  };
  const saveLauncher = () => update(() => getBridgeAPI().addLauncher(project.id, {
    channel: channels.includes(channel) ? channel : job?.channel ?? channels[0], host,
    models: ids.split(','), policy: policy as LaunchSpec['policy'], specialty: specialty as LaunchSpec['specialty'],
  }));
  const clientArgs = state ? [state.client, state.dataDir, project.id, caller] : [];
  const config = caller === 'codex'
    ? '[mcp_servers.helm_relay]\ncommand = "node"\nargs = ' + JSON.stringify(clientArgs)
    : JSON.stringify({ mcpServers: { helm_relay: { command: 'node', args: clientArgs } } }, null, 2);

  return <>
    <button className={'btn relay-open' + (jobs.length ? ' btn-primary' : '')} onClick={() => setOpen(true)}>
      <Cable size={15}/> {jobs.length ? manual ? 'Add reply' : 'AI requests · ' + jobs.length : state?.settings.access === 'off' ? 'AI paused' : state?.workers.length ? 'AI connections' : 'Connect AI'}
    </button>
    {open && <div className="modal-backdrop" onKeyDown={e => { if (e.key === 'Escape') setOpen(false); }}>
      <section className="modal-card relay-panel" role="dialog" aria-modal="true" aria-label="AI connections">
        <div className="relay-line">
          <strong style={{fontSize: 16}}>{job ? 'AI requests' : 'Connect your AI'}</strong>
          <span className="tag">{project.relayOnly ? 'No API key' : 'Mixed project'}</span>
          <button autoFocus className="btn-icon" style={{marginLeft:'auto'}} aria-label="Close" onClick={() => setOpen(false)}><X size={16}/></button>
        </div>
        {project.relayOnly && state?.settings && <>
          <div className="relay-line">
            <strong>Project access</strong>
            <select aria-label="Project access" style={{width:'auto',marginLeft:'auto'}} className="select"
              value={state.settings.access} disabled={busy} onChange={e => {
                const value = e.target.value as LaunchAccess;
                void update(async () => { await getBridgeAPI().launchAccess(project.id, value); if (value === 'off') setPairCode(''); });
              }}>
              <option value="ask">Ask every time</option>
              <option value="turbo">Turbo</option>
              <option value="off">Off</option>
            </select>
          </div>
          <div>{state.settings.access === 'turbo' ? 'Approved relay tools can start automatically and use their own quotas.'
            : state.settings.access === 'off' ? 'AI requests are paused. Choose Ask every time or Turbo to resume.' : 'Helm asks before sharing a prompt or starting an assistant.'}</div>
          {state.settings.profiles.map(p => <div className="relay-line" key={p.id}>
            <div style={{flex:1,minWidth:0,overflowWrap:'anywhere'}} title={p.executable}>
              <strong>{p.host}</strong> · {p.channel} · {p.policy}<br/>{p.models.join(', ')}
            </div>
            <button className="btn btn-sm" disabled={busy} onClick={() => update(() => getBridgeAPI().removeLauncher(project.id, p.id))}>Remove</button>
          </div>)}
        </>}
        {job && <>
          <div className="relay-line">
            {jobs.map(j => <button className={'btn btn-sm' + (j.id === job.id ? ' btn-primary' : '')}
              key={j.id} onClick={() => { setSelected(j.id); setNotice(''); }}>
              {j.agent} · {j.id.slice(0, 5)}
            </button>)}
          </div>
          <div>Channel <b>{job.channel}</b> · Expires by {new Date(job.expiresAt).toLocaleTimeString()}</div>
          <textarea className="input mono" aria-label="Prompt" value={job.prompt} readOnly />
          <div className="relay-line">
            <button className="btn btn-sm" onClick={() => copy(job.prompt)}><Copy size={13}/> Copy prompt</button>
            <span>Check included project data before sharing.</span>
          </div>
          {job.asking ? <strong>Awaiting launch permission</strong> : job.route ? <strong>Assigned to {job.route.host} · {job.route.model}. Waiting for the selected worker.</strong> : <>
          <textarea className="input" aria-label="Assistant reply"  placeholder="Paste the assistant’s full reply here, including any action blocks."
            value={draft} onChange={e => setDrafts({...drafts, [job.id]: e.target.value})} />
          <div>Only paste replies you trust. They can ask other assistants for help or start project checks.</div>
          </>}
          <div className="relay-line">
            <button className="btn btn-sm" disabled={busy} onClick={() => submit(null)}>Cancel request</button>
            {!job.asking && !job.route && <button className="btn btn-primary btn-sm" disabled={busy || !draft.trim()} onClick={() => submit(draft)}>Return reply</button>}
          </div>
        </>}
        <details open={!job && !state?.settings.profiles.length}>
          <summary>{project.relayOnly ? 'Connect an installed assistant' : 'Automatic connection · Node.js 22+'}</summary>
          <p>Choose an assistant you’ve already installed and signed in to. Match the role to the assistant selected in Chat.</p>
          <div className="grid-2">
            <label>Team role<select className="select" aria-label="Channel" value={channel || job?.channel || channels[0]} onChange={e => setChannel(e.target.value)}>
              {channels.map(c => <option key={c} value={c}>{agents.find(a=>a.providerId==='relay' && a.model===c)?.name ?? c}</option>)}
            </select></label>
            <label>Assistant<select className="select" aria-label="Worker" value={mode} onChange={e => { setMode(e.target.value); setModelIds(''); }}>
              <option value="custom">Custom program</option>
              <option value="gguf">Offline GGUF model</option>
              <option value="antigravity">Antigravity CLI · cloud{state?.detected?.includes('antigravity') ? ' · found' : ''}</option>
              <option value="codex">Codex CLI · cloud{state?.detected?.includes('codex') ? ' · found' : ''}</option>
              <option value="claude">Claude Code · cloud{state?.detected?.includes('claude') ? ' · found' : ''}</option>
            </select></label>
          </div>
          {mode === 'custom' && <input className="input" aria-label="App name" value={hostName} onChange={e => setHostName(e.target.value)} />}
          {mode !== 'gguf' && <label>Model ID
            <input className="input" value={modelIds} onChange={e => setModelIds(e.target.value.replace(/, +/g, ','))}
              placeholder={mode === 'antigravity' ? 'Discover with agy models' : 'Enter the model ID from your assistant'} />
          </label>}
          {routed && <details><summary>Team preferences</summary>
            <div className="grid-2">
              <select className="select" aria-label="Specialty" value={specialty} onChange={e => setSpecialty(e.target.value)}>
                {['general','architecture','implementation','debugging','code_review','ui_design','research','testing','documentation'].map(x =>
                  <option key={x} value={x}>{x === 'architecture' ? 'Planning & architecture' : x.replace('_',' ')}</option>)}
              </select>
              <select className="select" aria-label="Quota preference" value={policy} onChange={e => setPolicy(e.target.value)}>
                <option value="prefer">Prefer this worker</option><option value="normal">Normal priority</option>
                <option value="reserve">Reserve · explicit only</option>
              </select>
            </div>
            <p>Preferences guide routing. Helm cannot read every app’s remaining quota. Run separate workers for models with different strengths.</p>
          </details>}
          {project.relayOnly && <>
            <button className="btn btn-primary" disabled={!valid || !channels.length || busy || !routed || (mode === 'antigravity' && !modelIds.trim())}
              onClick={saveLauncher}>Connect assistant</button>
            <p>{mode === 'gguf' ? 'Select your model file. Requires Python and llama-cpp-python.'
              : mode === 'custom' ? 'Select an executable that takes --model ID and reads a prompt from stdin.'
              : 'For multiple models, separate IDs with commas. The first is the default.'}</p>
          </>}
          <details><summary>Advanced · Start a terminal worker</summary>
          {mode === 'custom' && routed && <p>Include the literal argument <b>{quote('{model}')}</b> where your program expects its model ID.</p>}
          <p>{mode === 'custom' ? 'Append the executable and arguments. It must read standard input and print a reply.'
            : mode === 'gguf' ? 'Requires Python with llama-cpp-python. Append the quoted path to your local GGUF chat model.'
            : 'Only use with a separately installed CLI signed in to your chosen plan. The CLI sends prompts to its provider and may incur charges.'}</p>
          <code>{command || (valid ? 'Enable a relay agent to get started.' : 'Check the app name and model IDs. Omit spaces.')}</code>
          {command && <button className="btn btn-sm" onClick={() => copy(command)}>Copy command{mode === 'custom' || mode === 'gguf' ? ' prefix' : ''}</button>}
          <p>Run one worker per channel or change the channel in agent settings. Available channels: {channels.join(', ') || 'none'}.</p>
          <div>Workers can see project context and use their own account, permissions and quota. Helm does not supply API keys or monitor external billing.</div>
          </details>
        </details>
        {!job && <>
          <details><summary>Copy and paste replies from any chat</summary>
            <p>Send a message in Chat, then click the waiting request at the top. Copy the prompt into your AI chat and paste the reply back here.</p>
          </details>
        </>}
        {project.relayOnly && state && <details className="relay-extra">
          <summary>Other connections and advanced settings</summary>
          <details>
            <summary>Use alongside ChatGPT · browser side panel</summary>
            <p>In Chrome or Edge extensions, enable developer mode and load this unpacked folder. Open the Helm extension beside your chat.</p>
            <code>{state.extension}</code>
            <div className="relay-line">
              <button disabled={busy || state.settings.access === 'off'} className="btn btn-sm" onClick={() => update(async () => {
                const code = await getBridgeAPI().pairPanel(project.id, true);
                setPairCode(code);
                await copy(code);
              })}>{state.paired ? 'Replace & copy code' : 'Copy pairing code'}</button>
              {state.paired && <button className="btn btn-sm" onClick={() => update(async () => {
                await getBridgeAPI().pairPanel(project.id, false); setPairCode('');
              })}>Revoke</button>}
            </div>
            {pairCode && state.paired && <input aria-label="Session code" className="input" type="password" readOnly value={pairCode} onFocus={e => e.target.select()} />}
            <p>Paste only into the extension. This private code grants text delegation for {project.name} until revoked or Helm exits. Keep the panel open to see replies.</p>
          </details>
          <strong>Terminal workers · {state?.workers?.filter(w => !w.onDemand).length ?? 0}</strong>
          {state?.workers?.filter(w => !w.onDemand).map(w => <div key={w.id} style={{overflowWrap:'anywhere'}}>
            <b>{w.host} / {w.channel}</b> · {w.busy ? 'busy' : 'listening'} · {w.specialty} · {w.policy}
            <div>{w.models.join(', ')}</div>
          </div>)}
          <details>
            <summary>Delegate from an existing assistant</summary>
            <p>Enter the calling app’s name. Add this entry to its MCP configuration and reload it. Use lowercase names such as codex, claude or antigravity.</p>
            <input className="input" aria-label="Calling app" value={caller} onChange={e => setCaller(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g,''))} />
            {caller && state && <>
              <pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{config}</pre>
              <button className="btn btn-sm" onClick={() => copy(config)}>Copy configuration</button>
              <p>For assistants with terminal access, append team, skills "keywords" or delegate to this command.</p>
              <code>{'node ' + clientArgs.map(quote).join(' ')}</code>
            </>}
          </details>
        </details>}
        {notice && <span role="status">{notice}</span>}
        {error && <div role="alert" className="tag tag-err">{error}</div>}
      </section>
    </div>}
  </>;
}
