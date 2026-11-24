import type { SyntaxNode } from '../parser.js';
import type { FileFacts, RawDef } from '../types.js';
import { collectSelfRefs, collectUsage } from './usage.js';
import { InstanceCollector, collectMembers } from './members.js';

const str = (n: SyntaxNode | null) => n?.text.replace(/^['"`]|['"`]$/g, '') ?? '';

/** JS / TS / TSX: ES imports, re-exports, require(), dynamic import(), top-level defs. */
export function extractJs(root: SyntaxNode, withMembers = true): FileFacts {
  const f: FileFacts = { imports: [], defs: [], uses: [] };
  const importRanges: [number, number][] = [];   // so usage tracking skips the import statements themselves

  const addDef = (name: string, symKind: string, n: SyntaxNode, exported: boolean) =>
    f.defs.push({ name, symKind, line: n.startPosition.row + 1, endLine: n.endPosition.row + 1, exported });

  const declDefs = (n: SyntaxNode, exported: boolean) => {
    switch (n.type) {
      case 'function_declaration':
      case 'generator_function_declaration':
        addDef(n.childForFieldName('name')!.text, 'function', n, exported); break;
      case 'class_declaration':
      case 'abstract_class_declaration':
        addDef(n.childForFieldName('name')!.text, 'class', n, exported);
        for (const m of n.childForFieldName('body')?.namedChildren ?? []) {   // methods as `Class.method` symbols
          const mn = m.childForFieldName('name');
          if (m.type === 'method_definition' && mn && mn.type !== 'private_property_identifier' && mn.text !== 'constructor' && !mn.text.startsWith('['))
            addDef(`${n.childForFieldName('name')!.text}.${mn.text}`, 'method', m, exported);
        }
        break;
      case 'interface_declaration':
        addDef(n.childForFieldName('name')!.text, 'interface', n, exported); break;
      case 'type_alias_declaration':
        addDef(n.childForFieldName('name')!.text, 'type', n, exported); break;
      case 'enum_declaration':
        addDef(n.childForFieldName('name')!.text, 'enum', n, exported); break;
      case 'lexical_declaration':
      case 'variable_declaration':
        for (const d of n.namedChildren) {
          if (d.type !== 'variable_declarator') continue;
          const name = d.childForFieldName('name');
          const val = d.childForFieldName('value');
          if (name?.type !== 'identifier') continue;
          const isFn = val && ['arrow_function', 'function_expression', 'function'].includes(val.type);
          addDef(name.text, isFn ? 'function' : n.text.startsWith('const') ? 'const' : 'variable', d, exported);
        }
        break;
    }
  };

  for (const n of root.namedChildren) {
    if (n.type === 'import_statement') {
      const spec = str(n.childForFieldName('source'));
      const names: string[] = [];
      let alias: string | undefined;
      const locals: string[] = [];
      const clause = n.namedChildren.find(c => c.type === 'import_clause');
      for (const c of clause?.namedChildren ?? []) {
        if (c.type === 'identifier') { names.push('default'); locals.push(c.text); }
        else if (c.type === 'namespace_import') { names.push('*'); alias = c.namedChildren[0]?.text; if (alias) locals.push(alias); }
        else if (c.type === 'named_imports')
          for (const s of c.namedChildren)
            if (s.type === 'import_specifier') { names.push(s.childForFieldName('name')!.text); locals.push(s.childForFieldName('alias')?.text ?? s.childForFieldName('name')!.text); }
      }
      importRanges.push([n.startIndex, n.endIndex]);
      f.imports.push({ spec, names, alias, locals, line: n.startPosition.row + 1 });
    } else if (n.type === 'export_statement') {
      const source = n.childForFieldName('source');
      if (source) { // export { a } from './x'  /  export * from './x'
        const names: string[] = [];
        const clause = n.namedChildren.find(c => c.type === 'export_clause');
        if (clause) for (const s of clause.namedChildren) names.push(s.childForFieldName('name')?.text ?? s.text);
        else names.push('*');
        importRanges.push([n.startIndex, n.endIndex]);
        f.imports.push({ spec: str(source), names, line: n.startPosition.row + 1 });
      } else {
        const decl = n.childForFieldName('declaration');
        if (decl) declDefs(decl, true);
      }
    } else {
      declDefs(n, false);
    }
  }

  // require('x') and import('x') anywhere in the file
  const visit = (n: SyntaxNode) => {
    if (n.type === 'call_expression') {
      const fn = n.childForFieldName('function');
      const arg = n.childForFieldName('arguments')?.namedChildren[0];
      if (arg?.type === 'string' && (fn?.text === 'require' || fn?.type === 'import')) {
        let names: string[] = ['*'];
        const locals: string[] = [];
        // const { a, b } = require('x')
        const decl = n.parent;
        if (decl?.type === 'variable_declarator') {
          const pat = decl.childForFieldName('name');
          if (pat?.type === 'identifier') locals.push(pat.text);
          if (pat?.type === 'object_pattern') {
            names = pat.namedChildren
              .map(p => p.type === 'shorthand_property_identifier_pattern' ? p.text : p.childForFieldName('key')?.text ?? '')
              .filter(Boolean);
            for (const p of pat.namedChildren)
              locals.push(p.type === 'shorthand_property_identifier_pattern' ? p.text : p.childForFieldName('value')?.text ?? '');
          }
        }
        const r = decl?.type === 'variable_declarator' ? decl : n;
        importRanges.push([r.startIndex, r.endIndex]);
        f.imports.push({ spec: str(arg), names, locals: locals.filter(Boolean), line: n.startPosition.row + 1 });
      }
    }
  };
  for (const c of root.descendantsOfType('call_expression')) visit(c);   // only calls matter: let tree-sitter find them
  collectUsage(root, f.imports, importRanges, ['identifier', 'type_identifier', 'shorthand_property_identifier']);

  if (!withMembers) return f;
  // typed variables (const w = new Widget(); (w: Widget) => ...) and ident.member accesses, for method-call resolution
  const inst = new InstanceCollector();
  for (const d of root.descendantsOfType('variable_declarator')) {
    const name = d.childForFieldName('name'), val = d.childForFieldName('value');
    if (name?.type === 'identifier' && val?.type === 'new_expression') {
      const ctor = val.childForFieldName('constructor');
      if (ctor?.type === 'identifier') inst.add(name.text, ctor.text);
    }
  }
  for (const p of root.descendantsOfType(['required_parameter', 'optional_parameter'])) {        // TypeScript: (w: Widget)
    const pat = p.childForFieldName('pattern'), ty = p.childForFieldName('type')?.namedChildren[0];
    if (pat?.type === 'identifier' && ty?.type === 'type_identifier') inst.add(pat.text, ty.text);
  }
  f.instances = inst.result();
  const idents = new Set([...f.imports.flatMap(i => i.locals ?? []), ...f.instances.map(i => i.v)]);
  f.members = collectMembers(root, idents, 'member_expression', 'object', 'property');
  const DECL_PARENTS = new Set(['function_declaration', 'generator_function_declaration', 'class_declaration', 'abstract_class_declaration', 'interface_declaration', 'type_alias_declaration', 'enum_declaration', 'variable_declarator']);
  f.selfRefs = collectSelfRefs(root, new Set(f.defs.map(d => d.name).filter(n => !n.includes('.'))), importRanges,
    ['identifier', 'type_identifier', 'shorthand_property_identifier'], () => false,
    id => !!id.parent && DECL_PARENTS.has(id.parent.type) && id.parent.childForFieldName('name')?.id === id.id);   // `function foo` / `const foo =`: the definition itself
  return f;
}
