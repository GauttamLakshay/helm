import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ArtifactKeyframe, ArtifactRecord, ArtifactScanResult } from '../shared/types';
import { HelmDB } from './db';
import { SecurityGuard } from './security';

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'dist-electron',
  'release',
  'build',
  '.next',
  '.venv',
  '__pycache__',
  '.helm',
  'coverage',
]);

const SCREENSHOT_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const VIDEO_EXTS = new Set(['.mp4', '.mkv', '.webm', '.mov']);
const ASSET_EXTS = new Set(['.glb', '.gltf', '.obj', '.svg']);

function detectFfmpeg(): boolean {
  try {
    execFileSync(process.platform === 'win32' ? 'where.exe' : 'which', ['ffmpeg'], {
      stdio: 'ignore',
      timeout: 3000,
      windowsHide: true,
    });
    return true;
  } catch {
    return false;
  }
}

function readPngDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 24) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  return null;
}

function sha256Short(filePath: string): string {
  const hash = crypto.createHash('sha256');
  const buf = fs.readFileSync(filePath);
  hash.update(buf);
  return hash.digest('hex').slice(0, 16);
}

/**
 * Lightweight local multimodal artifact discovery & preprocessing.
 * - Discovers screenshots, walkthrough videos, and generated assets safely inside workspace.
 * - Eliminates duplicate images via SHA-256 content hashes.
 * - Extracts scene-change keyframes + timestamps via `ffmpeg` when installed.
 * - Explicitly notes that text-only cloud models cannot inspect local media bytes
 *   unless the provider adapter supports image/video attachment transfer.
 */
export class ArtifactScanner {
  private ffmpegChecked: boolean | null = null;

  constructor(
    private readonly db: HelmDB,
    private readonly security: SecurityGuard
  ) {}

  isFfmpegAvailable(): boolean {
    if (this.ffmpegChecked === null) {
      this.ffmpegChecked = detectFfmpeg();
    }
    return this.ffmpegChecked;
  }

