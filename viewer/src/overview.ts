import type { Index } from './data.js';
import { LANG_NAMES } from './data.js';

/**
 * Everything the "Start here" panel says, worked out from the graph (no LLM, no network).
 * "Where to begin" is a guess and is labelled as one: a `main()` function, a conventionally named entry file, a web page.
 */
export interface Overview {
  name: string;
  files: number; // every file in the project
  codeFiles: number; // files in a language we read
  folders: number;
  languages: { lang: string; name: string; files: number }[]; // biggest first
  starts: { id: string; path: string; why: string }[]; // up to 3, best first
  hubs: { id: string; path: string; usedBy: number }[]; // most-used files, up to 5
  endpoints: number; // API routes found
}

const isTest = (p: string) =>
  /(^|\/)(tests?|__tests__|testdata)\/|\.(test|spec)\.[jt]sx?$|_test\.go$|(^|\/)test_[^/]*\.py$|_test\.py$/.test(p);
const depthOf = (p: string) => p.split('/').length - 1;

const PY_NAMES = new Set(['main.py', '__main__.py', 'app.py', 'manage.py', 'run.py', 'cli.py', 'wsgi.py', 'server.py']);
const JS_ENTRY = /^(index|main|app|server)\.(m?[jt]sx?|cjs)$/;

export function summarize(idx: Index): Overview {
  const nodes = idx.g.nodes;
  const fileNodes = nodes.filter((n) => n.kind === 'file');
  const code = fileNodes.filter((n) => n.lang);

  const langCount = new Map<string, number>();
  for (const f of code) langCount.set(f.lang!, (langCount.get(f.lang!) ?? 0) + 1);
  const languages = [...langCount.entries()]
    .map(([lang, files]) => ({ lang, name: LANG_NAMES[lang] ?? lang, files }))
    .sort((a, b) => b.files - a.files || (a.lang < b.lang ? -1 : 1));

  // ---- where to begin
  const cands = new Map<string, { id: string; path: string; why: string; score: number }>();
  const offer = (id: string, path: string, why: string, base: number) => {
    const score = base - depthOf(path) * 2; // shallower = more likely to be "the" entry point
    const cur = cands.get(id);
    if (!cur || score > cur.score) cands.set(id, { id, path, why, score });
  };
  for (const n of nodes) {
    if (
      n.kind === 'symbol' &&
      n.name === 'main' &&
      n.symKind === 'function' &&
      n.path?.endsWith('.go') &&
      !isTest(n.path)
    )
      offer(`file:${n.path}`, n.path, 'it has the main() function', 100);
  }
  for (const f of fileNodes) {
    const p = f.path ?? '',
      base = f.name;
    if (isTest(p)) continue;
    if (f.lang === 'python' && PY_NAMES.has(base)) offer(f.id, p, `a conventional entry file (${base})`, 80);
    else if (f.lang === 'html' && base === 'index.html') offer(f.id, p, 'the web page', 70);
    else if (
      (f.lang === 'javascript' || f.lang === 'typescript' || f.lang === 'tsx') &&
      JS_ENTRY.test(base) &&
      depthOf(p) <= 2
    )
      offer(f.id, p, `a conventional entry file (${base})`, 60);
  }
  let starts = [...cands.values()]
    .sort((a, b) => b.score - a.score || (a.path < b.path ? -1 : 1))
    .slice(0, 3)
    .map(({ id, path, why }) => ({ id, path, why }));

  // ---- busiest files: used by the most other files
  const usedBy = new Map<string, Set<string>>();
  for (const e of idx.g.edges) {
    if (e.kind !== 'imports' || e.from === e.to) continue;
    const to = idx.byId.get(e.to),
      from = idx.byId.get(e.from);
    if (to?.kind !== 'file' || from?.kind !== 'file') continue;
    (usedBy.get(e.to) ?? usedBy.set(e.to, new Set()).get(e.to)!).add(e.from);
  }
  const hubs = [...usedBy.entries()]
    .map(([id, s]) => ({ id, path: idx.byId.get(id)!.path ?? id, usedBy: s.size }))
    .sort((a, b) => b.usedBy - a.usedBy || (a.path < b.path ? -1 : 1))
    .slice(0, 5);

  // nothing looked like an entry point: suggest the file that pulls in the most while nothing pulls it in
  if (!starts.length) {
    const out = new Map<string, number>();
    for (const e of idx.g.edges)
      if (e.kind === 'imports' && idx.byId.get(e.from)?.kind === 'file' && idx.byId.get(e.to)?.kind === 'file')
        out.set(e.from, (out.get(e.from) ?? 0) + 1);
    const top = [...out.entries()]
      .filter(([id]) => !usedBy.has(id) && !isTest(idx.byId.get(id)!.path ?? ''))
      .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0];
    if (top)
      starts = [
        { id: top[0], path: idx.byId.get(top[0])!.path ?? top[0], why: 'it uses the most files, and nothing uses it' },
      ];
  }

  return {
    name: idx.g.root,
    files: fileNodes.length,
    codeFiles: code.length,
    folders: nodes.filter((n) => n.kind === 'dir' && n.path).length,
    languages,
    starts,
    hubs,
    endpoints: nodes.filter((n) => n.kind === 'endpoint' && n.symKind === 'route').length,
  };
}
