import type { GNode, Graph } from '../analyzer/types.js';
import { blastRadius, isTestPath, missingThings, whoUses, type QueryIndex } from './query.js';

/**
 * What a change did to the STRUCTURE of the code: two versions of a project (base and head) compared as graphs, plus the text of the files
 * that differ. Pure: no git and no files of its own (the caller supplies both sides), so the same inputs always give the same answer.
 * Only direct, parsed facts are used (no guessing, no AI); where a link was inferred the underlying graph already says so.
 */
export interface Side {
  g: Graph;
  ix: QueryIndex;
  read: (path: string) => string | undefined;
}
export interface DiffInput {
  base: Side;
  head: Side;
  renames?: Map<string, string>; /* base path -> head path (git's rename detection) */
}

export interface SymRef {
  id: string;
  name: string;
  path: string;
  line?: number;
  kind: string;
}
export interface ChangedSym extends SymRef {
  users: number;
  files: number;
  things: number;
  endpoints: string[];
}
export interface Surprise {
  kind: string;
  severity: 1 | 2 | 3;
  title: string;
  where?: string;
  detail?: string;
}
export interface BrokenItem {
  kind: 'name' | 'file' | 'method' | 'member';
  path: string;
  line: number;
  text: string;
}
export interface DiffResult {
  files: {
    added: string[];
    removed: string[];
    changed: string[];
    renamed: { from: string; to: string; changed: boolean }[];
  };
  symbols: { added: SymRef[]; removed: (SymRef & { users: number })[]; changed: ChangedSym[]; becameUnused: SymRef[] };
  endpoints: { added: { name: string; handler?: string; called: boolean }[]; removed: string[] };
  deps: {
    added: { from: string; to: string }[];
    removed: { from: string; to: string }[];
    folders: { from: string; to: string; example: string }[];
    packagesAdded: string[];
    packagesRemoved: string[];
  };
  broken: { introduced: BrokenItem[]; fixed: number };
  tests: { changed: number; added: number; removed: number; codeChanged: number };
  surprises: Surprise[];
  summary: { headline: string; filesChanged: number; symbolsChanged: number; broken: number; surprises: number };
}

const CODE_KINDS = new Set(['function', 'method', 'class', 'struct', 'interface', 'type', 'enum']);
const CAP = 80; // a list longer than this is cut (the counts stay exact)

const lines = (t: string) => t.replace(/\r\n/g, '\n').split('\n');
const normText = (t: string) =>
  lines(t)
    .map((l) => l.replace(/\s+$/, ''))
    .join('\n');

function folderOf(path: string): string {
  const s = path.split('/');
  return s.length <= 1 ? '.' : s.slice(0, Math.min(2, s.length - 1)).join('/');
}

// ───────────────────────────── risky things in the lines that are new ─────────────────────────────