  scan(projectId: string, workspacePath: string, extractVideoKeyframes = true): ArtifactScanResult {
    const ffmpegAvailable = this.isFfmpegAvailable();
    const limitations: string[] = [
      'Cloud text-only model adapters cannot inspect local screenshots or video frames unless the adapter supports explicit media transfer.',
    ];
    if (!ffmpegAvailable) {
      limitations.push('ffmpeg not detected on PATH — video keyframe & scene-change extraction is unavailable.');
    }

    const foundPaths: Array<{ abs: string; rel: string; kind: ArtifactRecord['kind'] }> = [];
    const walk = (dir: string) => {
      if (foundPaths.length >= 150) return;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (foundPaths.length >= 150) break;
        if (SKIP_DIRS.has(entry.name)) continue;
        if (entry.isSymbolicLink()) continue;
        const abs = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(abs);
          continue;
        }
        if (!entry.isFile()) continue;
        const rel = path.relative(workspacePath, abs).replace(/\\/g, '/');
        if (this.security.isSensitivePath(rel)) continue;
        const ext = path.extname(entry.name).toLowerCase();
        if (SCREENSHOT_EXTS.has(ext)) foundPaths.push({ abs, rel, kind: 'screenshot' });
        else if (VIDEO_EXTS.has(ext)) foundPaths.push({ abs, rel, kind: 'video' });
        else if (ASSET_EXTS.has(ext)) foundPaths.push({ abs, rel, kind: 'generated_asset' });
      }
    };
    if (fs.existsSync(workspacePath)) walk(workspacePath);

    const seenHashes = new Map<string, string>();
    const livePaths = new Set<string>();
    const artifacts: ArtifactRecord[] = [];
    let duplicatesEliminated = 0;
    let keyframesExtracted = 0;

    for (const item of foundPaths.sort((a, b) => a.rel.localeCompare(b.rel))) {
      try {
        const stat = fs.statSync(item.abs);
        if (stat.size > 150 * 1024 * 1024) continue;
        const hash = sha256Short(item.abs);
        livePaths.add(item.rel);

        let width: number | null = null;
        let height: number | null = null;
        if (item.kind === 'screenshot' && item.rel.toLowerCase().endsWith('.png')) {
          const fd = fs.openSync(item.abs, 'r');
          const hdr = Buffer.alloc(24);
          fs.readSync(fd, hdr, 0, 24, 0);
          fs.closeSync(fd);
          const dims = readPngDimensions(hdr);
          if (dims) {
            width = dims.width;
            height = dims.height;
          }
        }

        let duplicateOf: string | null = null;
        if (item.kind === 'screenshot') {
          const first = seenHashes.get(hash);
          if (first) {
            duplicateOf = first;
            duplicatesEliminated += 1;
          } else {
            seenHashes.set(hash, item.rel);
          }
        }

        let keyframes: ArtifactKeyframe[] = [];
        let mediaWarning: string | null =
          'Local artifact only — requires media-capable transfer to inspect visually in cloud models.';

        if (item.kind === 'video') {
          if (ffmpegAvailable && extractVideoKeyframes) {
            keyframes = this.extractKeyframes(workspacePath, item.abs, hash);
            keyframesExtracted += keyframes.length;
            mediaWarning =
              keyframes.length > 0
                ? `Extracted ${keyframes.length} scene-change keyframe(s) locally. Preserve source video when motion cannot be verified from static frames.`
                : 'No keyframes extracted (video may be corrupt or unreadable by ffmpeg).';
          } else if (!ffmpegAvailable) {
            mediaWarning = 'ffmpeg unavailable — keyframe extraction skipped.';
          }
        }

        const saved = this.db.upsertArtifact({
          projectId,
          relativePath: item.rel,
          kind: item.kind,
          sha256: hash,
          sizeBytes: stat.size,
          width,
          height,
          duplicateOf,
          keyframes,
          mediaWarning,
        });
        artifacts.push(saved);
      } catch {
        // Skip unreadable media file.
      }
    }

    this.db.pruneMissingArtifacts(projectId, livePaths);
    return {
      projectId,
      ffmpegAvailable,
      artifacts,
      duplicatesEliminated,
      keyframesExtracted,
      limitations,
    };
  }

  private extractKeyframes(workspacePath: string, absVideoPath: string, videoHash: string): ArtifactKeyframe[] {
    const outDir = path.join(workspacePath, '.helm', 'keyframes', videoHash.slice(0, 8));
    fs.mkdirSync(outDir, { recursive: true });
    const existing = fs.readdirSync(outDir).filter((f) => f.endsWith('.jpg'));
    const metaPath = path.join(outDir, 'meta.json');
    if (existing.length > 0 && fs.existsSync(metaPath)) {
      try {
        return JSON.parse(fs.readFileSync(metaPath, 'utf8')) as ArtifactKeyframe[];
      } catch {
        // Re-extract cleanly.
      }
    }

    const pattern = path.join(outDir, 'kf_%02d.jpg');
    const timestamps: Array<{ t: number; score: number | null }> = [];
    try {
      const res = execFileSync(
        'ffmpeg',
        [
          '-y',
          '-i',
          absVideoPath,
          '-vf',
          "select='eq(n\\,0)+gt(scene\\,0.3)',showinfo",
          '-vsync',
          'vfr',
          '-frames:v',
          '4',
          '-q:v',
          '5',
          pattern,
        ],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 25_000, windowsHide: true }
      );
      void res;
    } catch (err) {
      const stderr = String((err as { stderr?: unknown }).stderr ?? '');
      for (const m of stderr.matchAll(/pts_time:([0-9.]+)/g)) {
        timestamps.push({ t: Number(Number(m[1]).toFixed(2)), score: null });
      }
    }

    const files = fs
      .readdirSync(outDir)
      .filter((f) => f.startsWith('kf_') && f.endsWith('.jpg'))
      .sort();

    if (files.length === 0) {
      // Fallback: grab frame at t=0s cleanly.
      try {
        execFileSync(
          'ffmpeg',
          ['-y', '-ss', '0', '-i', absVideoPath, '-frames:v', '1', '-q:v', '5', path.join(outDir, 'kf_01.jpg')],
          { stdio: 'ignore', timeout: 15_000, windowsHide: true }
        );
      } catch {
        return [];
      }
    }

    const finalFiles = fs
      .readdirSync(outDir)
      .filter((f) => f.startsWith('kf_') && f.endsWith('.jpg'))
      .sort();
    const keyframes: ArtifactKeyframe[] = finalFiles.map((f, idx) => {
      const full = path.join(outDir, f);
      return {
        path: path.relative(workspacePath, full).replace(/\\/g, '/'),
        timestampSec: timestamps[idx]?.t ?? 0,
        sceneScore: timestamps[idx]?.score ?? null,
        sha256: sha256Short(full),
      };
    });
    fs.writeFileSync(metaPath, JSON.stringify(keyframes, null, 2), 'utf8');
    return keyframes;
  }

  compareArtifacts(before: ArtifactRecord, after: ArtifactRecord): {
    identical: boolean;
    sizeDeltaBytes: number;
    dimensionsChanged: boolean;
    summary: string;
  } {
    const identical = before.sha256 === after.sha256;
    const sizeDeltaBytes = after.sizeBytes - before.sizeBytes;
    const dimensionsChanged =
      before.width !== after.width || before.height !== after.height;
    return {
      identical,
      sizeDeltaBytes,
      dimensionsChanged,
      summary: identical
        ? `Identical bytes (SHA-256 ${before.sha256}).`
        : `Changed: ${before.relativePath} (${before.sha256}) → ${after.relativePath} (${after.sha256}), size Δ ${sizeDeltaBytes >= 0 ? '+' : ''}${sizeDeltaBytes}B${dimensionsChanged ? `, dimensions ${before.width}x${before.height} → ${after.width}x${after.height}` : ''}. Visual semantic diff requires a vision-capable model with media transfer.`,
    };
  }
}
