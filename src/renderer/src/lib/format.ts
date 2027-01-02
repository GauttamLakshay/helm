import type { RunStatus, TaskStatus } from '@shared/types';

export function formatTokens(val: number | null | undefined): string {
  if (val === null || val === undefined) return 'Unavailable';
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(2)}M`;
  if (val >= 10_000) return `${(val / 1_000).toFixed(1)}k`;
  return val.toLocaleString();
}

export function formatUsd(val: number | null | undefined): string {
  if (val === null || val === undefined) return 'Unavailable';
  if (val === 0) return '$0.0000';
  if (val < 0.01) return `$${val.toFixed(5)}`;
  return `$${val.toFixed(4)}`;
}

export function formatTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function formatDuration(startIso: string | null, endIso: string | null): string {
  if (!startIso) return '—';
  const start = new Date(startIso).getTime();
  const end = endIso ? new Date(endIso).getTime() : Date.now();
  const ms = Math.max(0, end - start);
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export function statusColor(status: TaskStatus | RunStatus): string {
  switch (status) {
    case 'running':
      return 'var(--status-active)';
    case 'completed':
      return 'var(--status-ok)';
    case 'awaiting_approval':
    case 'paused':
      return '#e5a93c';
    case 'failed':
      return '#ef6b73';
    case 'cancelled':
      return 'var(--ink-faint)';
    case 'pending':
    case 'idle':
    default:
      return 'var(--ink-muted)';
  }
}

export function statusLabel(status: TaskStatus | RunStatus): string {
  const s = status.replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function parseDiffLines(diff: string): Array<{ kind: 'meta' | 'hunk' | 'add' | 'del' | 'ctx'; text: string }> {
  return diff.split(/\r?\n/).map((line) => {
    if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ') || line.startsWith('index ')) {
      return { kind: 'meta', text: line };
    }
    if (line.startsWith('@@')) return { kind: 'hunk', text: line };
    if (line.startsWith('+')) return { kind: 'add', text: line };
    if (line.startsWith('-')) return { kind: 'del', text: line };
    return { kind: 'ctx', text: line };
  });
}
