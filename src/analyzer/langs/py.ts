import type { SyntaxNode } from '../parser.js';
import type { FileFacts, RawSelfCall, RawTypedParam } from '../types.js';
import { collectSelfRefs, collectUsage } from './usage.js';
import { InstanceCollector, collectMembers, typedParam } from './members.js';

/** Python: import / from-import (incl. relative), top-level defs. */
export function extractPy(root: SyntaxNode, withMembers = true): FileFacts {
  const f: FileFacts = { imports: [], defs: [], uses: [] };
  const importRanges: [number, number][] = [];

  const isGuarded = (n: SyntaxNode) => {
    for (let p = n.parent; p; p = p.parent) if (p.type === 'try_statement' || p.type === 'if_statement') return true;
    return false;
  };
  const visitImports = (n: SyntaxNode) => {
    importRanges.push([n.startIndex, n.endIndex]);
    const guarded = isGuarded(n) ? { guarded: true } : {};
    if (n.type === 'import_statement') {
      for (const c of n.namedChildren) {
        const mod = c.type === 'aliased_import' ? c.childForFieldName('name')! : c;
        const alias = c.type === 'aliased_import' ? c.childForFieldName('alias')?.text : undefined;
        if (mod.type === 'dotted_name')
          f.imports.push({
            spec: mod.text,
            names: ['*'],
            alias,
            locals: [alias ?? mod.text.split('.')[0]],
            line: n.startPosition.row + 1,
            ...guarded,
          });
      }
    } else if (n.type === 'import_from_statement') {
      const mod = n.childForFieldName('module_name');
      const names: string[] = [],
        locals: string[] = [];
      for (const c of n.namedChildren) {
        if (mod && c.id === mod.id) continue;
        if (c.type === 'wildcard_import') names.push('*');
        else if (c.type === 'dotted_name') {
          names.push(c.text);
          locals.push(c.text);
        } else if (c.type === 'aliased_import') {
          names.push(c.childForFieldName('name')!.text);
          locals.push(c.childForFieldName('alias')?.text ?? c.childForFieldName('name')!.text);
        }
      }
      if (mod) f.imports.push({ spec: mod.text, names, locals, line: n.startPosition.row + 1, ...guarded });
    }
  };
  // imports can be nested in if/try/function bodies; find them all without walking every node
  for (const c of root.descendantsOfType(['import_statement', 'import_from_statement'])) visitImports(c);
  collectUsage(root, f.imports, importRanges, ['identifier'], (id) => {
    const p = id.parent;
    return (
      (p?.type === 'attribute' && p.childForFieldName('attribute')?.id === id.id) || // obj.name: `name` isn't a reference
      (p?.type === 'keyword_argument' && p.childForFieldName('name')?.id === id.id)
    ); // f(name=1)
  });

  // typed variables (s = Service(); def f(s: Service)) and ident.member accesses, for method-call resolution
  if (withMembers) {
    const inst = new InstanceCollector();
    const typed: RawTypedParam[] = [];
    for (const a of root.descendantsOfType('assignment')) {
      const l = a.childForFieldName('left'),
        r = a.childForFieldName('right');
      const fn = r?.type === 'call' ? r.childForFieldName('function') : undefined;
      if (l?.type === 'identifier' && fn?.type === 'identifier' && /^[A-Z]/.test(fn.text)) inst.add(l.text, fn.text); // PascalCase call = constructor
    }
    for (const p of root.descendantsOfType(['typed_parameter', 'typed_default_parameter'])) {
      const nm =
        p.type === 'typed_parameter'
          ? p.namedChildren.find((c) => c.type === 'identifier')
          : p.childForFieldName('name');
      const ty = p.childForFieldName('type');
      if (nm?.type === 'identifier' && ty?.namedChildren[0]?.type === 'identifier' && /^[A-Z]/.test(ty.text)) {
        inst.add(nm.text, ty.text);
        const tp = typedParam(p, nm.text, ty.text, ['function_definition']);
        if (tp) typed.push(tp);
      }
    }
    f.instances = inst.result();
    f.typedParams = typed;
    f.members = collectMembers(
      root,
      new Set([...f.imports.flatMap((i) => i.locals ?? []), ...f.instances.map((i) => i.v)]),
      'attribute',
      'object',
      'attribute',
    );
  }

  const topDef = (n: SyntaxNode) => {
    if (n.type === 'decorated_definition') n = n.childForFieldName('definition') ?? n;
    if (n.type === 'function_definition' || n.type === 'class_definition') {
      const name = n.childForFieldName('name')!.text;
      f.defs.push({
        name,
        symKind: n.type === 'class_definition' ? 'class' : 'function',
        line: n.startPosition.row + 1,
        endLine: n.endPosition.row + 1,
        exported: !name.startsWith('_'),
      });
      if (n.type === 'class_definition')
        // methods as `Class.method` symbols
        for (let m of n.childForFieldName('body')?.namedChildren ?? []) {
          if (m.type === 'decorated_definition') m = m.childForFieldName('definition') ?? m;
          const mn = m.type === 'function_definition' ? m.childForFieldName('name')?.text : undefined;
          if (mn && !(mn.startsWith('__') && mn.endsWith('__')))
            f.defs.push({
              name: `${name}.${mn}`,
              symKind: 'method',
              line: m.startPosition.row + 1,
              endLine: m.endPosition.row + 1,
              exported: !name.startsWith('_') && !mn.startsWith('_'),
            });
        }
    } else if (n.type === 'expression_statement') {
      const a = n.namedChildren[0];
      if (a?.type === 'assignment') {
        const l = a.childForFieldName('left');
        if (l?.type === 'identifier')
          f.defs.push({
            name: l.text,
            symKind: 'variable',
            line: n.startPosition.row + 1,
            endLine: n.endPosition.row + 1,
            exported: !l.text.startsWith('_'),
          });
      }
    }
  };
  for (const n of root.namedChildren) {
    topDef(n);
    if (n.type === 'if_statement' || n.type === 'try_statement')
      // defs under `if __name__` / try-except guards
      for (const c of n.namedChildren) if (c.type === 'block') for (const d of c.namedChildren) topDef(d);
  }
  if (withMembers) {
    f.selfRefs = collectSelfRefs(
      root,
      new Set(f.defs.map((d) => d.name).filter((n) => !n.includes('.'))),
      importRanges,
      ['identifier'],
      (id) => {
        // obj.name and f(name=1): `name` isn't a reference
        const p = id.parent;
        return (
          (p?.type === 'attribute' && p.childForFieldName('attribute')?.id === id.id) ||
          (p?.type === 'keyword_argument' && p.childForFieldName('name')?.id === id.id)
        );
      },
      (id) => {
        // `def name` / `class Name` / `NAME = ...`: the definition itself
        const p = id.parent;
        return (
          (!!p &&
            (p.type === 'function_definition' || p.type === 'class_definition') &&
            p.childForFieldName('name')?.id === id.id) ||
          (p?.type === 'assignment' && p.childForFieldName('left')?.id === id.id)
        );
      },
    );
  }
  if (withMembers) collectPySelfCalls(root, f);
  return f;
}

