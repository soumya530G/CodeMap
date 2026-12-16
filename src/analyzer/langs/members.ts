import type { SyntaxNode } from '../parser.js';
import type { RawInstance, RawMember, RawTypedParam } from '../types.js';

/** Collects variable -> type declarations; a variable name declared with conflicting types is dropped (ambiguous). */
export class InstanceCollector {
  private seen = new Map<string, Set<string>>();
  add(v: string, cls: string, pkg?: string) {
    const key = `${pkg ?? ''}\u0000${cls}`;
    (this.seen.get(v) ?? this.seen.set(v, new Set()).get(v)!).add(key);
  }
  result(): RawInstance[] {
    const out: RawInstance[] = [];
    for (const [v, keys] of this.seen) {
      if (keys.size !== 1) continue; // same name, different types in one file: skip
      const [pkg, cls] = [...keys][0].split('\u0000');
      out.push({ v, cls, pkg: pkg || undefined });
    }
    return out.sort((a, b) => (a.v < b.v ? -1 : 1));
  }
}

/** `ident.member` for every ident we care about. `nodeTypes` / field names differ per language. */
export function collectMembers(
  root: SyntaxNode,
  idents: Set<string>,
  nodeType: string,
  objField: string,
  memberField: string,
  objType = 'identifier',
): RawMember[] {
  if (!idents.size) return [];
  const out: RawMember[] = [];
  for (const n of root.descendantsOfType(nodeType)) {
    const obj = n.childForFieldName(objField);
    if (obj?.type !== objType || !idents.has(obj.text)) continue;
    const m = n.childForFieldName(memberField);
    if (m) out.push({ ident: obj.text, member: m.text, line: n.startPosition.row + 1 });
  }
  return out;
}

/** The lines of the function a parameter belongs to (the nearest enclosing node of one of `fnTypes`), for `RawTypedParam`. */
export function typedParam(p: SyntaxNode, v: string, cls: string, fnTypes: string[]): RawTypedParam | undefined {
  let n: SyntaxNode | null = p.parent;
  while (n && !fnTypes.includes(n.type)) n = n.parent;
  return n ? { v, cls, from: n.startPosition.row + 1, to: n.endPosition.row + 1 } : undefined;
}
