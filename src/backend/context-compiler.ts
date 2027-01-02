import { hasGrammar, parseSymbols } from './syntax';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  CollaborationMode,
  CompiledContextPacket,
  ContextSlice,
  IndexedSymbol,
  MemoryEntry,
  WorkspaceFileInfo,
} from '../shared/types';
import { estimateTokens } from './efficiency';
import { SecurityGuard } from './security';

export interface SymbolCacheStore {
  getIndexedSymbols(filePath: string, fileHash: string): IndexedSymbol[] | null;
  saveIndexedSymbols(filePath: string, fileHash: string, symbols: IndexedSymbol[]): void;
  deleteIndexedSymbols(filePath: string): void;
  saveContextPacket?(packet: CompiledContextPacket): void;
}

interface ModeBudget {
  maxSlices: number;
  maxContextTokens: number;
  maxMemory: number;
  includeDependencySignatures: boolean;
}

const MODE_BUDGETS: Record<Exclude<CollaborationMode, 'auto'>, ModeBudget> = {
  solo_smart: { maxSlices: 5, maxContextTokens: 4500, maxMemory: 4, includeDependencySignatures: true },
  economy: { maxSlices: 4, maxContextTokens: 3200, maxMemory: 3, includeDependencySignatures: true },
  balanced: { maxSlices: 8, maxContextTokens: 7500, maxMemory: 6, includeDependencySignatures: true },
  expert_review: { maxSlices: 9, maxContextTokens: 9000, maxMemory: 6, includeDependencySignatures: true },
  maximum_quality: { maxSlices: 14, maxContextTokens: 15000, maxMemory: 10, includeDependencySignatures: true },
};

export const CODE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.go', '.rs']);

type TsModule = typeof import('typescript');
let cachedTs: TsModule | null | undefined;

function loadTypeScript(): TsModule | null {
  if (cachedTs !== undefined) return cachedTs;
  try {
    // Loaded dynamically so Electron bundles stay small while still getting real AST parsing when available.
    cachedTs = require('typescript') as TsModule;
  } catch {
    cachedTs = null;
  }
  return cachedTs;
}

function sha16(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16);
}

/**
 * AST-aware Context Compiler (Helm 2.0 core USP).
 * Builds the smallest sufficient context packet using real TypeScript AST symbol extraction
 * (plus bundled Tree-sitter grammars for Python/Go/Rust and a lexical fallback), content-hash invalidation,
 * duplicate chunk elimination, and dependency signature inclusion.
 */
export class ContextCompiler {
  private readonly memCache = new Map<string, { hash: string; symbols: IndexedSymbol[] }>();

  constructor(
    private readonly security: SecurityGuard,
    private readonly store?: SymbolCacheStore
  ) {}

  indexFile(workspacePath: string, relPath: string, fileHash: string): {
    symbols: IndexedSymbol[];
    cacheHit: boolean;
    invalidated: boolean;
    astUsed: boolean;
  } {
    const ext = path.extname(relPath).toLowerCase();
    if (!CODE_EXTENSIONS.has(ext) || this.security.isSensitivePath(relPath)) {
      return { symbols: [], cacheHit: false, invalidated: false, astUsed: false };
    }

    // Version the cache so a lexical result never masks a newly available grammar.
    const grammar = hasGrammar(ext);
    const isJS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'].includes(ext);
    const engine = grammar ? 'tree-v1' : isJS && loadTypeScript() ? 'ts' : 'text';
    const cacheHash = engine + ':' + fileHash;
    const mem = this.memCache.get(relPath);
    if (mem && mem.hash === cacheHash) {
      return { symbols: mem.symbols, cacheHit: true, invalidated: false, astUsed: engine !== 'text' };
    }
    const invalidated = Boolean(mem && mem.hash !== cacheHash);

    if (this.store) {
      const persisted = this.store.getIndexedSymbols(relPath, cacheHash);
      if (persisted) {
        this.memCache.set(relPath, { hash: cacheHash, symbols: persisted });
        return { symbols: persisted, cacheHit: true, invalidated, astUsed: engine !== 'text' };
      }
    }

    let content = '';
    try {
      const full = this.security.resolveWithinWorkspace(workspacePath, relPath);
      content = fs.readFileSync(full, 'utf8');
    } catch {
      return { symbols: [], cacheHit: false, invalidated, astUsed: false };
    }

    let symbols: IndexedSymbol[] = [];
    let astUsed = false;
    const parsed = grammar ? parseSymbols(ext, relPath, fileHash, content) : null;
    if (parsed) {
      symbols = parsed;
      astUsed = true;
    } else if (isJS) {
      const ts = loadTypeScript();
      if (ts) {
        symbols = extractTypeScriptAstSymbols(ts, relPath, fileHash, content);
        astUsed = true;
      } else {
        symbols = extractGenericLexicalSymbols(relPath, fileHash, content);
      }
    } else if (ext === '.py') {
      symbols = extractPythonSymbols(relPath, fileHash, content);
    } else {
      symbols = extractGenericLexicalSymbols(relPath, fileHash, content);
    }

    if (invalidated && this.store) this.store.deleteIndexedSymbols(relPath);
    this.memCache.set(relPath, { hash: cacheHash, symbols });
    this.store?.saveIndexedSymbols(relPath, cacheHash, symbols);

    return { symbols, cacheHit: false, invalidated, astUsed };
  }

