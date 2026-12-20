import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import type {
  HostSetupStatus,
  HostVerifyResult,
  NativeAgentSession,
  NativeHostId,
  NativeReadinessState,
} from '../shared/types';
import { probeAgyCli } from './providers/antigravity';

function getMcpServerPath(): string {
  const candidates = [
    path.resolve(process.cwd(), 'dist-electron', 'mcp-server.cjs'),
    path.resolve(__dirname, 'mcp-server.cjs'),
    path.resolve(__dirname, '..', 'dist-electron', 'mcp-server.cjs'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c.replace(/\\/g, '/');
  }
  return candidates[0].replace(/\\/g, '/');
}

function codexConfigPath(): string {
  return path.join(os.homedir(), '.codex', 'config.toml');
}

function codexAuthPath(): string {
  return path.join(os.homedir(), '.codex', 'auth.json');
}

function antigravityConfigPath(): string {
  return path.join(os.homedir(), '.gemini', 'antigravity', 'mcp_config.json');
}

function hasClaudeCli(): { installed: boolean; version: string | null; loggedIn: boolean } {
  try {
    const out = execFileSync('claude', ['--version'], {
      encoding: 'utf8',
      timeout: 4000,
      windowsHide: true,
    });
    let loggedIn = false;
    try {
      const authOut = execFileSync('claude', ['auth', 'status'], {
        encoding: 'utf8',
        timeout: 4000,
        windowsHide: true,
      });
      const parsed = JSON.parse(authOut) as { loggedIn?: boolean };
      loggedIn = Boolean(parsed.loggedIn);
    } catch {
      loggedIn = false;
    }
    return { installed: true, version: out.trim(), loggedIn };
  } catch {
    return { installed: false, version: null, loggedIn: false };
  }
}

function isClaudeMcpConfigured(): boolean {
  try {
    const out = execFileSync('claude', ['mcp', 'list'], {
      encoding: 'utf8',
      timeout: 5000,
      windowsHide: true,
    });
    return /\bhelm\b/i.test(out);
  } catch {
    return false;
  }
}

function computeReadiness(opts: {
  installed: boolean;
  mcpConfigured: boolean;
  sessionRegistered: boolean;
  authVerified: boolean;
  executionReady: boolean;
  awaitingUserAction: boolean;
}): NativeReadinessState {
  if (!opts.installed) return 'offline';
  if (opts.executionReady) return 'available_for_execution';
  if (opts.awaitingUserAction) return 'awaiting_user_action';
  if (opts.sessionRegistered) return 'session_registered';
  if (opts.mcpConfigured) return 'mcp_configured';
  if (!opts.authVerified) return 'installed_unauthenticated';
  return 'offline';
}

export function getHostStatuses(
  registeredSessions: NativeAgentSession[] = [],
  pendingByApp: Record<string, number> = {}
): HostSetupStatus[] {
  const hasRecentSession = (appId: string) => {
    const cutoff = Date.now() - 30 * 60 * 1000;
    return registeredSessions.some(
      (s) => s.appId === appId && s.status !== 'offline' && Date.parse(s.lastHeartbeatAt) >= cutoff
    );
  };

  // --- Codex ---
  const cCfgPath = codexConfigPath();
  const cInstalled = fs.existsSync(path.dirname(cCfgPath));
  let cMcp = false;
  if (fs.existsSync(cCfgPath)) {
    try {
      cMcp = /\[mcp_servers\.helm\]/.test(fs.readFileSync(cCfgPath, 'utf8'));
    } catch {
      cMcp = false;
    }
  }
  const cAuth = fs.existsSync(codexAuthPath()) || Boolean(process.env.CODEX_API_KEY || process.env.OPENAI_API_KEY);
  const cSess = hasRecentSession('codex');
  const cPending = pendingByApp.codex ?? 0;
  const cExecReady = cInstalled && cAuth;

  // --- Antigravity ---
  const aCfgPath = antigravityConfigPath();
  const aInstalled = fs.existsSync(path.dirname(aCfgPath));
  let aMcp = false;
  if (fs.existsSync(aCfgPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(aCfgPath, 'utf8')) as { mcpServers?: Record<string, unknown> };
      aMcp = Boolean(parsed.mcpServers && 'helm' in parsed.mcpServers);
    } catch {
      aMcp = false;
    }
  }
  const agy = probeAgyCli();
  const aSess = hasRecentSession('antigravity');
  const aPending = pendingByApp.antigravity ?? 0;
  const aAuthVerified = agy.authenticated;
  const aExecReady = agy.installed && agy.authenticated;
  const aAwaitingUser = !aExecReady && aMcp && (aPending > 0 || !aSess);

  // --- Claude Code ---
  const cl = hasClaudeCli();
  const clMcp = cl.installed ? isClaudeMcpConfigured() : false;
  const clAuth = cl.loggedIn || Boolean(process.env.ANTHROPIC_API_KEY);
  const clSess = hasRecentSession('claude');
  const clExecReady = cl.installed && clAuth;

  return [
    {
      host: 'codex',
      installed: cInstalled,
      configured: cMcp,
      mcpConfigured: cMcp,
      sessionRegistered: cSess,
      authVerified: cAuth,
      executionReady: cExecReady,
      awaitingUserAction: cPending > 0 && !cExecReady,
      readinessState: computeReadiness({
        installed: cInstalled,
        mcpConfigured: cMcp,
        sessionRegistered: cSess,
        authVerified: cAuth,
        executionReady: cExecReady,
        awaitingUserAction: cPending > 0 && !cExecReady,
      }),
      executionTrigger: 'automatic_cli',
      triggerNote: 'Supports automatic execution via official @openai/codex-sdk / `codex exec` using existing ChatGPT login.',
      configPath: cCfgPath,
      backupPath: `${cCfgPath}.helm.bak`,
      detail: !cInstalled
        ? 'Codex directory (~/.codex) not found.'
        : cMcp
          ? `MCP configured · ${cAuth ? 'ChatGPT/API auth detected' : 'auth missing'}${cSess ? ' · session active' : ''}.`
          : `Installed · MCP not configured${cAuth ? ' · auth detected' : ' · auth missing'}.`,
      automatedSupported: cInstalled,
    },
    {
      host: 'antigravity',
      installed: aInstalled || agy.installed,
      configured: aMcp,
      mcpConfigured: aMcp,
      sessionRegistered: aSess,
      authVerified: aAuthVerified,
      executionReady: aExecReady,
      awaitingUserAction: aAwaitingUser,
      readinessState: computeReadiness({
        installed: aInstalled || agy.installed,
        mcpConfigured: aMcp,
        sessionRegistered: aSess,
        authVerified: aAuthVerified,
        executionReady: aExecReady,
        awaitingUserAction: aAwaitingUser,
      }),
      executionTrigger: aExecReady ? 'automatic_cli' : 'user_assisted_inbox',
      triggerNote: aExecReady
        ? `Official Antigravity CLI (agy ${agy.version ?? ''}) authenticated — zero-click headless execution available via helm_delegate(target="antigravity") with no API key.`
        : 'Install & sign in to official Antigravity CLI (`agy`) for automatic headless execution, or use MCP inbox (`helm_queue_poll`).',
      configPath: aCfgPath,
      backupPath: `${aCfgPath}.helm.bak`,
      detail: aExecReady
        ? `agy ${agy.version ?? ''} authenticated (Gemini Helium/Hydrogen ready)${aMcp ? ' · IDE MCP configured' : ''}.`
        : !aInstalled
          ? 'Antigravity directory (~/.gemini/antigravity) not found.'
          : aMcp
            ? `MCP configured · user-assisted inbox (${aPending} pending)${aSess ? ' · session active' : ' · awaiting session poll'}.`
            : 'Installed · MCP not configured (user-assisted task inbox supported).',
      automatedSupported: aInstalled,
    },
    {
      host: 'claude',
      installed: cl.installed,
      configured: clMcp,
      mcpConfigured: clMcp,
      sessionRegistered: clSess,
      authVerified: clAuth,
      executionReady: clExecReady,
      awaitingUserAction: false,
      readinessState: computeReadiness({
        installed: cl.installed,
        mcpConfigured: clMcp,
        sessionRegistered: clSess,
        authVerified: clAuth,
        executionReady: clExecReady,
        awaitingUserAction: false,
      }),
      executionTrigger: cl.installed ? 'automatic_cli' : 'unsupported',
      triggerNote: clAuth
        ? 'Supports official `claude mcp` and @anthropic-ai/claude-agent-sdk execution.'
        : 'CLI installed, NOT logged in (`claude auth status` → loggedIn: false). Run `claude auth login` or add ANTHROPIC_API_KEY.',
      configPath: 'claude mcp add/remove',
      detail: !cl.installed
        ? 'Claude Code CLI (`claude`) not found on PATH.'
        : !clAuth
          ? `CLI installed (${cl.version}), NOT authenticated — offline for execution.`
          : clMcp
            ? `Authenticated & MCP configured (${cl.version}).`
            : `Authenticated (${cl.version}) · MCP not configured.`,
      automatedSupported: cl.installed,
    },
  ];
}

