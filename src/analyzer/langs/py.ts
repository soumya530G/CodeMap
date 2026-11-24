import type { SyntaxNode } from '../parser.js';
import type { FileFacts } from '../types.js';
import { collectSelfRefs, collectUsage } from './usage.js';
import { InstanceCollector, collectMembers } from './members.js';

/** Python: import / from-import (incl. relative), top-level defs. */
export function extractPy(root: SyntaxNode, withMembers = true): FileFacts {
  const f: FileFacts = { imports: [], defs: [], uses: [] };
  const importRanges: [number, number][] = [];

  const visitImports = (n: SyntaxNode) => {
    importRanges.push([n.startIndex, n.endIndex]);
    if (n.type === 'import_statement') {
      for (const c of n.namedChildren) {
        const mod = c.type === 'aliased_import' ? c.childForFieldName('name')! : c;
        const alias = c.type === 'aliased_import' ? c.childForFieldName('alias')?.text : undefined;
        if (mod.type === 'dotted_name') f.imports.push({ spec: mod.text, names: ['*'], alias, locals: [alias ?? mod.text.split('.')[0]], line: n.startPosition.row + 1 });
      }
    } else if (n.type === 'import_from_statement') {
      const mod = n.childForFieldName('module_name');
      const names: string[] = [], locals: string[] = [];
      for (const c of n.namedChildren) {
        if (mod && c.id === mod.id) continue;
        if (c.type === 'wildcard_import') names.push('*');
        else if (c.type === 'dotted_name') { names.push(c.text); locals.push(c.text); }
        else if (c.type === 'aliased_import') { names.push(c.childForFieldName('name')!.text); locals.push(c.childForFieldName('alias')?.text ?? c.childForFieldName('name')!.text); }
      }
      if (mod) f.imports.push({ spec: mod.text, names, locals, line: n.startPosition.row + 1 });
    }
  };
  // imports can be nested in if/try/function bodies; find them all without walking every node
  for (const c of root.descendantsOfType(['import_statement', 'import_from_statement'])) visitImports(c);
  collectUsage(root, f.imports, importRanges, ['identifier'], id => {
    const p = id.parent;
    return (p?.type === 'attribute' && p.childForFieldName('attribute')?.id === id.id)        // obj.name: `name` isn't a reference
      || (p?.type === 'keyword_argument' && p.childForFieldName('name')?.id === id.id);       // f(name=1)
  });

  // typed variables (s = Service(); def f(s: Service)) and ident.member accesses, for method-call resolution
  if (withMembers) {
  const inst = new InstanceCollector();
  for (const a of root.descendantsOfType('assignment')) {
    const l = a.childForFieldName('left'), r = a.childForFieldName('right');
    const fn = r?.type === 'call' ? r.childForFieldName('function') : undefined;
    if (l?.type === 'identifier' && fn?.type === 'identifier' && /^[A-Z]/.test(fn.text)) inst.add(l.text, fn.text);   // PascalCase call = constructor
  }
  for (const p of root.descendantsOfType(['typed_parameter', 'typed_default_parameter'])) {
    const nm = p.type === 'typed_parameter' ? p.namedChildren.find(c => c.type === 'identifier') : p.childForFieldName('name');
    const ty = p.childForFieldName('type');
    if (nm?.type === 'identifier' && ty?.namedChildren[0]?.type === 'identifier' && /^[A-Z]/.test(ty.text)) inst.add(nm.text, ty.text);
  }
  f.instances = inst.result();
  f.members = collectMembers(root, new Set([...f.imports.flatMap(i => i.locals ?? []), ...f.instances.map(i => i.v)]), 'attribute', 'object', 'attribute');
  }

  const topDef = (n: SyntaxNode) => {
    if (n.type === 'decorated_definition') n = n.childForFieldName('definition') ?? n;
    if (n.type === 'function_definition' || n.type === 'class_definition') {
      const name = n.childForFieldName('name')!.text;
      f.defs.push({
        name, symKind: n.type === 'class_definition' ? 'class' : 'function',
        line: n.startPosition.row + 1, endLine: n.endPosition.row + 1, exported: !name.startsWith('_'),
      });
      if (n.type === 'class_definition')                                  // methods as `Class.method` symbols
        for (let m of n.childForFieldName('body')?.namedChildren ?? []) {
          if (m.type === 'decorated_definition') m = m.childForFieldName('definition') ?? m;
          const mn = m.type === 'function_definition' ? m.childForFieldName('name')?.text : undefined;
          if (mn && !(mn.startsWith('__') && mn.endsWith('__')))
            f.defs.push({ name: `${name}.${mn}`, symKind: 'method', line: m.startPosition.row + 1, endLine: m.endPosition.row + 1, exported: !name.startsWith('_') && !mn.startsWith('_') });
        }
    } else if (n.type === 'expression_statement') {
      const a = n.namedChildren[0];
      if (a?.type === 'assignment') {
        const l = a.childForFieldName('left');
        if (l?.type === 'identifier')
          f.defs.push({ name: l.text, symKind: 'variable', line: n.startPosition.row + 1, endLine: n.endPosition.row + 1, exported: !l.text.startsWith('_') });
      }
    }
  };
  for (const n of root.namedChildren) {
    topDef(n);
    if (n.type === 'if_statement' || n.type === 'try_statement') // defs under `if __name__` / try-except guards
      for (const c of n.namedChildren) if (c.type === 'block') for (const d of c.namedChildren) topDef(d);
  }
  if (withMembers) {
    f.selfRefs = collectSelfRefs(root, new Set(f.defs.map(d => d.name).filter(n => !n.includes('.'))), importRanges, ['identifier'],
      id => {                                                                       // obj.name and f(name=1): `name` isn't a reference
        const p = id.parent;
        return (p?.type === 'attribute' && p.childForFieldName('attribute')?.id === id.id) || (p?.type === 'keyword_argument' && p.childForFieldName('name')?.id === id.id);
      },
      id => {                                                                       // `def name` / `class Name` / `NAME = ...`: the definition itself
        const p = id.parent;
        return (!!p && (p.type === 'function_definition' || p.type === 'class_definition') && p.childForFieldName('name')?.id === id.id)
          || (p?.type === 'assignment' && p.childForFieldName('left')?.id === id.id);
      });
  }
  return f;
}