  compile(params: {
    workspacePath: string;
    objective: string;
    files: WorkspaceFileInfo[];
    targetPaths?: string[];
    diffText?: string;
    memory?: MemoryEntry[];
    mode: CollaborationMode;
    excludeHashes?: Set<string>;
  }): CompiledContextPacket {
    const resolvedMode = params.mode === 'auto' ? 'balanced' : params.mode;
    const budget = MODE_BUDGETS[resolvedMode];
    const safeFiles = params.files.filter((f) => !f.sensitive);
    const rawFullRepoTokensEst = safeFiles.reduce((sum, f) => sum + Math.ceil(f.sizeBytes / 3.8), 0);

    const keywords = tokenize(params.objective);
    const explicitSet = new Set((params.targetPaths ?? []).map((p) => p.replace(/\\/g, '/').toLowerCase()));

    let indexCacheHits = 0;
    let invalidatedFiles = 0;
    let astPowered = false;
    const allSymbols: IndexedSymbol[] = [];
    const symbolsByFile = new Map<string, IndexedSymbol[]>();

    for (const f of safeFiles.slice(0, 120)) {
      const indexed = this.indexFile(params.workspacePath, f.path, f.hash);
      if (indexed.cacheHit) indexCacheHits += 1;
      if (indexed.invalidated) invalidatedFiles += 1;
      if (indexed.astUsed) astPowered = true;
      if (indexed.symbols.length > 0) {
        allSymbols.push(...indexed.symbols);
        symbolsByFile.set(f.path, indexed.symbols);
      }
    }

    const seenHashes = new Set<string>(params.excludeHashes ?? []);
    const slices: ContextSlice[] = [];
    let dedupedSlices = 0;
    let usedTokens = 0;

    const pushSlice = (slice: ContextSlice): boolean => {
      if (seenHashes.has(slice.hash)) {
        dedupedSlices += 1;
        return false;
      }
      if (slices.length >= budget.maxSlices) return false;
      if (usedTokens + slice.tokenEst > budget.maxContextTokens && slices.length > 0) return false;
      seenHashes.add(slice.hash);
      slices.push(slice);
      usedTokens += slice.tokenEst;
      return true;
    };

    // 1. Incremental git diff always comes first (highest signal per token!).
    if (params.diffText && params.diffText.trim()) {
      const redactedDiff = this.security.redact(params.diffText).text;
      const clipped = redactedDiff.length > 9000 ? redactedDiff.slice(0, 9000) + '\n... [diff truncated]' : redactedDiff;
      pushSlice({
        path: 'git:diff',
        kind: 'diff',
        hash: sha16(clipped),
        tokenEst: estimateTokens(clipped),
        content: clipped,
      });
    }

    // 2. Rank AST symbols against objective + explicit target files.
    const scoredSymbols = allSymbols
      .map((sym) => {
        let score = 0;
        const lowerPath = sym.filePath.toLowerCase();
        const lowerName = sym.name.toLowerCase();
        if (explicitSet.has(lowerPath)) score += 60;
        for (const kw of keywords) {
          if (lowerName === kw) score += 40;
          else if (lowerName.includes(kw)) score += 22;
          if (lowerPath.includes(kw)) score += 14;
          if (sym.signature.toLowerCase().includes(kw)) score += 6;
        }
        if (score > 0 && sym.exported) score += 3;
        return { sym, score };
      })
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score || a.sym.tokenEst - b.sym.tokenEst);