/** `self.m()` inside a class (the first parameter, whatever it is called), `super().m()`, and `ClassName.m()` for classes of this file. */
function collectPySelfCalls(root: SyntaxNode, f: FileFacts) {
  const classes = root.descendantsOfType('class_definition');
  const names = new Set(classes.map((c) => c.childForFieldName('name')?.text).filter((x): x is string => !!x));
  if (!names.size) return;
  const calls: RawSelfCall[] = [],
    seen = new Set<string>(),
    bases: Record<string, string[]> = {};
  const isCall = (a: SyntaxNode) => a.parent?.type === 'call' && a.parent.childForFieldName('function')?.id === a.id;
  const add = (cls: string, member: string, line: number, sup?: boolean, call?: boolean) => {
    const k = `${cls}\u0000${member}\u0000${line}\u0000${sup ? 1 : 0}\u0000${call ? 1 : 0}`;
    if (!seen.has(k)) {
      seen.add(k);
      calls.push({ cls, member, line, ...(sup ? { super: true } : {}), ...(call ? { call: true } : {}) });
    }
  };
  const nearestClass = (n: SyntaxNode) => {
    for (let p = n.parent; p; p = p.parent) if (p.type === 'class_definition') return p;
  };
  for (const c of classes) {
    const cname = c.childForFieldName('name')?.text;
    if (!cname) continue;
    // every base counts, also `mixins.Base`, `Generic[T]` and `with_metaclass(M, Base)`: one we cannot follow into the project means a library may add members
    const bs = (c.childForFieldName('superclasses')?.namedChildren ?? [])
      .filter((x) => x.type !== 'comment')
      .map((x) => x.text); // (a `metaclass=...` counts too: it can add methods)
    if (c.parent?.type === 'decorated_definition') bs.push('@decorated'); // (so can a class decorator)
    if (bs.length) bases[cname] = bs;
    for (const holder of c.childForFieldName('body')?.namedChildren ?? []) {
      const m = holder.type === 'decorated_definition' ? holder.childForFieldName('definition') : holder;
      if (m?.type !== 'function_definition') continue;
      if (
        holder.type === 'decorated_definition' &&
        /@staticmethod\b/.test(holder.text.slice(0, holder.text.indexOf('def ')))
      )
        continue; // no self
      const first = m.childForFieldName('parameters')?.namedChildren[0];
      const me = first?.type === 'identifier' ? first.text : undefined;
      for (const a of m.descendantsOfType('attribute')) {
        if (nearestClass(a)?.id !== c.id) continue; // a nested class has its own `self`
        const obj = a.childForFieldName('object'),
          attr = a.childForFieldName('attribute');
        if (!attr) continue;
        if (me && obj?.type === 'identifier' && obj.text === me)
          add(cname, attr.text, a.startPosition.row + 1, false, isCall(a));
        else if (obj?.type === 'call' && obj.childForFieldName('function')?.text === 'super')
          add(cname, attr.text, a.startPosition.row + 1, true, isCall(a));
      }
    }
  }
  for (const a of root.descendantsOfType('attribute')) {
    // Widget.make(): a class of this file, named
    const obj = a.childForFieldName('object'),
      attr = a.childForFieldName('attribute');
    if (obj?.type === 'identifier' && names.has(obj.text) && attr)
      add(obj.text, attr.text, a.startPosition.row + 1, false, isCall(a));
  }
  if (calls.length) f.selfCalls = calls;
  if (Object.keys(bases).length) f.classBases = bases;
}
