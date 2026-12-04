import type { SyntaxNode } from '../parser.js';
import type { FileFacts, RawSelfCall } from '../types.js';
import { InstanceCollector } from './members.js';
import { scanGoIdents } from './go-idents.js';

const unq = (s: string) => s.replace(/^["`]|["`]$/g, '');

/** Go: imports, top-level funcs/methods/types, and every ident.Name selector (matched to import aliases by the analyzer). */
export function extractGo(root: SyntaxNode, withMembers = true): FileFacts {
  const f: FileFacts = { imports: [], defs: [], uses: [] };
  const aliases = new Set<string>(); // explicit local names; implicit ones are matched by the target's package clause

  for (const n of root.namedChildren) {
    if (n.type === 'package_clause') {
      f.pkg = n.namedChildren.find((c) => c.type === 'package_identifier')?.text;
    } else if (n.type === 'import_declaration') {
      const specs: SyntaxNode[] = [];
      const collect = (x: SyntaxNode) => {
        if (x.type === 'import_spec') specs.push(x);
        else x.namedChildren.forEach(collect);
      };
      collect(n);
      for (const s of specs) {
        const spec = unq(s.childForFieldName('path')!.text);
        const nm = s.childForFieldName('name')?.text;
        if (nm) aliases.add(nm);
        f.imports.push({ spec, names: [], alias: nm, line: s.startPosition.row + 1 });
      }
    } else if (n.type === 'function_declaration' || n.type === 'method_declaration') {
      const name = n.childForFieldName('name')!.text;
      let defName = name;
      if (n.type === 'method_declaration') {
        // `func (t *Thing) Run()` -> symbol `Thing.Run`
        const recv = /([A-Za-z_]\w*)\s*(\[.*\])?\s*\)?$/.exec(
          n.childForFieldName('receiver')?.text.replace(/\)$/, '') ?? '',
        );
        if (recv) defName = `${recv[1]}.${name}`;
      }
      f.defs.push({
        name: defName,
        symKind: n.type === 'method_declaration' ? 'method' : 'function',
        line: n.startPosition.row + 1,
        endLine: n.endPosition.row + 1,
        exported: /^[A-Z]/.test(name),
      });
    } else if (n.type === 'type_declaration') {
      for (const s of n.namedChildren)
        if (s.type === 'type_spec' || s.type === 'type_alias') {
          const name = s.childForFieldName('name')!.text;
          const body = s.childForFieldName('type')?.type; // struct_type / interface_type / anything else (int, []string, alias...)
          const symKind = body === 'struct_type' ? 'struct' : body === 'interface_type' ? 'interface' : 'type';
          f.defs.push({
            name,
            symKind,
            line: s.startPosition.row + 1,
            endLine: s.endPosition.row + 1,
            exported: /^[A-Z]/.test(name),
          });
        }
    } else if (n.type === 'const_declaration' || n.type === 'var_declaration') {
      const walkSpecs = (x: SyntaxNode) => {
        if (x.type === 'const_spec' || x.type === 'var_spec') {
          for (const id of x.namedChildren)
            if (id.type === 'identifier')
              f.defs.push({
                name: id.text,
                symKind: n.type === 'const_declaration' ? 'const' : 'variable',
                line: x.startPosition.row + 1,
                endLine: x.endPosition.row + 1,
                exported: /^[A-Z]/.test(id.text),
              });
        } else x.namedChildren.forEach(walkSpecs);
      };
      walkSpecs(n);
    }
  }

  // typed variables: `t := pkg.Thing{}`, `t := &Thing{}`, `var t pkg.Thing`, `func f(t *pkg.Thing)`; then t.Method() resolves to Thing.Method
  const inst = new InstanceCollector();
  if (withMembers) {
    const sc = scanGoIdents(root.text); // same-package references (resolved later, against the package's defs)
    f.goIdents = sc.idents;
    f.goLocal = sc.local;
    const typeOf = (t: SyntaxNode | null | undefined): { cls: string; pkg?: string } | undefined => {
      if (!t) return;
      if (t.type === 'pointer_type' || t.type === 'generic_type') return typeOf(t.namedChildren[0] ?? undefined);
      if (t.type === 'type_identifier') return { cls: t.text };
      if (t.type === 'qualified_type')
        return { cls: t.childForFieldName('name')!.text, pkg: t.childForFieldName('package')!.text };
    };
    for (const n of root.descendantsOfType(['short_var_declaration', 'var_spec', 'parameter_declaration'])) {
      if (n.type === 'short_var_declaration') {
        const l = n.childForFieldName('left')?.namedChildren[0],
          r = n.childForFieldName('right')?.namedChildren[0];
        let lit = r?.type === 'unary_expression' ? r.childForFieldName('operand') : r; // &Thing{...}
        if (lit?.type === 'composite_literal' && l?.type === 'identifier') {
          const t = typeOf(lit.childForFieldName('type'));
          if (t) inst.add(l.text, t.cls, t.pkg);
        }
      } else {
        const t = typeOf(n.childForFieldName('type'));
        if (t) for (const id of n.namedChildren) if (id.type === 'identifier') inst.add(id.text, t.cls, t.pkg); // var x T / params
      }
    }
  }
  f.instances = inst.result();
  if (withMembers) {
    // `func (s *Server) Start() { s.stop() }`: calls on the method's own receiver
    const calls: RawSelfCall[] = [],
      seen = new Set<string>();
    for (const m of root.descendantsOfType('method_declaration')) {
      const rp = m.childForFieldName('receiver')?.namedChildren[0];
      const rn = rp?.childForFieldName('name')?.text;
      let rt = rp?.childForFieldName('type');
      if (rt?.type === 'pointer_type' || rt?.type === 'generic_type') rt = rt.namedChildren[0];
      if (!rn || rn === '_' || rt?.type !== 'type_identifier') continue;
      for (const sel of m.childForFieldName('body')?.descendantsOfType('selector_expression') ?? []) {
        const op = sel.childForFieldName('operand'),
          fld = sel.childForFieldName('field');
        if (op?.type !== 'identifier' || op.text !== rn || !fld) continue;
        const k = `${rt.text}\u0000${fld.text}\u0000${sel.startPosition.row}`;
        if (!seen.has(k)) {
          seen.add(k);
          calls.push({ cls: rt.text, member: fld.text, line: sel.startPosition.row + 1 });
        }
      }
    }
    if (calls.length) f.selfCalls = calls;
  }
  const instVars = new Set(f.instances.map((i) => i.v));
  f.members = [];

  // only selector expressions and qualified types matter; ask tree-sitter for exactly those (much cheaper than walking every node)
  for (const n of root.descendantsOfType(['selector_expression', 'qualified_type'])) {
    if (n.type === 'selector_expression') {
      const op = n.childForFieldName('operand');
      const fld = n.childForFieldName('field');
      if (op?.type === 'identifier' && fld) {
        f.uses.push({ alias: op.text, name: fld.text, line: n.startPosition.row + 1 });
        if (instVars.has(op.text)) f.members.push({ ident: op.text, member: fld.text, line: n.startPosition.row + 1 }); // t.Method()
      }
    } else {
      // pkg.Type in type positions
      const pk = n.childForFieldName('package');
      const nm = n.childForFieldName('name');
      if (pk && nm) f.uses.push({ alias: pk.text, name: nm.text, line: n.startPosition.row + 1 });
    }
  }
  return f;
}
