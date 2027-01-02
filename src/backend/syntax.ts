import type { Node, Parser } from '@vscode/tree-sitter-wasm';
import type { IndexedSymbol } from '../shared/types';
import { estimateTokens } from './efficiency';

const languages = { '.py': 'python', '.go': 'go', '.rs': 'rust' };
const parsers = new Map<string, Parser>();
let ready: Promise<void> | undefined;

// Load the bundled grammars once, before accepting synchronous compiler requests.
// A missing WASM resource must not prevent the desktop or stdio server starting.
export function initSyntax() {
  return ready ??= (async () => {
    const ts = require('@vscode/tree-sitter-wasm') as typeof import('@vscode/tree-sitter-wasm');
    await ts.Parser.init();
    for (const [ext, language] of Object.entries(languages)) {
      try {
        const grammar = await ts.Language.load(require.resolve('@vscode/tree-sitter-wasm/wasm/tree-sitter-' + language + '.wasm'));
        const parser = new ts.Parser();
        parser.setLanguage(grammar);
        parsers.set(ext, parser);
      } catch { console.warn('Tree-sitter unavailable for ' + language); }
    }
  })().catch(() => { console.warn('Tree-sitter unavailable. Using text matching.'); });
}

export function hasGrammar(ext: string) { return parsers.has(ext); }

const declarations: Record<string, IndexedSymbol['kind']> = {
  function_definition: 'function', class_definition: 'class',
  function_declaration: 'function', method_declaration: 'method', type_spec: 'type',
  function_item: 'function', struct_item: 'type', enum_item: 'type',
  trait_item: 'interface', type_item: 'type', mod_item: 'module',
};

function signature(node: Node, body: Node | null, source: string) {
  const end = Math.min(body?.startIndex ?? node.endIndex, node.startIndex + 360);
  return source.slice(node.startIndex, end).replace(/\s+/g, ' ').trim().slice(0, 180);
}

export function parseSymbols(ext: string, filePath: string, fileHash: string, source: string): IndexedSymbol[] | null {
  const parser = parsers.get(ext);
  if (!parser) return null;
  const tree = parser.parse(source);
  if (!tree) return null;
  try {
    const root = tree.rootNode;
    const imports = root.namedChildren.flatMap(n => {
      if (!n) return [];
      if (n.type === 'import_from_statement') return [n.childForFieldName('module_name')?.text ?? ''];
      if (n.type === 'import_statement') return n.namedChildren.map(i => i?.childForFieldName('name')?.text ?? i?.text ?? '');
      if (n.type === 'import_declaration') return n.descendantsOfType('import_spec').map(i => i?.childForFieldName('path')?.text.slice(1,-1) ?? '');
      if (n.type === 'use_declaration') return [n.childForFieldName('argument')?.text ?? ''];
      return [];
    }).filter(s => s && s.length < 180).slice(0, 48);
    const symbols: IndexedSymbol[] = [];
    for (const node of root.descendantsOfType(Object.keys(declarations))) {
      const name = node?.childForFieldName('name')?.text;
      if (!node || !name || node.hasError) continue;
      const parent = node.parent?.type === 'decorated_definition' ? node.parent : node;
      const owner = parent.parent?.parent?.type;
      let kind = declarations[node.type];
      if (kind === 'function' && (owner === 'class_definition' || owner === 'impl_item' || owner === 'trait_item')) kind = 'method';
      const startLine = parent.startPosition.row + 1;
      const exported = ext === '.go' ? /^[A-Z]/.test(name) : ext === '.rs'
        ? node.firstNamedChild?.type === 'visibility_modifier' : !name.startsWith('_');
      symbols.push({
        id: filePath + ':' + name + ':' + startLine, filePath, fileHash, name, kind, exported, imports,
        startLine, endLine: node.endPosition.row + 1,
        signature: signature(node, node.childForFieldName('body') ?? node.childForFieldName('type'), source),
        tokenEst: estimateTokens(parent.text),
      });
      if (symbols.length >= 500) break;
    }
    return symbols;
  } finally { tree.delete(); }
}
