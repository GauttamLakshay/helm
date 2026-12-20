import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function startDev() {
  // 1. Build main, preload & backend server bundles first.
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, 'scripts/build-electron.mjs')], {
      stdio: 'inherit',
      cwd: root,
    });
    child.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`build-electron failed (${code})`))
    );
  });

  // 2. Start Vite dev server explicitly on IPv4 loopback so Electron matches it.
  const server = await createServer({ configFile: path.join(root, 'vite.config.ts') });
  await server.listen();
  const address = server.httpServer?.address();
  const port = typeof address === 'object' && address ? address.port : 5173;
  const host =
    typeof address === 'object' && address && address.address && address.address !== '::' && address.address !== '::1'
      ? address.address
      : '127.0.0.1';
  const url = `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}`;

  // Wait briefly until HTTP responds before launching Electron.
  for (let i = 0; i < 20; i += 1) {
    try {
      const res = await fetch(url);
      if (res.ok) break;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  console.log(`[Helm] Renderer dev server ready at ${url}`);

  // 3. Launch Electron binary directly (avoids Windows shell=true orphan processes).
  const electronExe = require('electron');
  const electron = spawn(electronExe, ['.'], {
    stdio: 'inherit',
    cwd: root,
    env: {
      ...process.env,
      VITE_DEV_SERVER_URL: url,
    },
  });

  const cleanup = async () => {
    if (!electron.killed) electron.kill();
    await server.close();
  };

  process.on('SIGINT', async () => {
    await cleanup();
    process.exit(0);
  });
  process.on('SIGTERM', async () => {
    await cleanup();
    process.exit(0);
  });

  electron.on('close', async (code) => {
    await server.close();
    process.exit(code ?? 0);
  });
}

startDev().catch((err) => {
  console.error(err);
  process.exit(1);
});