/**
 * Connects Helm Hub to Codex, Antigravity, or Claude Code using ONLY
 * officially documented configuration mechanisms, creating a `.helm.bak`
 * backup before modifying any file and preserving all other MCP servers.
 */
export function connectHost(host: NativeHostId, workspacePath: string): HostSetupStatus {
  const mcpPath = getMcpServerPath();
  const cleanWs = path.resolve(workspacePath).replace(/\\/g, '/');

  if (host === 'codex') {
    const cfgPath = codexConfigPath();
    if (!fs.existsSync(path.dirname(cfgPath))) {
      throw new Error('Codex config directory (~/.codex) does not exist.');
    }
    const existing = fs.existsSync(cfgPath) ? fs.readFileSync(cfgPath, 'utf8') : '';
    if (fs.existsSync(cfgPath)) {
      fs.writeFileSync(`${cfgPath}.helm.bak`, existing, 'utf8');
    }
    const stripped = removeCodexHelmBlock(existing).trimEnd();
    const block = [
      '',
      '[mcp_servers.helm]',
      'command = "node"',
      `args = ["${mcpPath}"]`,
      '',
      '[mcp_servers.helm.env]',
      'HELM_CALLER = "codex"',
      `HELM_WORKSPACE = "${cleanWs}"`,
      'HELM_MAX_DEPTH = "1"',
      '',
    ].join('\n');
    fs.writeFileSync(cfgPath, `${stripped}\n${block}`, 'utf8');
    return getHostStatuses().find((h) => h.host === 'codex')!;
  }

  if (host === 'antigravity') {
    const cfgPath = antigravityConfigPath();
    if (!fs.existsSync(path.dirname(cfgPath))) {
      throw new Error('Antigravity directory (~/.gemini/antigravity) does not exist.');
    }
    let obj: Record<string, unknown> = { mcpServers: {} };
    if (fs.existsSync(cfgPath)) {
      const raw = fs.readFileSync(cfgPath, 'utf8');
      fs.writeFileSync(`${cfgPath}.helm.bak`, raw, 'utf8');
      obj = JSON.parse(raw) as Record<string, unknown>;
    }
    const servers = (typeof obj.mcpServers === 'object' && obj.mcpServers ? { ...(obj.mcpServers as Record<string, unknown>) } : {});
    servers.helm = {
      command: 'node',
      args: [mcpPath],
      env: {
        HELM_CALLER: 'antigravity',
        HELM_WORKSPACE: cleanWs,
        HELM_MAX_DEPTH: '1',
      },
    };
    obj.mcpServers = servers;
    fs.writeFileSync(cfgPath, JSON.stringify(obj, null, 2) + '\n', 'utf8');
    return getHostStatuses().find((h) => h.host === 'antigravity')!;
  }

  // Claude Code official CLI
  try {
    execFileSync('claude', ['mcp', 'remove', 'helm'], { stdio: 'ignore', timeout: 6000, windowsHide: true });
  } catch {
    // Ignore if absent.
  }
  execFileSync(
    'claude',
    [
      'mcp',
      'add',
      'helm',
      '-e',
      'HELM_CALLER=claude',
      '-e',
      `HELM_WORKSPACE=${cleanWs}`,
      '-e',
      'HELM_MAX_DEPTH=1',
      '--',
      'node',
      mcpPath,
    ],
    { encoding: 'utf8', timeout: 10_000, windowsHide: true }
  );
  return getHostStatuses().find((h) => h.host === 'claude')!;
}

