import type { SyntaxNode } from '../parser.js';
import type { RawImport } from '../types.js';

/**
 * Usage sites: for every name an import binds locally, record the lines where that name is referenced
 * (outside the import statements themselves). Fills `imp.usage[importedName] = [lines]`.
 *
 * This is a name match, not scope analysis: a parameter or local variable that shadows an import is also
 * counted. `isNonRef` lets a language skip identifiers that are clearly not references (obj.attr, kwarg names).
 */
export function collectUsage(
  root: SyntaxNode,
  imports: RawImport[],
  importRanges: [number, number][],
  idTypes: string[],
  isNonRef: (id: SyntaxNode) => boolean = () => false,
): void {
  const wanted = new Map<string, { imp: RawImport; name: string }[]>();
  for (const imp of imports) {
    if (!imp.locals?.length || imp.locals.length !== imp.names.length) continue; // names[i] <-> locals[i]
    imp.names.forEach((name, i) => {
      const local = imp.locals![i];
      if (local) (wanted.get(local) ?? wanted.set(local, []).get(local)!).push({ imp, name });
    });
  }
  if (!wanted.size) return;

  const lines = new Map<string, Set<number>>();
  for (const id of root.descendantsOfType(idTypes)) {
    const text = id.text;
    if (!wanted.has(text)) continue;
    if (importRanges.some(([a, b]) => id.startIndex >= a && id.startIndex < b)) continue;
    if (isNonRef(id)) continue;
    (lines.get(text) ?? lines.set(text, new Set()).get(text)!).add(id.startPosition.row + 1);
  }
  for (const [local, targets] of wanted) {
    const ls = lines.get(local);
    if (!ls) continue;
    const sorted = [...ls].sort((a, b) => a - b).slice(0, 200);
    for (const { imp, name } of targets) (imp.usage ??= {})[name] = sorted;
  }
}

/**
 * Same-file references: where each top-level name DEFINED in this file is used in this file (a function calling another function
 * next to it). Cross-file use goes through imports; without this, "who calls X" would miss every caller in X's own file.
 * Name match, like collectUsage: `isDecl` skips the definition itself, `isNonRef` skips obj.attr and keyword-argument names.
 */
export function collectSelfRefs(
  root: SyntaxNode,
  own: Set<string>,
  importRanges: [number, number][],
  idTypes: string[],
  isNonRef: (id: SyntaxNode) => boolean,
  isDecl: (id: SyntaxNode) => boolean,
): Record<string, number[]> | undefined {
  if (!own.size) return;
  const lines = new Map<string, Set<number>>();
  for (const id of root.descendantsOfType(idTypes)) {
    const text = id.text;
    if (!own.has(text)) continue;
    if (importRanges.some(([a, b]) => id.startIndex >= a && id.startIndex < b)) continue;
    if (isNonRef(id) || isDecl(id)) continue;
    (lines.get(text) ?? lines.set(text, new Set()).get(text)!).add(id.startPosition.row + 1);
  }
  if (!lines.size) return;
  return Object.fromEntries([...lines].map(([k, v]) => [k, [...v].sort((a, b) => a - b).slice(0, 200)]));
}
