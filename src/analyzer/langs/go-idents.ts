/**
 * Text-level scan of a Go file for identifiers that might refer to package-level names defined in OTHER files of the
 * same package (Go has no import for those). Walking every identifier node in the AST is far too slow on big repos, so:
 *   1. blank out comments and string/rune literals (newlines kept, so line numbers stay right),
 *   2. keep identifiers not preceded by `.` (so `x.Name`, `pkg.Func` and method calls are not references),
 *   3. drop struct-literal keys (`{name: 1}`) and field/parameter declarations (`Name string`),
 *   4. note names the file also declares locally (`:=`, `var`, parameters): those references are only heuristic.
 * The analyzer later intersects the result with the package's definitions, so unknown words cost nothing.
 */
export interface GoIdents {
  idents: Record<string, number[]>;
  local: string[];
}

const BLANK = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|`[^`]*`|'(?:\\.|[^'\\\n])*'/g;
const KEYWORDS = new Set([
  'break',
  'case',
  'chan',
  'const',
  'continue',
  'default',
  'defer',
  'else',
  'fallthrough',
  'for',
  'func',
  'go',
  'goto',
  'if',
  'import',
  'interface',
  'map',
  'package',
  'range',
  'return',
  'select',
  'struct',
  'switch',
  'type',
  'var',
  'init',
  'main',
  '_',
]);

export function scanGoIdents(text: string): GoIdents {
  const src = text.replace(BLANK, (m) => m.replace(/[^\n]/g, ' '));

  const local = new Set<string>();
  const addList = (s: string) => {
    for (const part of s.split(',')) {
      const m = /^\s*([A-Za-z_]\w*)/.exec(part);
      if (m) local.add(m[1]);
    }
  };
  for (const m of src.matchAll(/([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*)\s*:=/g)) addList(m[1]); // a, b := ...
  for (const m of src.matchAll(/\bvar\s+([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*)/g)) addList(m[1]); // var a, b T
  for (const m of src.matchAll(/\bfunc\s*(?:\(([^)]*)\)\s*)?(?:[A-Za-z_]\w*\s*)?(?:\[[^\]]*\]\s*)?\(([^)]*)\)/g)) {
    // receiver + params
    if (m[1]) addList(m[1]);
    for (const part of m[2].split(',')) {
      // `cfg Config` -> only `cfg` is declared; a lone word could be a name or an unnamed param's type
      const w = part.trim().split(/\s+/)[0];
      if (/^[A-Za-z_]\w*$/.test(w)) local.add(w);
    }
  }

  const idents: Record<string, number[]> = Object.create(null);
  let line = 1,
    last = 0;
  for (const m of src.matchAll(/(?<![\w.])[A-Za-z_]\w*/g)) {
    const name = m[0];
    if (KEYWORDS.has(name)) continue;
    const i = m.index!;
    // struct-literal key: previous non-space char is `{` or `,`, next non-space is `:` (but not `:=`)
    const after = /^\s*(:?=?)/.exec(src.slice(i + name.length, i + name.length + 16))?.[1] ?? '';
    if (after === ':') {
      let j = i - 1;
      while (j >= 0 && /\s/.test(src[j])) j--;
      if (src[j] === '{' || src[j] === ',') continue;
    }
    // field / parameter declaration: first token on its line, then a type (`Name string`, `cfg *Config,`) -- not a reference
    const ls0 = src.lastIndexOf('\n', i - 1) + 1;
    if (
      /^[ \t]*$/.test(src.slice(ls0, i)) &&
      /^[ \t]+[A-Za-z_*\[]/.test(src.slice(i + name.length, i + name.length + 24))
    )
      continue;
    for (let k = last; k < i; k++) if (src.charCodeAt(k) === 10) line++;
    last = i;
    const ls = (idents[name] ??= []);
    if (ls.length < 60 && ls[ls.length - 1] !== line) ls.push(line);
  }
  return { idents, local: [...local].sort() };
}