    const includedFiles = new Set<string>();
    const depCandidates = new Set<string>();

    // 3. Emit exact function/class bodies for top matching symbols.
    for (const { sym } of scoredSymbols.slice(0, budget.maxSlices)) {
      const body = this.readLineRangeSafe(params.workspacePath, sym.filePath, sym.startLine, sym.endLine, 120);
      if (!body) continue;
      const ok = pushSlice({
        path: sym.filePath,
        symbol: sym.name,
        startLine: sym.startLine,
        endLine: sym.endLine,
        kind: 'symbol_body',
        hash: sha16(`${sym.filePath}:${sym.name}:${body}`),
        tokenEst: estimateTokens(body),
        content: body,
      });
      if (ok) {
        includedFiles.add(sym.filePath);
        for (const imp of sym.imports) depCandidates.add(resolveRelativeImport(sym.filePath, imp));
      }
    }

    // 4. Add ONLY exported signatures of direct dependencies (not full file bodies!).
    if (budget.includeDependencySignatures && depCandidates.size > 0) {
      for (const depBase of depCandidates) {
        if (slices.length >= budget.maxSlices) break;
        const matchFile = safeFiles.find((f) =>
          f.path === depBase ||
          f.path === `${depBase}.ts` ||
          f.path === `${depBase}.tsx` ||
          f.path === `${depBase}.js` ||
          f.path === `${depBase}/index.ts`
        );
        if (!matchFile || includedFiles.has(matchFile.path)) continue;
        const syms = (symbolsByFile.get(matchFile.path) ?? []).filter((s) => s.exported).slice(0, 12);
        if (syms.length === 0) continue;
        const sigBlock = syms.map((s) => `L${s.startLine}: ${s.signature}`).join('\n');
        pushSlice({
          path: matchFile.path,
          kind: 'symbol_signature',
          hash: sha16(`sig:${matchFile.path}:${sigBlock}`),
          tokenEst: estimateTokens(sigBlock),
          content: sigBlock,
        });
      }
    }

    // 5. Fallback for non-code/config matches or cold queries with zero symbol hits.
    if (slices.length === 0) {
      const rankedFiles = [...safeFiles]
        .map((f) => {
          const lp = f.path.toLowerCase();
          let score = explicitSet.has(lp) ? 80 : 0;
          for (const kw of keywords) if (lp.includes(kw)) score += 15;
          if (/readme\.md|package\.json|tsconfig\.json/i.test(lp)) score += 5;
          return { f, score };
        })
        .sort((a, b) => b.score - a.score || a.f.sizeBytes - b.f.sizeBytes)
        .slice(0, Math.min(3, budget.maxSlices));

      for (const { f } of rankedFiles) {
        const excerpt = this.readLineRangeSafe(params.workspacePath, f.path, 1, 90, 90);
        if (!excerpt) continue;
        pushSlice({
          path: f.path,
          startLine: 1,
          endLine: Math.min(90, excerpt.split(/\r?\n/).length),
          kind: 'file_excerpt',
          hash: sha16(`${f.path}:${excerpt}`),
          tokenEst: estimateTokens(excerpt),
          content: excerpt,
        });
      }
    }

    // 6. Select compact relevant memory entries.
    const memoryIds: string[] = [];
    if (params.memory && params.memory.length > 0) {
      const rankedMem = [...params.memory]
        .sort((a, b) => {
          if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
          return overlap(keywords, `${a.title} ${a.content}`) - overlap(keywords, `${b.title} ${b.content}`) > 0 ? -1 : 1;
        })
        .slice(0, budget.maxMemory);
      for (const m of rankedMem) {
        const clean = this.security.redact(`${m.title}: ${m.content}`).text;
        const ok = pushSlice({
          path: `memory:${m.id}`,
          kind: 'memory',
          hash: sha16(clean),
          tokenEst: estimateTokens(clean),
          content: clean,
        });
        if (ok) memoryIds.push(m.id);
      }
    }