interface Rule {
  kind: string;
  severity: 1 | 2 | 3;
  title: string;
  hint: string;
  re: Partial<Record<string, RegExp>>;
  skip?: RegExp;
}
const RULES: Rule[] = [
  {
    kind: 'shell',
    severity: 3,
    title: 'new shell or process call',
    hint: 'it can run commands on the machine',
    re: {
      python:
        /\b(subprocess\.(run|call|Popen|check_output|check_call)|os\.(system|popen|spawn\w*|exec\w+)|commands\.getoutput)\b/,
      javascript: /child_process|\b(execSync|spawnSync|execFileSync)\s*\(|\bspawn\s*\(|\bexecFile\s*\(/,
      go: /\bexec\.Command(Context)?\s*\(/,
    },
  },
  {
    kind: 'eval',
    severity: 3,
    title: 'new dynamic code execution',
    hint: 'it runs text as code',
    re: {
      python: /(^|[^.\w])(eval|exec)\s*\(|\b__import__\s*\(|\bcompile\s*\(/,
      javascript:
        /(^|[^.\w])eval\s*\(|\bnew Function\s*\(|\bsetTimeout\s*\(\s*['"`]|\bsetInterval\s*\(\s*['"`]|\bvm\.run\w*\(/,
    },
  },
  {
    kind: 'deserialize',
    severity: 3,
    title: 'new unsafe loading of data',
    hint: 'loading untrusted data this way can run code',
    re: {
      python:
        /\b(pickle|cPickle|dill|marshal|shelve)\.(loads?|open)\s*\(|\byaml\.load\s*\((?![^)]*Loader\s*=\s*(yaml\.)?SafeLoader)/,
    },
  },
  {
    kind: 'sql',
    severity: 2,
    title: 'SQL that looks built from strings',
    hint: 'check it for injection (heuristic)',
    re: {
      python:
        /^(?=.*\b(select\b.+\bfrom|insert\s+into|delete\s+from|update\s+\w+\s+set)\b)(?=.*(%s|%\(|\{\w*\}|["']\s*\+\s*\w|\+\s*["']|\.format\())/i,
      javascript:
        /^(?=.*\b(select\b.+\bfrom|insert\s+into|delete\s+from|update\s+\w+\s+set)\b)(?=.*(\$\{|["'`]\s*\+\s*\w|\+\s*["'`]))/i,
      go: /^(?=.*\b(select\b.+\bfrom|insert\s+into|delete\s+from|update\s+\w+\s+set)\b)(?=.*(["`]\s*\+\s*\w|\+\s*["`]|Sprintf))/i,
    },
  },
  {
    kind: 'html',
    severity: 2,
    title: 'new raw HTML insertion',
    hint: 'check it for script injection',
    re: { javascript: /\.innerHTML\s*=|\bdangerouslySetInnerHTML\b|\bdocument\.write\s*\(|\bv-html\b/ },
  },
  {
    kind: 'network',
    severity: 2,
    title: 'new network access',
    hint: 'the code now talks to other machines',
    re: {
      python:
        /\b(requests|httpx|aiohttp)\.(get|post|put|patch|delete|request|Session|ClientSession)\b|\burllib\.request\b|\bsocket\.(socket|create_connection)\b|\bhttp\.client\b/,
      javascript: /(^|[^.\w])fetch\s*\(|\baxios\b|\bXMLHttpRequest\b|\bnew WebSocket\s*\(|\bhttps?\.(get|request)\s*\(/,
      go: /\bhttp\.(Get|Post|PostForm|NewRequest|DefaultClient)\b|\bnet\.(Dial|DialTimeout)\s*\(/,
    },
    skip: /(^|[^.\w])fetch\s*\(\s*[`'"]\/(?!\/)/,
  }, // fetch('/api/x') talks to the page's own server
  {
    kind: 'files',
    severity: 2,
    title: 'new file writing or deleting',
    hint: 'the code now changes files on disk',
    re: {
      python:
        /\bopen\([^)]*['"][wax]b?\+?['"]|\.write_(text|bytes)\s*\(|\bshutil\.(rmtree|move|copy\w*)\s*\(|\bos\.(remove|unlink|rmdir|rename|makedirs)\s*\(/,
      javascript:
        /\bfs\.(promises\.)?(writeFile|writeFileSync|appendFile|appendFileSync|rm|rmSync|unlink|unlinkSync|rmdir|rename)\b/,
      go: /\bos\.(Remove|RemoveAll|WriteFile|Create|OpenFile|Rename)\s*\(|\bioutil\.WriteFile\b/,
    },
  },
];
const LANG_OF: Record<string, string> = {
  python: 'python',
  javascript: 'javascript',
  typescript: 'javascript',
  tsx: 'javascript',
  go: 'go',
};
const isComment = (l: string) => /^\s*(#|\/\/|\*|\/\*)/.test(l);

function risky(headText: string, baseText: string, lang: string): { rule: Rule; line: number; text: string }[] {
  const out: { rule: Rule; line: number; text: string }[] = [];
  const baseLines = new Set(lines(baseText).map((l) => l.trim()));
  lines(headText).forEach((l, i) => {
    if (!l.trim() || isComment(l) || baseLines.has(l.trim())) return; // only lines that are NEW
    for (const rule of RULES) {
      const re = rule.re[lang];
      if (re && re.test(l) && !(rule.skip && rule.skip.test(l))) {
        out.push({ rule, line: i + 1, text: l.trim().slice(0, 120) });
        break;
      }
    }
  });
  return out;
}

// ───────────────────────────── the comparison ─────────────────────────────

export function compare(inp: DiffInput): DiffResult {
  const { base, head } = inp;
  const renames = inp.renames ?? new Map<string, string>();
  const mapPath = (p: string) => renames.get(p) ?? p;
  const mapId = (id: string) =>
    id.startsWith('file:')
      ? `file:${mapPath(id.slice(5))}`
      : id.startsWith('sym:')
        ? ((i: number) => `sym:${mapPath(id.slice(4, i))}${id.slice(i)}`)(id.indexOf('#'))
        : id;

  const codeFiles = (g: Graph) =>
    g.nodes.filter((n) => n.kind === 'file' && n.lang && n.path) as (GNode & { path: string })[];
  const headFiles = new Set(codeFiles(head.g).map((f) => f.path));
  const baseFiles = new Set(codeFiles(base.g).map((f) => f.path));
  const baseMapped = new Map([...baseFiles].map((p) => [mapPath(p), p])); // head-side path -> base path

  // ---- files
  const added = [...headFiles].filter((p) => !baseMapped.has(p)).sort();
  const removed = [...baseFiles].filter((p) => !headFiles.has(mapPath(p))).sort();
  const changed: string[] = [],
    renamed: DiffResult['files']['renamed'] = [];
  const contentChanged = new Set<string>(); // head paths whose text differs
  for (const p of headFiles) {
    const bp = baseMapped.get(p);
    if (bp === undefined) continue;
    const a = base.read(bp),
      b = head.read(p);
    const differs = a === undefined || b === undefined ? a !== b : normText(a) !== normText(b);
    if (differs) contentChanged.add(p);
    if (bp !== p) renamed.push({ from: bp, to: p, changed: differs });
    else if (differs) changed.push(p);
  }
  changed.sort();
  renamed.sort((a, b) => (a.to < b.to ? -1 : 1));

  // ---- symbols (by id; a function counts as changed when its own lines differ)
  const symsOf = (g: Graph) =>
    new Map(
      g.nodes.filter((n) => n.kind === 'symbol' && n.path && CODE_KINDS.has(n.symKind ?? '')).map((n) => [n.id, n]),
    );
  const headSyms = symsOf(head.g),
    baseSyms = symsOf(base.g);
  const baseByMapped = new Map([...baseSyms].map(([id, n]) => [mapId(id), n]));
  const ref = (n: GNode): SymRef => ({
    id: n.id,
    name: n.name,
    path: n.path!,
    line: n.line,
    kind: n.symKind ?? 'symbol',
  });
  const body = (read: (p: string) => string | undefined, n: GNode) => {
    const t = read(n.path!);
    return t === undefined || !n.line || !n.endLine
      ? undefined
      : lines(t)
          .slice(n.line - 1, n.endLine)
          .map((l) => l.replace(/\s+$/, ''))
          .join('\n');
  };
  const addedSyms = [...headSyms].filter(([id]) => !baseByMapped.has(id)).map(([, n]) => ref(n));
  const removedSyms = [...baseSyms]
    .filter(([id]) => !headSyms.has(mapId(id)))
    .map(([id, n]) => ({ ...ref(n), users: whoUses(base.ix, id).length }));
  const changedSyms: ChangedSym[] = [];
  for (const [id, hn] of headSyms) {
    const bn = baseByMapped.get(id);
    if (!bn || !contentChanged.has(hn.path!)) continue;
    const a = body(base.read, bn),
      b = body(head.read, hn);
    if (a === undefined || b === undefined || a === b) continue;
    const blast = blastRadius(head.ix, id, 6);
    changedSyms.push({
      ...ref(hn),
      users: whoUses(head.ix, id).length,
      files: blast.files.length,
      things: blast.layers.flat().length,
      endpoints: blast.endpoints.map((e) => e.name),
    });
  }
  changedSyms.sort(
    (a, b) =>
      b.files - a.files ||
      b.users - a.users ||
      (a.path < b.path ? -1 : a.path > b.path ? 1 : (a.line ?? 0) - (b.line ?? 0)),
  );
  removedSyms.sort((a, b) => b.users - a.users || (a.path < b.path ? -1 : 1));
  const becameUnused = [...headSyms]
    .filter(([id, n]) => {
      const bn = baseByMapped.get(id);
      return (
        bn &&
        (n.symKind === 'function' || n.symKind === 'method') &&
        !head.ix.callersOf.get(id)?.length &&
        !!base.ix.callersOf.get(bn.id)?.length
      );
    })
    .map(([, n]) => ref(n));

  // ---- endpoints
  const routes = (g: Graph) =>
    new Map(g.nodes.filter((n) => n.kind === 'endpoint' && n.symKind === 'route').map((n) => [n.name, n]));
  const hEnd = routes(head.g),
    bEnd = routes(base.g);
  const handlerOf = (ix: QueryIndex, n: GNode) => {
    const h = ix.byId.get(ix.handlerOf.get(n.id) ?? '');
    return h?.path ? `${h.path}${h.line ? `:${h.line}` : ''}` : undefined;
  };
  const endAdded = [...hEnd]
    .filter(([k]) => !bEnd.has(k))
    .map(([name, n]) => ({
      name,
      handler: handlerOf(head.ix, n),
      called: (head.ix.clientsOf.get(n.id) ?? []).length > 0,
    }))
    .sort((a, b) => (a.name < b.name ? -1 : 1));
  const endRemoved = [...bEnd.keys()].filter((k) => !hEnd.has(k)).sort();

  // ---- dependencies (file to file), new folder-to-folder links, packages
  const imports = (g: Graph, map: (id: string) => string) => {
    const s = new Map<string, { from: string; to: string }>();
    for (const e of g.edges)
      if (e.kind === 'imports' && e.from.startsWith('file:') && e.to.startsWith('file:')) {
        const f = map(e.from),
          t = map(e.to);
        s.set(`${f}>${t}`, { from: f.slice(5), to: t.slice(5) });
      }
    return s;
  };
  const hImp = imports(head.g, (x) => x),
    bImp = imports(base.g, mapId);
  const depAdded = [...hImp]
    .filter(([k]) => !bImp.has(k))
    .map(([, v]) => v)
    .sort((a, b) => (a.from + a.to < b.from + b.to ? -1 : 1));
  const depRemoved = [...bImp]
    .filter(([k, v]) => !hImp.has(k) && headFiles.has(v.from) && headFiles.has(v.to))
    .map(([, v]) => v);
  const baseFolderEdges = new Set([...bImp.values()].map((v) => `${folderOf(v.from)}>${folderOf(v.to)}`));
  const folderSeen = new Set<string>(),
    folderNew: DiffResult['deps']['folders'] = [];
  for (const d of depAdded) {
    const f = folderOf(d.from),
      t = folderOf(d.to),
      key = `${f}>${t}`;
    if (f !== t && !baseFolderEdges.has(key) && !folderSeen.has(key)) {
      folderSeen.add(key);
      folderNew.push({ from: f, to: t, example: `${d.from} → ${d.to}` });
    }
  }
  const pkgs = (g: Graph) =>
    new Set(g.nodes.filter((n) => n.kind === 'external' && n.symKind === 'package').map((n) => n.name));
  const hPk = pkgs(head.g),
    bPk = pkgs(base.g);

  // ---- things that are used but are not there: what the change introduced
  const flat = (ix: QueryIndex, mapP: (p: string) => string) => {
    const m = missingThings(ix),
      out = new Map<string, BrokenItem>();
    const add = (kind: BrokenItem['kind'], path: string, line: number, key: string, text: string) =>
      out.set(`${kind}|${mapP(path)}|${key}`, { kind, path: mapP(path), line, text });
    for (const x of m.names)
      add(
        'name',
        x.path,
        x.line,
        `${x.name}|${x.spec}`,
        `imports ${x.name} from ${x.spec}, but ${x.target ?? 'that package'} never mentions it${x.suggest ? `. Did you mean ${x.suggest}?` : ''}`,
      );
    for (const x of m.files) add('file', x.path, x.line, x.spec, `imports ${x.spec}, which does not exist`);
    for (const x of m.methods)
      add(
        'method',
        x.path,
        x.line,
        `${x.owner}.${x.name}`,
        `${x.owner} has no method ${x.name}${x.suggest ? `. Did you mean ${x.suggest}?` : ''}`,
      );
    for (const x of m.members)
      add(
        'member',
        x.path,
        x.line,
        `${x.owner}.${x.name}`,
        `package ${x.owner} has no ${x.name}${x.suggest ? `. Did you mean ${x.suggest}?` : ''}`,
      );
    return out;
  };
  const hBroken = flat(head.ix, (p) => p),
    bBroken = flat(base.ix, mapPath);
  const introduced = [...hBroken]
    .filter(([k]) => !bBroken.has(k))
    .map(([, v]) => v)
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.line - b.line));
  const fixed = [...bBroken.keys()].filter((k) => !hBroken.has(k)).length;

  // ---- tests
  const isT = (p: string) => isTestPath(p);
  const tests = {
    changed: [...changed, ...renamed.filter((r) => r.changed).map((r) => r.to)].filter(isT).length,
    added: added.filter(isT).length,
    removed: removed.filter(isT).length,
    codeChanged: [...changed, ...added, ...renamed.filter((r) => r.changed).map((r) => r.to)].filter((p) => !isT(p))
      .length,
  };

  // ---- surprises
  const sur: Surprise[] = [];
  for (const b of introduced)
    sur.push({
      kind: 'broken',
      severity: 3,
      title:
        b.kind === 'method'
          ? 'a call to a method that does not exist'
          : b.kind === 'file'
            ? 'an import of a file that does not exist'
            : b.kind === 'member'
              ? 'a call to something the package does not have'
              : 'an import of a name that does not exist',
      where: `${b.path}:${b.line}`,
      detail: b.text,
    });
  const scan = [
    ...added.map((p) => [undefined, p] as const),
    ...changed.map((p) => [p, p] as const),
    ...renamed.filter((r) => r.changed).map((r) => [r.from, r.to] as const),
  ];
  for (const [bp, hp] of scan) {
    if (isT(hp)) continue;
    const node = codeFiles(head.g).find((f) => f.path === hp),
      lang = LANG_OF[node?.lang ?? ''];
    const ht = head.read(hp);
    if (!lang || ht === undefined) continue;
    const byKind = new Map<string, ReturnType<typeof risky>>();
    for (const r of risky(ht, bp ? (base.read(bp) ?? '') : '', lang))
      (byKind.get(r.rule.kind) ?? byKind.set(r.rule.kind, []).get(r.rule.kind)!).push(r);
    for (const rs of byKind.values()) {
      // one entry per kind and file: the first place, and how many more
      const r = rs[0];
      sur.push({
        kind: r.rule.kind,
        severity: r.rule.severity,
        title: r.rule.title,
        where: `${hp}:${r.line}`,
        detail: `${r.text}  (${r.rule.hint})${rs.length > 1 ? ` — and ${rs.length - 1} more like it in this file` : ''}`,
      });
    }
  }
  for (const p of [...hPk].filter((x) => !bPk.has(x)).sort())
    sur.push({
      kind: 'package',
      severity: 2,
      title: `new package: ${p}`,
      detail: 'a new outside dependency to review (licence, size, who maintains it)',
    });
  for (const f of folderNew.slice(0, 20))
    sur.push({
      kind: 'folder-dep',
      severity: 1,
      title: `${f.from}/ now depends on ${f.to}/`,
      detail: `a new link between folders, for example ${f.example}`,
    });
  for (const c of changedSyms.filter((s) => s.files >= 10).slice(0, 10))
    sur.push({
      kind: 'widely-used',
      severity: 2,
      title: `${c.name} was edited and ${c.files} files depend on it`,
      where: `${c.path}${c.line ? `:${c.line}` : ''}`,
      detail: 'a change to something many files rely on',
    });
  for (const r of removedSyms.filter((s) => s.users >= 3).slice(0, 10))
    sur.push({
      kind: 'removed-used',
      severity: 2,
      title: `${r.name} was removed, and it had ${r.users} users`,
      where: `${r.path}${r.line ? `:${r.line}` : ''}`,
      detail: 'check that nothing still needs it',
    });
  for (const e of endAdded.filter((x) => !x.called).slice(0, 10))
    sur.push({
      kind: 'endpoint',
      severity: 1,
      title: `new endpoint ${e.name} that nothing in the project calls`,
      where: e.handler,
      detail: 'fine if another service calls it; check that it is meant to be reachable',
    });
  if (tests.codeChanged > 0 && tests.changed + tests.added === 0)
    sur.push({
      kind: 'tests',
      severity: 1,
      title: `${tests.codeChanged} code file${tests.codeChanged === 1 ? '' : 's'} changed and no test file did`,
      detail: 'the change may be untested',
    });
  sur.sort(
    (a, b) => b.severity - a.severity || (a.where ?? '').localeCompare(b.where ?? '') || (a.title < b.title ? -1 : 1),
  );

  const filesChanged = added.length + removed.length + changed.length + renamed.length;
  const headline =
    filesChanged === 0 && !changedSyms.length
      ? 'No change to the structure of the code.'
      : `${filesChanged} file${filesChanged === 1 ? '' : 's'} changed (${added.length} new, ${removed.length} removed, ${changed.length + renamed.filter((r) => r.changed).length} edited${renamed.length ? `, ${renamed.length} renamed` : ''}), ${changedSyms.length} function${changedSyms.length === 1 ? '' : 's'}/classes edited, ${addedSyms.length} added, ${removedSyms.length} removed` +
        `${introduced.length ? `; ${introduced.length} broken import${introduced.length === 1 ? '' : 's'} or call${introduced.length === 1 ? '' : 's'} introduced` : ''}${sur.length ? `; ${sur.length} thing${sur.length === 1 ? '' : 's'} to look at` : ''}.`;

  return {
    files: { added, removed, changed, renamed },
    symbols: { added: addedSyms, removed: removedSyms, changed: changedSyms, becameUnused },
    endpoints: { added: endAdded, removed: endRemoved },
    deps: {
      added: depAdded,
      removed: depRemoved,
      folders: folderNew,
      packagesAdded: [...hPk].filter((x) => !bPk.has(x)).sort(),
      packagesRemoved: [...bPk].filter((x) => !hPk.has(x)).sort(),
    },
    broken: { introduced, fixed },
    tests,
    surprises: sur,
    summary: {
      headline,
      filesChanged,
      symbolsChanged: changedSyms.length + addedSyms.length + removedSyms.length,
      broken: introduced.length,
      surprises: sur.length,
    },
  };
}

// ───────────────────────────── ways to show it ─────────────────────────────

const cut = <T>(xs: T[], n = CAP) => ({ shown: xs.slice(0, n), more: Math.max(xs.length - n, 0) });
const where = (n: { path: string; line?: number }) => `${n.path}${n.line ? `:${n.line}` : ''}`;
const sev = (s: Surprise) => (s.severity === 3 ? '🔴' : s.severity === 2 ? '🟠' : '🔵');

export function renderText(r: DiffResult, meta: { base: string; head: string }): string {
  const o: string[] = [`Changes: ${meta.base} → ${meta.head}`, r.summary.headline, ''];
  const sec = (title: string, rows: string[], more = 0) => {
    if (rows.length) o.push(title, ...rows.map((x) => `  ${x}`), ...(more ? [`  … and ${more} more`] : []), '');
  };
  const s = cut(r.surprises);
  sec(
    `Things to look at (${r.surprises.length}):`,
    s.shown.map(
      (x) =>
        `${x.severity === 3 ? '[!!!]' : x.severity === 2 ? '[!!]' : '[!]'} ${x.title}${x.where ? `  ${x.where}` : ''}${x.detail ? `\n        ${x.detail}` : ''}`,
    ),
    s.more,
  );
  const ch = cut(r.symbols.changed);
  sec(
    `Functions and classes edited, most depended on first (${r.symbols.changed.length}):`,
    ch.shown.map(
      (x) =>
        `${x.name.padEnd(28)} ${where(x).padEnd(34)} used by ${x.users}, could affect ${x.files} file${x.files === 1 ? '' : 's'}${x.endpoints.length ? ` and ${x.endpoints.join(', ')}` : ''}`,
    ),
    ch.more,
  );
  const ad = cut(r.symbols.added);
  sec(
    `Added (${r.symbols.added.length}):`,
    ad.shown.map((x) => `${x.name.padEnd(28)} ${x.kind.padEnd(9)} ${where(x)}`),
    ad.more,
  );
  const rm = cut(r.symbols.removed);
  sec(
    `Removed (${r.symbols.removed.length}):`,
    rm.shown.map(
      (x) =>
        `${x.name.padEnd(28)} ${x.kind.padEnd(9)} ${where(x)}${x.users ? `   had ${x.users} user${x.users === 1 ? '' : 's'}` : ''}`,
    ),
    rm.more,
  );
  const bu = cut(r.symbols.becameUnused, 20);
  sec(
    `Now unused (they lost their last caller) (${r.symbols.becameUnused.length}):`,
    bu.shown.map((x) => `${x.name.padEnd(28)} ${where(x)}`),
    bu.more,
  );
  const fa = cut([
    ...r.files.added.map((p) => `new      ${p}`),
    ...r.files.removed.map((p) => `removed  ${p}`),
    ...r.files.renamed.map((x) => `renamed  ${x.from} → ${x.to}${x.changed ? ' (and edited)' : ''}`),
    ...r.files.changed.map((p) => `edited   ${p}`),
  ]);
  sec(`Files (${r.summary.filesChanged}):`, fa.shown, fa.more);
  sec(`API endpoints:`, [
    ...r.endpoints.added.map(
      (e) =>
        `new      ${e.name}${e.handler ? ` → ${e.handler}` : ''}${e.called ? '' : '   (nothing in the project calls it)'}`,
    ),
    ...r.endpoints.removed.map((e) => `removed  ${e}`),
  ]);
  const dp = cut(
    [
      ...r.deps.folders.map((f) => `folder ${f.from}/ now uses ${f.to}/   (${f.example})`),
      ...r.deps.packagesAdded.map((p) => `new package ${p}`),
      ...r.deps.packagesRemoved.map((p) => `no longer uses package ${p}`),
      ...r.deps.added.map((d) => `new      ${d.from} → ${d.to}`),
      ...r.deps.removed.map((d) => `gone     ${d.from} → ${d.to}`),
    ],
    40,
  );
  sec('Dependencies:', dp.shown, dp.more);
  if (r.broken.fixed)
    o.push(
      `This change also fixed ${r.broken.fixed} broken import${r.broken.fixed === 1 ? '' : 's'} or call${r.broken.fixed === 1 ? '' : 's'}.`,
      '',
    );
  o.push(
    `Tests: ${r.tests.changed} edited, ${r.tests.added} added, ${r.tests.removed} removed (${r.tests.codeChanged} code file${r.tests.codeChanged === 1 ? '' : 's'} changed).`,
  );
  o.push(
    '',
    '(Only direct references are seen: dynamic use, reflection and calls through interfaces are invisible. The "things to look at" are for a human to judge, not verdicts.)',
  );
  return o.join('\n').replace(/\n{3,}/g, '\n\n');
}

/** A comment for a pull request: the headline and the first table, with the long lists folded away. */
export function renderMarkdown(r: DiffResult, meta: { base: string; head: string }): string {
  const o: string[] = [
    `## 🗺️ CodeMap: what this change did`,
    '',
    `\`${meta.base}\` → \`${meta.head}\`: ${r.summary.headline}`,
    '',
  ];
  o.push(
    '| | |',
    '|---|---|',
    `| Files | ${r.files.added.length} new · ${r.files.removed.length} removed · ${r.files.changed.length + r.files.renamed.length} edited |`,
    `| Functions and classes | ${r.symbols.added.length} added · ${r.symbols.removed.length} removed · ${r.symbols.changed.length} edited |`,
    `| API endpoints | ${r.endpoints.added.length} new · ${r.endpoints.removed.length} removed |`,
    `| New dependencies | ${r.deps.packagesAdded.length} package${r.deps.packagesAdded.length === 1 ? '' : 's'} · ${r.deps.folders.length} folder link${r.deps.folders.length === 1 ? '' : 's'} |`,
    `| Broken by this change | ${r.broken.introduced.length} |`,
    '',
  );
  const fold = (title: string, rows: string[], more = 0) => {
    if (rows.length)
      o.push(
        `<details${title.startsWith('🔴') || title.startsWith('⚠️') ? ' open' : ''}><summary>${title}</summary>`,
        '',
        ...rows.map((x) => `- ${x}`),
        ...(more ? [`- … and ${more} more`] : []),
        '',
        '</details>',
        '',
      );
  };
  const s = cut(r.surprises, 25);
  fold(
    `⚠️ Things to look at (${r.surprises.length})`,
    s.shown.map(
      (x) => `${sev(x)} **${x.title}**${x.where ? ` \`${x.where}\`` : ''}${x.detail ? ` — ${x.detail}` : ''}`,
    ),
    s.more,
  );
  const ch = cut(r.symbols.changed, 25);
  fold(
    `💥 What the edits could break (${r.symbols.changed.length})`,
    ch.shown.map(
      (x) =>
        `\`${x.name}\` (\`${where(x)}\`): used by ${x.users}, could affect ${x.files} file${x.files === 1 ? '' : 's'}${x.endpoints.length ? ` and ${x.endpoints.map((e) => `\`${e}\``).join(', ')}` : ''}`,
    ),
    ch.more,
  );
  const ad = cut(r.symbols.added, 25);
  fold(
    `➕ Added (${r.symbols.added.length})`,
    ad.shown.map((x) => `\`${x.name}\` ${x.kind} in \`${where(x)}\``),
    ad.more,
  );
  const rm = cut(r.symbols.removed, 25);
  fold(
    `➖ Removed (${r.symbols.removed.length})`,
    rm.shown.map(
      (x) =>
        `\`${x.name}\` ${x.kind} from \`${where(x)}\`${x.users ? ` (had ${x.users} user${x.users === 1 ? '' : 's'})` : ''}`,
    ),
    rm.more,
  );
  fold('🌐 API endpoints', [
    ...r.endpoints.added.map((e) => `new \`${e.name}\`${e.handler ? ` → \`${e.handler}\`` : ''}`),
    ...r.endpoints.removed.map((e) => `removed \`${e}\``),
  ]);
  const fl = cut(
    [
      ...r.files.added.map((p) => `new \`${p}\``),
      ...r.files.removed.map((p) => `removed \`${p}\``),
      ...r.files.renamed.map((x) => `renamed \`${x.from}\` → \`${x.to}\``),
      ...r.files.changed.map((p) => `edited \`${p}\``),
    ],
    40,
  );
  fold(`📄 Files (${r.summary.filesChanged})`, fl.shown, fl.more);
  o.push(
    '<sub>Generated by CodeMap from the code itself (no AI). Only direct references are seen; the points above are for a human to judge.</sub>',
  );
  return o.join('\n');
}
