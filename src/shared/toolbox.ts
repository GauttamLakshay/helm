import type { IndexedSymbol } from './types';

export type UsageHost = 'codex' | 'claude';
export interface LocalUsage {
  host: UsageHost;
  days: {date: string; totalTokens: number; inputTokens: number; outputTokens: number;
    cacheReadTokens: number; cacheCreationTokens: number}[];
}

export interface LogPreview {
  text: string;
  originalEstimate: number;
  compactEstimate: number;
}

export interface CodeMap {
  files: {
    path: string;
    engine: 'Tree-sitter' | 'TypeScript' | 'Text';
    symbols: Pick<IndexedSymbol, 'name'|'kind'|'startLine'|'endLine'|'signature'>[];
  }[];
  limited: boolean;
  cached: number;
}
