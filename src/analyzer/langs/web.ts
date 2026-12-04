import type { SyntaxNode } from '../parser.js';
import type { FileFacts } from '../types.js';

const unq = (s: string) => s.replace(/^['"]|['"]$/g, '');

/** HTML: <script src>, <link href>, inline <script type=module> imports are left to the JS pass. */
export function extractHtml(root: SyntaxNode): FileFacts {
  const f: FileFacts = { imports: [], defs: [], uses: [] };
  const visit = (n: SyntaxNode) => {
    if (n.type === 'script_element' || n.type === 'style_element' || n.type === 'element') {
      const start = n.namedChildren.find((c) => c.type === 'start_tag' || c.type === 'self_closing_tag');
      const tag = start?.namedChildren.find((c) => c.type === 'tag_name')?.text;
      const attr = (name: string) => {
        for (const a of start?.namedChildren ?? [])
          if (a.type === 'attribute' && a.namedChildren[0]?.text === name) {
            const v = a.namedChildren.find((c) => c.type === 'quoted_attribute_value' || c.type === 'attribute_value');
            return v ? unq(v.text) : undefined;
          }
      };
      const line = n.startPosition.row + 1;
      for (const c of (attr('class') ?? '').split(/\s+/).filter(Boolean))
        f.uses.push({ alias: 'css', name: `.${c}`, line });
      const idAttr = attr('id');
      if (idAttr) f.uses.push({ alias: 'css', name: `#${idAttr}`, line });
      if (tag === 'script') {
        const s = attr('src');
        if (s) f.imports.push({ spec: s, names: [], line, kind: 'script' });
      }
      if (tag === 'link') {
        const h = attr('href');
        if (h && (attr('rel') ?? '').match(/stylesheet|modulepreload|preload|icon/))
          f.imports.push({ spec: h, names: [], line, kind: 'style' });
      }
    }
  };
  for (const c of root.descendantsOfType(['script_element', 'style_element', 'element'])) visit(c);
  return f;
}

/** CSS: @import, url(...) references, and top-level class/id selectors as defs. */
export function extractCss(root: SyntaxNode): FileFacts {
  const f: FileFacts = { imports: [], defs: [], uses: [] };
  const seen = new Set<string>();
  const rule = (n: SyntaxNode) => {
    const sel = n.namedChildren.find((c) => c.type === 'selectors');
    const visit = (x: SyntaxNode) => {
      if (x.type === 'class_selector' || x.type === 'id_selector') {
        const name = x.text;
        if (!seen.has(name)) {
          seen.add(name);
          f.defs.push({
            name,
            symKind: 'selector',
            line: x.startPosition.row + 1,
            endLine: n.endPosition.row + 1,
            exported: true,
          });
        }
      }
      x.namedChildren.forEach(visit);
    };
    if (sel) visit(sel);
  };
  const walkRules = (n: SyntaxNode) => {
    for (const c of n.namedChildren) {
      if (c.type === 'import_statement') {
        const s = c.namedChildren.find((x) => x.type === 'string_value' || x.type === 'call_expression');
        const spec = s ? unq(s.text.replace(/^url\(|\)$/g, '').trim()) : '';
        if (spec) f.imports.push({ spec: unq(spec), names: [], line: c.startPosition.row + 1, kind: 'style' });
      } else if (c.type === 'rule_set') rule(c);
      else if (['media_statement', 'supports_statement', 'at_rule', 'block'].includes(c.type)) walkRules(c);
    }
  };
  walkRules(root);
  return f;
}
