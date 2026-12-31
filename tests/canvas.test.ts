import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SecurityGuard } from '../src/backend/security';
import { capturePage, publicPage } from '../src/backend/obscura';
import { canvasBoard, clipResult, sourceText, type CanvasCard } from '../src/shared/canvas';

const note: CanvasCard = {
  id: crypto.randomUUID(), kind:'note', title:'Brief', input:'A'.repeat(3500),
  x:0, y:0, source:null, result:null, target:null, format:'text',
};

describe('Project canvas', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('limits linked excerpts independently of local results and rejects malformed boards', () => {
    expect(sourceText(note)).toHaveLength(2400);
    const result = clipResult('test', 'B'.repeat(40000));
    expect(result.clipped).toBe(true);
    expect(result.text).toHaveLength(32000);
    expect(sourceText({...note, kind:'web',result})).toEqual('B'.repeat(2400));
    expect(sourceText({...note, kind:'agent'})).toBe('');
    const board = {x:0,y:0,zoom:1,cards:[note]};
    expect(canvasBoard.parse(board)).toEqual(board);
    expect(() => canvasBoard.parse({...board, cards:[note,note]})).toThrow();
    expect(() => canvasBoard.parse({...board, zoom:0})).toThrow();
  });

  it('blocks local, private and credentialed page URLs before launching a process', async () => {
    for (const url of ['file:///private.txt','javascript:alert(1)','https://user:pass@example.org',
      'http://127.1','http://0x7f000001','http://localhost','http://10.1.2.3','http://[::ffff:127.0.0.1]',
      'http://[::1]','http://169.254.169.254','http://192.168.0.1','http://172.23.1.1','http://example.org:4000']) {
      await expect(publicPage(url)).rejects.toThrow();
    }
    expect(await publicPage('https://1.1.1.1')).toBe('https://1.1.1.1/');
  });

  it.runIf(process.platform !== 'win32')('uses fixed CLI arguments, strips inherited flags, and redacts capture text', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'helm-obscura-'));
    try {
      const url = 'https://1.1.1.1/?a=b&other=1';
      vi.stubEnv('PATH', dir + path.delimiter + process.env.PATH);
      vi.stubEnv('OBSCURA_ALLOW_PRIVATE_NETWORK','1');
      fs.writeFileSync(path.join(dir, 'obscura'), `#!/usr/bin/env node
const args = process.argv.slice(2);
if (process.env.OBSCURA_ALLOW_PRIVATE_NETWORK || process.cwd() !== process.env.HOME) process.exit(2);
console.log(JSON.stringify(args));
console.log('sk-12345678901234567890');
`, {mode:0o700});
      const security = new SecurityGuard();
      const result = await capturePage(url,'markdown',security);
      expect(JSON.parse(result.text.split('\n')[0])).toEqual(['fetch',url,'--quiet','--obey-robots','--dump','markdown','--timeout','15']);
      expect(result.text).not.toContain('sk-123');
      await expect(capturePage(url,'html',security)).rejects.toThrow();
      await expect(capturePage(url,'--eval',security)).rejects.toThrow();
      vi.stubEnv('PATH', '');
      await expect(capturePage(url,'text',security)).rejects.toThrow('Install Obscura');
    } finally {fs.rmSync(dir,{recursive:true,force:true});}
  });
});