    const packet: CompiledContextPacket = {
      id: `ctx_${crypto.randomBytes(5).toString('hex')}`,
      objective: params.objective,
      mode: params.mode,
      slices,
      memoryIds,
      compiledTokensEst: usedTokens,
      rawFullRepoTokensEst,
      dedupedSlices,
      indexCacheHits,
      invalidatedFiles,
      astPowered,
      createdAt: new Date().toISOString(),
    };
    this.store?.saveContextPacket?.(packet);
    return packet;
  }

  /**
   * Progressive retrieval: fetches additional specific symbols/files requested by an agent
   * without resending chunks already inside the previous packet.
   */
  expandContext(
    workspacePath: string,
    previousPacket: CompiledContextPacket,
    files: WorkspaceFileInfo[],
    requestedTargets: string[]
  ): CompiledContextPacket {
    const excludeHashes = new Set(previousPacket.slices.map((s) => s.hash));
    return this.compile({
      workspacePath,
      objective: requestedTargets.join(' '),
      files,
      targetPaths: requestedTargets,
      mode: previousPacket.mode,
      excludeHashes,
    });
  }

  formatPacketForPrompt(packet: CompiledContextPacket): string {
    if (packet.slices.length === 0) return '(No matching context slices)';
    return packet.slices
      .map((s) => {
        const label = s.symbol
          ? `${s.path}::${s.symbol} (L${s.startLine}-${s.endLine})`
          : s.startLine
            ? `${s.path} (L${s.startLine}-${s.endLine})`
            : s.path;
        return this.security.wrapUntrustedBlock(`${s.kind}:${label}`, s.content);
      })
      .join('\n\n');
  }

  private readLineRangeSafe(
    workspacePath: string,
    relPath: string,
    startLine: number,
    endLine: number,
    maxLines: number
  ): string | null {
    if (this.security.isSensitivePath(relPath)) return null;
    try {
      const full = this.security.resolveWithinWorkspace(workspacePath, relPath);
      const raw = fs.readFileSync(full, 'utf8');
      const lines = raw.split(/\r?\n/);
      const from = Math.max(0, startLine - 1);
      const to = Math.min(lines.length, Math.min(endLine, from + maxLines));
      const slice = lines.slice(from, to).join('\n');
      return this.security.redact(slice).text;
    } catch {
      return null;
    }
  }
}

function extractTypeScriptAstSymbols(
  ts: TsModule,
  filePath: string,
  fileHash: string,
  content: string
): IndexedSymbol[] {
  const kind = filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : filePath.endsWith('.jsx') ? ts.ScriptKind.JSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true, kind);
  const imports: string[] = [];
  const symbols: IndexedSymbol[] = [];

  const getLine = (pos: number) => sf.getLineAndCharacterOfPosition(pos).line + 1;
  const isExported = (node: import('typescript').Node) =>
    ts.canHaveModifiers(node) &&
    Boolean(ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));

  const addSym = (
    name: string,
    symKind: IndexedSymbol['kind'],
    node: import('typescript').Node,
    sigText: string,
    exported: boolean
  ) => {
    const startLine = getLine(node.getStart(sf));
    const endLine = getLine(node.getEnd());
    const bodyText = content.slice(node.getStart(sf), node.getEnd());
    symbols.push({
      id: `${filePath}:${name}:${startLine}`,
      filePath,
      fileHash,
      name,
      kind: symKind,
      signature: sigText.replace(/\s+/g, ' ').trim().slice(0, 180),
      startLine,
      endLine,
      exported,
      imports: [...imports],
      tokenEst: estimateTokens(bodyText),
    });
  };

  for (const stmt of sf.statements) {
    if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
      if (stmt.moduleSpecifier.text.startsWith('.')) {
        imports.push(stmt.moduleSpecifier.text);
      }
    }
  }

  for (const stmt of sf.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name) {
      const header = stmt.getText(sf).split('{')[0] ?? stmt.name.text;
      addSym(stmt.name.text, 'function', stmt, header, isExported(stmt));
    } else if (ts.isClassDeclaration(stmt) && stmt.name) {
      addSym(stmt.name.text, 'class', stmt, `class ${stmt.name.text}`, isExported(stmt));
      for (const m of stmt.members) {
        if (ts.isMethodDeclaration(m) && m.name) {
          const header = m.getText(sf).split('{')[0] ?? m.name.getText(sf);
          addSym(`${stmt.name.text}.${m.name.getText(sf)}`, 'method', m, header, isExported(stmt));
        }
      }
    } else if (ts.isInterfaceDeclaration(stmt)) {
      addSym(stmt.name.text, 'interface', stmt, `interface ${stmt.name.text}`, isExported(stmt));
    } else if (ts.isTypeAliasDeclaration(stmt)) {
      addSym(stmt.name.text, 'type', stmt, stmt.getText(sf).slice(0, 140), isExported(stmt));
    } else if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.initializer && (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer))) {
          const header = decl.getText(sf).split('=>')[0] ?? decl.name.text;
          addSym(decl.name.text, 'const', stmt, header, isExported(stmt));
        }
      }
    }
  }

  return symbols;
}