export function disconnectHost(host: NativeHostId): HostSetupStatus {
  if (host === 'codex') {
    const cfgPath = codexConfigPath();
    if (fs.existsSync(cfgPath)) {
      const existing = fs.readFileSync(cfgPath, 'utf8');
      fs.writeFileSync(`${cfgPath}.helm.bak`, existing, 'utf8');
      fs.writeFileSync(cfgPath, removeCodexHelmBlock(existing), 'utf8');
    }
    return getHostStatuses().find((h) => h.host === 'codex')!;
  }

  if (host === 'antigravity') {
    const cfgPath = antigravityConfigPath();
    if (fs.existsSync(cfgPath)) {
      const raw = fs.readFileSync(cfgPath, 'utf8');
      fs.writeFileSync(`${cfgPath}.helm.bak`, raw, 'utf8');
      const obj = JSON.parse(raw) as { mcpServers?: Record<string, unknown> };
      if (obj.mcpServers && 'helm' in obj.mcpServers) {
        delete obj.mcpServers.helm;
        fs.writeFileSync(cfgPath, JSON.stringify(obj, null, 2) + '\n', 'utf8');
      }
    }
    return getHostStatuses().find((h) => h.host === 'antigravity')!;
  }

  try {
    execFileSync('claude', ['mcp', 'remove', 'helm'], { stdio: 'ignore', timeout: 6000, windowsHide: true });
  } catch {
    // Ignore if absent.
  }
  return getHostStatuses().find((h) => h.host === 'claude')!;
}

