import esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'dist-electron');
fs.mkdirSync(outDir, { recursive: true });
fs.copyFileSync(path.join(root,'src/backend/site-runtime.cjs'),path.join(outDir,'site-runtime.cjs'));

const externalModules = [
  'electron',
  'ws',
  'typescript',
  '@vscode/tree-sitter-wasm',
  'ccusage',
  '@openai/codex-sdk',
  '@anthropic-ai/claude-agent-sdk',
  '@anthropic-ai/sdk',
  '@google/genai',
  'openai',
];

async function build() {
  await esbuild.build({
    entryPoints: [path.join(root, 'src/main/index.ts')],
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    outfile: path.join(outDir, 'main.cjs'),
    external: externalModules,
    sourcemap: true,
    logLevel: 'info',
  });

  await esbuild.build({
    entryPoints: [path.join(root, 'src/main/preload.ts')],
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    outfile: path.join(outDir, 'preload.cjs'),
    external: ['electron'],
    sourcemap: true,
    logLevel: 'info',
  });

  // Also compile headless server entrypoint for standalone CLI testing
  await esbuild.build({
    entryPoints: [path.join(root, 'src/backend/server.ts')],
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    outfile: path.join(outDir, 'server.cjs'),
    external: externalModules,
    sourcemap: true,
    logLevel: 'info',
  });

  // Hardened stdio MCP bridge so Codex / Claude Code can delegate to Antigravity & Claude via Helm
  await esbuild.build({
    entryPoints: [path.join(root, 'src/backend/mcp-server.ts')],
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    outfile: path.join(outDir, 'mcp-server.cjs'),
    external: externalModules,
    sourcemap: true,
    logLevel: 'info',
  });
}

build().catch((err) => {
  console.error(err);
  process.exit(1);
});