function extractPythonSymbols(filePath: string, fileHash: string, content: string): IndexedSymbol[] {
  const lines = content.split(/\r?\n/);
  const imports: string[] = [];
  const symbols: IndexedSymbol[] = [];
  for (const line of lines) {
    const m = line.match(/^(?:from\s+(\S+)\s+import|import\s+(\S+))/);
    if (m) imports.push(m[1] || m[2]);
  }
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(/^(async\s+)?(def|class)\s+([A-Za-z_][A-Za-z0-9_]*)\s*(\([^)]*\))?/);
    if (!match) continue;
    const isClass = match[2] === 'class';
    let end = i + 1;
    while (end < lines.length && (lines[end].trim() === '' || /^\s+/.test(lines[end]))) end++;
    const body = lines.slice(i, end).join('\n');
    symbols.push({
      id: `${filePath}:${match[3]}:${i + 1}`,
      filePath,
      fileHash,
      name: match[3],
      kind: isClass ? 'class' : 'function',
      signature: lines[i].trim().slice(0, 180),
      startLine: i + 1,
      endLine: Math.max(i + 1, end),
      exported: !match[3].startsWith('_'),
      imports: [...imports],
      tokenEst: estimateTokens(body),
    });
  }
  return symbols;
}

function extractGenericLexicalSymbols(filePath: string, fileHash: string, content: string): IndexedSymbol[] {
  const lines = content.split(/\r?\n/);
  const symbols: IndexedSymbol[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const m = line.match(/^\s*(export\s+)?(?:async\s+)?(?:function|class|interface|type|fn|func)\s+([A-Za-z_][A-Za-z0-9_]*)/);
    if (!m) continue;
    const end = Math.min(lines.length, i + 45);
    const body = lines.slice(i, end).join('\n');
    symbols.push({
      id: `${filePath}:${m[2]}:${i + 1}`,
      filePath,
      fileHash,
      name: m[2],
      kind: 'function',
      signature: line.trim().slice(0, 180),
      startLine: i + 1,
      endLine: end,
      exported: Boolean(m[1]),
      imports: [],
      tokenEst: estimateTokens(body),
    });
  }
  return symbols;
}

function resolveRelativeImport(fromPath: string, spec: string): string {
  const dir = path.posix.dirname(fromPath.replace(/\\/g, '/'));
  return path.posix.normalize(path.posix.join(dir, spec)).replace(/\.(js|mjs|cjs|ts|tsx)$/, '');
}

function tokenize(input: string): string[] {
  return Array.from(
    new Set(
      input
        .toLowerCase()
        .split(/[^a-z0-9_.-]+/)
        .filter((w) => w.length >= 3 && !['the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'code', 'file'].includes(w))
    )
  ).slice(0, 24);
}

function overlap(keywords: string[], text: string): number {
  const lower = text.toLowerCase();
  return keywords.reduce((sum, kw) => sum + (lower.includes(kw) ? 1 : 0), 0);
}
