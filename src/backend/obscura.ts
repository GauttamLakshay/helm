import { execFile } from 'node:child_process';
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { webFormat, clipResult } from '../shared/canvas';
import { findProgram } from './launch';
import type { SecurityGuard } from './security';

const blocked = new BlockList();
for (const range of ['0.0.0.0/8','10.0.0.0/8','100.64.0.0/10','127.0.0.0/8','169.254.0.0/16',
  '172.16.0.0/12','192.0.0.0/24','192.0.2.0/24','192.168.0.0/16','198.18.0.0/15',
  '198.51.100.0/24','203.0.113.0/24','224.0.0.0/3']) {
  const [address, bits] = range.split('/');
  blocked.addSubnet(address, Number(bits));
}
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
blocked.addSubnet('2001:db8::', 32, 'ipv6');
blocked.addSubnet('2002::', 16, 'ipv6');

export async function publicPage(input: string) {
  if (typeof input !== 'string' || input.length > 2048) throw new Error('Enter a URL up to 2048 characters.');
  const url = new URL(input);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) {
    throw new Error('Use a public HTTP(S) page without credentials or custom ports.');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  const denial = 'Private and local network pages are disabled.';
  if (!isIP(host) && (!host.includes('.') || /\.(localhost|local|internal)$/i.test(host))) throw new Error(denial);
  const addresses = isIP(host) ? [{ address: host }] : await lookup(host, {all: true});
  if (!addresses.length || addresses.some(({address}) => isIP(address) === 6
    ? !globalV6.check(address, 'ipv6') || blocked.check(address, 'ipv6')
    : blocked.check(address))) throw new Error(denial);
  return url.href;
}

// The CLI also applies its private-network policy on redirects and subresources.
// Use a fresh working directory and never inherit browser profiles or Obscura flags.
export async function capturePage(input: string, format: string, security: SecurityGuard) {
  const mode = webFormat.parse(format);
  const executable = findProgram('obscura');
  if (!executable) throw new Error('Install Obscura on PATH and restart Helm.');
  const url = await publicPage(input);
  const dir = await mkdtemp(path.join(tmpdir(), 'helm-page-'));
  try {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(PATH|SYSTEMROOT|WINDIR|LANG)$/i.test(k)));
    const { stdout } = await promisify(execFile)(executable,
      ['fetch', url, '--quiet', '--obey-robots', '--dump', mode, '--timeout', '15'], {
        cwd: dir, windowsHide: true, timeout: 25000, maxBuffer: 2 * 1024 * 1024, killSignal: 'SIGKILL',
        env: {...env, HOME: dir, USERPROFILE: dir, TEMP: dir, TMP: dir, TMPDIR: dir},
      });
    const text = stdout.trim();
    if (text) return clipResult(security.redact(url).text + ' · ' + mode, security.redact(text).text);
  } catch {
    throw new Error('Obscura could not capture this page. Check the URL, network, site rules and installed version.');
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 2 });
  }
  throw new Error('No content found. Try another format.');
}