/**
 * Deterministic verification: confirms host config registration AND boots the
 * actual configured `mcp-server.cjs` over stdio to verify `tools/list` responds.
 */
export async function verifyHost(host: NativeHostId, workspacePath: string): Promise<HostVerifyResult> {
  const status = getHostStatuses().find((h) => h.host === host)!;
  const mcpPath = getMcpServerPath();
  if (!fs.existsSync(mcpPath)) {
    return { host, ok: false, mcpServerBoots: false, toolsExposed: [], message: `MCP server missing at ${mcpPath}` };
  }

  const tools = await new Promise<string[]>((resolve) => {
    const proc = spawn(process.execPath, [mcpPath], {
      env: { ...process.env, HELM_WORKSPACE: workspacePath, HELM_CALLER: host },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const rl = readline.createInterface({ input: proc.stdout });
    const timer = setTimeout(() => {
      try {
        proc.kill();
      } catch {
        // Ignore.
      }
      resolve([]);
    }, 6000);
    rl.on('line', (line) => {
      try {
        const msg = JSON.parse(line) as { id?: number; result?: { tools?: Array<{ name: string }> } };
        if (msg.id === 2) {
          clearTimeout(timer);
          proc.stdin.end();
          resolve((msg.result?.tools ?? []).map((t) => t.name));
        }
      } catch {
        // Ignore noise.
      }
    });
    proc.on('error', () => {
      clearTimeout(timer);
      resolve([]);
    });
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {} } }) + '\n');
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\n');
  });

  const boots = tools.includes('helm_queue_submit') && tools.includes('helm_queue_poll');
  const ok = status.mcpConfigured && boots;
  return {
    host,
    ok,
    mcpServerBoots: boots,
    toolsExposed: tools,
    message: !status.mcpConfigured
      ? `MCP server boots (${tools.length} tools), but Helm is not registered in ${host} config yet.`
      : boots
        ? `Verified: ${host} config points to Helm MCP (${tools.length} tools ready).`
        : `Registered in ${host}, but stdio MCP server failed to expose queue tools.`,
  };
}

function removeCodexHelmBlock(toml: string): string {
  const lines = toml.split(/\r?\n/);
  const out: string[] = [];
  let skip = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^\[mcp_servers\.helm(\.env)?\]$/.test(trimmed)) {
      skip = true;
      continue;
    }
    if (skip && trimmed.startsWith('[')) {
      skip = false;
    }
    if (!skip) out.push(line);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n');
}
