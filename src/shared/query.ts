import type { GEdge, GNode, Graph } from '../analyzer/types.js';

/**
 * Questions about a graph: who uses X, what breaks if X changes, how does A reach B.
 * Pure functions over graph.json (no file access), so the command line, the viewer and an MCP server can all use them.
 *
 * Base idea ("function-level callers"): a `uses` edge says "this FILE uses that symbol on these lines". Definitions know their
 * line ranges, so each such line is attributed to the innermost function/method/class that contains it. That turns file-level
 * links into "function A references function B".
 */
export type Confidence = 'exact' | 'heuristic';

export interface Ref {
  caller: string;
  callee: string;
  file: string;
  line: number;
  confidence: Confidence;
}

export interface QueryIndex {
  g: Graph;
  byId: Map<string, GNode>;
  symbolsOf: Map<string, GNode[]>; // file id -> its symbols
  callersOf: Map<string, Ref[]>; // symbol id -> who references it
  calleesOf: Map<string, Ref[]>; // caller (symbol or file id) -> what it references
  importersOf: Map<string, GEdge[]>; // file id -> imports edges pointing at it
  importsOf: Map<string, GEdge[]>; // file id -> imports edges leaving it
  handlerOf: Map<string, string>; // endpoint id -> handler symbol/file id
  clientsOf: Map<string, string[]>; // endpoint id -> client files calling it
  endpointsOfHandler: Map<string, string[]>;
}

const CALLER_KINDS = new Set(['function', 'method', 'class', 'struct', 'variable', 'const']);
const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => (m.get(k) ?? m.set(k, []).get(k)!).push(v);

export function buildIndex(g: Graph): QueryIndex {
  const byId = new Map(g.nodes.map((n) => [n.id, n]));
  const symbolsOf = new Map<string, GNode[]>();
  for (const n of g.nodes) if (n.kind === 'symbol' && n.path) push(symbolsOf, `file:${n.path}`, n);
  // innermost-first, so the first containing range is the tightest
  const ranges = new Map<string, GNode[]>();
  for (const [file, syms] of symbolsOf)
    ranges.set(
      file,
      syms
        .filter((s) => s.line !== undefined && s.endLine !== undefined && CALLER_KINDS.has(s.symKind ?? ''))
        .sort((a, b) => a.endLine! - a.line! - (b.endLine! - b.line!) || a.line! - b.line!),
    );
  const enclosing = (file: string, line: number) =>
    ranges.get(file)?.find((s) => s.line! <= line && line <= s.endLine!);

  const callersOf = new Map<string, Ref[]>(),
    calleesOf = new Map<string, Ref[]>();
  const importersOf = new Map<string, GEdge[]>(),
    importsOf = new Map<string, GEdge[]>();
  const handlerOf = new Map<string, string>(),
    clientsOf = new Map<string, string[]>(),
    endpointsOfHandler = new Map<string, string[]>();
  for (const e of g.edges) {
    if (e.kind === 'uses' && e.to.startsWith('sym:') && e.from.startsWith('file:')) {
      for (const line of e.lines?.length ? e.lines : [0]) {
        const caller = line ? (enclosing(e.from, line)?.id ?? e.from) : e.from; // no enclosing function: module-level code of the file
        if (caller === e.to) continue; // a function mentioning itself (recursion) isn't a caller of itself
        const ref: Ref = {
          caller,
          callee: e.to,
          file: e.from,
          line,
          confidence: e.guessLines ? (e.guessLines.includes(line) ? 'heuristic' : 'exact') : e.confidence,
        };
        push(callersOf, e.to, ref);
        push(calleesOf, caller, ref);
      }
    } else if (e.kind === 'imports' && e.from.startsWith('file:') && e.to.startsWith('file:')) {
      push(importersOf, e.to, e);
      push(importsOf, e.from, e);
    } else if (e.kind === 'handles') {
      handlerOf.set(e.from, e.to);
      push(endpointsOfHandler, e.to, e.from);
    } else if (e.kind === 'calls') push(clientsOf, e.to, e.from);
  }
  return { g, byId, symbolsOf, callersOf, calleesOf, importersOf, importsOf, handlerOf, clientsOf, endpointsOfHandler };
}

// ───────────────────────────── finding things by name ─────────────────────────────

/** Nodes matching what the user typed: an id, `path#name`, a symbol name, a file path or file name. Best matches first. */
export function find(ix: QueryIndex, text: string): GNode[] {
  const t = text.trim();
  if (!t) return [];
  const exactId = ix.byId.get(t) ?? ix.byId.get(`file:${t}`) ?? ix.byId.get(`sym:${t}`) ?? ix.byId.get(`api:${t}`);
  if (exactId) return [exactId];
  const nodes = ix.g.nodes.filter((n) => n.kind === 'symbol' || n.kind === 'file' || n.kind === 'endpoint');
  const tiers: GNode[][] = [
    nodes.filter((n) => n.kind === 'symbol' && n.name === t), // exact symbol name
    nodes.filter((n) => n.kind === 'file' && (n.path === t || n.path?.endsWith(`/${t}`))), // file path / file name
    nodes.filter((n) => n.kind === 'symbol' && n.name.endsWith(`.${t}`)), // a method by its short name
    nodes.filter((n) => n.kind === 'endpoint' && n.name === t),
  ];
  const hit = tiers.find((x) => x.length);
  return hit ? [...hit].sort((a, b) => (a.path ?? '').localeCompare(b.path ?? '') || a.id.localeCompare(b.id)) : [];
}

export const describe = (n: GNode) =>
  n.kind === 'symbol'
    ? `${n.name} (${n.symKind}, ${n.path}:${n.line})`
    : n.kind === 'file'
      ? `${n.path}`
      : n.kind === 'endpoint'
        ? n.name
        : n.name;

/** For a file the "things inside it": the file itself and every symbol it defines. */
const members = (ix: QueryIndex, id: string): string[] =>
  id.startsWith('file:') ? [id, ...(ix.symbolsOf.get(id) ?? []).map((s) => s.id)] : [id];

// ───────────────────────────── who uses X ─────────────────────────────

export interface UserOf {
  id: string;
  name: string;
  path?: string;
  line: number;
  confidence: Confidence;
  kind: 'calls' | 'imports';
}

/** Direct users. For a symbol: the functions (or files, for module-level code) that reference it. For a file: also the files that import it. */
export function whoUses(ix: QueryIndex, targetId: string): UserOf[] {
  const out: UserOf[] = [];
  const seen = new Set<string>();
  const add = (u: UserOf) => {
    const k = `${u.id}|${u.line}|${u.kind}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push(u);
    }
  };
  for (const m of members(ix, targetId))
    for (const r of ix.callersOf.get(m) ?? []) {
      if (targetId.startsWith('file:') && r.file === targetId) continue; // references from inside the same file are not "users" of the file
      const n = ix.byId.get(r.caller);
      add({
        id: r.caller,
        name: n?.name ?? r.caller,
        path: n?.path,
        line: r.line,
        confidence: r.confidence,
        kind: 'calls',
      });
    }
  if (targetId.startsWith('file:'))
    for (const e of ix.importersOf.get(targetId) ?? []) {
      const n = ix.byId.get(e.from);
      add({
        id: e.from,
        name: n?.name ?? e.from,
        path: n?.path,
        line: e.lines?.[0] ?? 0,
        confidence: e.confidence,
        kind: 'imports',
      });
    }
  return out.sort(
    (a, b) => (a.path ?? '').localeCompare(b.path ?? '') || a.line - b.line || a.name.localeCompare(b.name),
  );
}

// ───────────────────────────── what breaks if I change X ─────────────────────────────

export interface Affected {
  id: string;
  name: string;
  path?: string;
  line?: number;
  depth: number;
  via: string;
  viaId: string;
  confidence: Confidence;
} // via: the name of what it reaches through; viaId: its id (the parent in the tree of dependants)
export interface Blast {
  target: string;
  layers: Affected[][]; // layers[0] = direct users, layers[1] = users of those, ...
  files: string[]; // files containing anything affected
  endpoints: { id: string; name: string; confidence: Confidence }[]; // routes whose handler is affected
  clients: string[]; // files that call those routes
  truncated: boolean; // stopped at maxDepth with more to find
}

/**
 * Everything that depends on the target, transitively. A path is "heuristic" if any link on it is. Module-level uses (code
 * outside any function) end that branch: the file is affected "at import time", and we don't guess who imports it further.
 */
export function blastRadius(ix: QueryIndex, targetId: string, maxDepth = 10): Blast {
  const seen = new Set<string>(members(ix, targetId));
  const level: Affected[][] = [];
  let frontier: { id: string; conf: Confidence }[] = [...seen].map((id) => ({ id, conf: 'exact' as Confidence }));
  let truncated = false;
  for (let depth = 1; frontier.length; depth++) {
    if (depth > maxDepth) {
      truncated = true;
      break;
    }
    const next: { id: string; conf: Confidence }[] = [],
      layer: Affected[] = [];
    for (const f of frontier)
      for (const r of ix.callersOf.get(f.id) ?? []) {
        if (seen.has(r.caller)) continue;
        seen.add(r.caller);
        const n = ix.byId.get(r.caller);
        const conf: Confidence = f.conf === 'heuristic' || r.confidence === 'heuristic' ? 'heuristic' : 'exact';
        layer.push({
          id: r.caller,
          name: n?.name ?? r.caller,
          path: n?.path,
          line: r.line || undefined,
          depth,
          via: ix.byId.get(f.id)?.name ?? f.id,
          viaId: f.id,
          confidence: conf,
        });
        if (r.caller.startsWith('sym:')) next.push({ id: r.caller, conf }); // keep going through functions; a file ends the branch
      }
    // importing a file is a dependency too (one hop only: who imports the target's file)
    if (depth === 1 && targetId.startsWith('file:'))
      for (const e of ix.importersOf.get(targetId) ?? []) {
        if (seen.has(e.from)) continue;
        seen.add(e.from);
        const n = ix.byId.get(e.from);
        layer.push({
          id: e.from,
          name: n?.name ?? e.from,
          path: n?.path,
          line: e.lines?.[0],
          depth,
          via: ix.byId.get(targetId)?.name ?? targetId,
          viaId: targetId,
          confidence: e.confidence,
        });
      }
    if (layer.length)
      level.push(layer.sort((a, b) => (a.path ?? '').localeCompare(b.path ?? '') || (a.line ?? 0) - (b.line ?? 0)));
    frontier = next;
  }
  const affected = [...seen];
  const files = new Set<string>();
  for (const id of affected) {
    const n = ix.byId.get(id);
    if (n?.path) files.add(n.path);
  }
  const lit = new Set(affected);
  const endpoints: Blast['endpoints'] = [];
  for (const [ep, handler] of ix.handlerOf) {
    const h = ix.byId.get(handler);
    const viaSymbol = lit.has(handler);
    const viaFile =
      handler.startsWith('file:') &&
      h?.path &&
      [...lit].some((id) => id.startsWith('sym:') && ix.byId.get(id)?.path === h.path); // an inline handler lives in the file
    if (viaSymbol || viaFile)
      endpoints.push({ id: ep, name: ix.byId.get(ep)?.name ?? ep, confidence: viaSymbol ? 'exact' : 'heuristic' });
  }
  endpoints.sort((a, b) => a.name.localeCompare(b.name));
  const clients = [...new Set(endpoints.flatMap((e) => ix.clientsOf.get(e.id) ?? []))]
    .map((id) => ix.byId.get(id)?.path ?? id)
    .sort();
  return { target: targetId, layers: level, files: [...files].sort(), endpoints, clients, truncated };
}

// ───────────────────────────── how does A reach B ─────────────────────────────

export interface Step {
  from: string;
  to: string;
  kind: 'calls' | 'imports';
  line?: number;
  confidence: Confidence;
}
export interface PathResult {
  found: boolean;
  steps: Step[];
  reverse?: Step[];
}

/** Shortest chain of "depends on" links from A to B (functions referencing functions, files importing files). */
export function pathBetween(ix: QueryIndex, fromId: string, toId: string): PathResult {
  const forward = shortest(ix, fromId, toId);
  if (forward) return { found: true, steps: forward };
  const back = shortest(ix, toId, fromId);
  return { found: false, steps: [], reverse: back ?? undefined };
}

function shortest(ix: QueryIndex, fromId: string, toId: string): Step[] | null {
  const goal = new Set(members(ix, toId));
  const prev = new Map<string, Step>();
  const queue: string[] = [];
  for (const s of members(ix, fromId)) {
    prev.set(s, undefined as unknown as Step);
    queue.push(s);
  }
  const sources = new Set(queue);
  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i];
    if (goal.has(cur) && !sources.has(cur)) return rebuild(prev, cur);
    const out: Step[] = (ix.calleesOf.get(cur) ?? []).map((r) => ({
      from: cur,
      to: r.callee,
      kind: 'calls' as const,
      line: r.line || undefined,
      confidence: r.confidence,
    }));
    if (cur.startsWith('file:'))
      for (const e of ix.importsOf.get(cur) ?? [])
        out.push({ from: cur, to: e.to, kind: 'imports', line: e.lines?.[0], confidence: e.confidence });
    for (const st of out)
      if (!prev.has(st.to)) {
        prev.set(st.to, st);
        queue.push(st.to);
        if (goal.has(st.to)) return rebuild(prev, st.to);
      }
  }
  return null;
}
function rebuild(prev: Map<string, Step>, end: string): Step[] {
  const steps: Step[] = [];
  for (let at = end, st = prev.get(at); st; at = st.from, st = prev.get(at)) steps.unshift(st);
  return steps;
}

// ───────────────────────────── what's dead ─────────────────────────────

export interface DeadItem {
  id: string;
  name: string;
  path?: string;
  line?: number;
  kind: string;
}
export interface Dead {
  files: DeadItem[]; // code files nothing imports or uses
  symbols: DeadItem[]; // functions / classes / types nothing references (in files that are otherwise alive)
  endpoints: DeadItem[]; // routes no client in the project calls
  skipped: { tests: number; entryFiles: number };
}

const CODE_LANGS = new Set(['python', 'go', 'javascript', 'typescript', 'tsx']);
export const isTestPath = (p: string) =>
  /(^|\/)(tests?|__tests__|spec|e2e)\//i.test(p) ||
  /\.(test|spec)\.[cm]?[jt]sx?$/.test(p) ||
  /_test\.(go|py)$/.test(p) ||
  /(^|\/)(test_[^/]*\.py|conftest\.py)$/.test(p);
const isEntryPath = (p: string) =>
  /(^|\/)(main|index|app|server|cli|__main__|__init__|setup|manage|wsgi|asgi)\.(py|go|[cm]?[jt]sx?)$/.test(p) ||
  /\.config\.[cm]?[jt]s$/.test(p) ||
  /\.d\.ts$/.test(p);
const DEAD_SYMS = new Set(['function', 'class', 'struct', 'interface', 'type', 'enum']);

/**
 * What nothing seems to use. Conservative on purpose: tests, entry points (main, index, __init__…) and methods are left out,
 * because they are reached by something outside the code (a runner, an interface, reflection). Dynamic use stays invisible.
 */
export function deadCode(ix: QueryIndex): Dead {
  const files: DeadItem[] = [],
    symbols: DeadItem[] = [],
    endpoints: DeadItem[] = [];
  const skipped = { tests: 0, entryFiles: 0 };
  const deadFiles = new Set<string>();
  const item = (n: GNode): DeadItem => ({
    id: n.id,
    name: n.name,
    path: n.path,
    line: n.line,
    kind: n.symKind ?? n.kind,
  });
  const byPath = (a: DeadItem, b: DeadItem) =>
    (a.path ?? '').localeCompare(b.path ?? '') || (a.line ?? 0) - (b.line ?? 0) || a.name.localeCompare(b.name);

  for (const f of ix.g.nodes) {
    if (f.kind !== 'file' || !f.lang || !CODE_LANGS.has(f.lang) || !f.path) continue;
    if (isTestPath(f.path)) {
      skipped.tests++;
      continue;
    }
    const syms = ix.symbolsOf.get(f.id) ?? [];
    if (isEntryPath(f.path) || syms.some((s) => s.name === 'main' && s.symKind === 'function')) {
      skipped.entryFiles++;
      continue;
    }
    const imported = (ix.importersOf.get(f.id) ?? []).length > 0;
    const usedFromOutside = syms.some((s) => (ix.callersOf.get(s.id) ?? []).some((r) => r.file !== f.id));
    const serves = syms.some((s) => ix.endpointsOfHandler.has(s.id)) || ix.endpointsOfHandler.has(f.id);
    if (!imported && !usedFromOutside && !serves) {
      files.push(item(f));
      deadFiles.add(f.id);
    }
  }
  for (const s of ix.g.nodes) {
    if (s.kind !== 'symbol' || !s.path || !DEAD_SYMS.has(s.symKind ?? '')) continue;
    const fid = `file:${s.path}`;
    if (deadFiles.has(fid) || isTestPath(s.path)) continue;
    if (/^(main|init)$|^__.*__$|^(Test|Benchmark|Example)[A-Z_]/.test(s.name)) continue;
    if ((ix.callersOf.get(s.id) ?? []).length || ix.endpointsOfHandler.has(s.id)) continue;
    symbols.push(item(s));
  }
  for (const e of ix.g.nodes) {
    if (e.kind !== 'endpoint' || (ix.clientsOf.get(e.id) ?? []).length) continue;
    const hp = ix.byId.get(ix.handlerOf.get(e.id) ?? '')?.path ?? e.path;
    if (hp && isTestPath(hp)) continue; // a route that only exists in tests / fixtures
    endpoints.push(item(e));
  }
  return { files: files.sort(byPath), symbols: symbols.sort(byPath), endpoints: endpoints.sort(byPath), skipped };
}

// ───────────────────────────── things that are used but not there ─────────────────────────────

export interface MissingItem {
  file: string;
  path: string;
  line: number;
  spec: string;
  name?: string;
  target?: string;
  suggest?: string;
  owner?: string;
}
export interface Missing {
  names: MissingItem[]; // imported from a project file that does not define the name
  files: MissingItem[]; // imported from a file that does not exist
  methods: MissingItem[]; // self.x() / this.x() where the class (and what it inherits, in the project) has no x
  members: MissingItem[]; // Go: pkg.X where the project package has no X
}

/** Does a relative import climb out of the folder CodeMap was pointed at? Then the file may well exist: we just cannot see it. */
function leavesProject(fromPath: string, spec: string): boolean {
  const stack = fromPath.split('/').slice(0, -1);
  for (const s of spec.split('/')) {
    if (s === '..') {
      if (!stack.length) return true;
      stack.pop();
    } else if (s !== '.' && s !== '') stack.push(s);
  }
  return false;
}

const RUNTIME_MODULE = /(^|\.)six\.moves(\.|$)/; // modules that only exist while the program runs
const ASSET_SPEC =
  /\.(css|scss|sass|less|json|svg|png|jpe?g|gif|webp|ico|woff2?|ttf|eot|mp[34]|webm|txt|md|html|wasm|node|vue|svelte)$/i;

/**
 * Imports that cannot work. Conservative: a name only counts as missing when it appears nowhere in the file it is imported from;
 * a file only counts as missing when the import is a project-relative path to code. Generated files (not committed) and
 * path aliases from a config file can still show up: the list is for checking, not proof.
 */
export const missingCount = (m: Missing) => m.names.length + m.files.length + m.methods.length + m.members.length;
export function missingThings(ix: QueryIndex): Missing {
  const names: MissingItem[] = [],
    files: MissingItem[] = [],
    methods: MissingItem[] = [],
    members: MissingItem[] = [];
  for (const f of ix.g.nodes) {
    if (f.kind !== 'file' || !f.path || !f.raw) continue;
    for (const m of f.raw.missingRefs ?? [])
      (m.kind === 'method' ? methods : members).push({
        file: f.id,
        path: f.path,
        line: m.line,
        spec: m.in ?? '',
        name: m.name,
        owner: m.owner,
        target: m.in,
        suggest: m.suggest,
      });
    for (const i of f.raw.imports) {
      for (const m of i.missing ?? [])
        names.push({
          file: f.id,
          path: f.path,
          line: i.line,
          spec: i.spec,
          name: m.name,
          target: m.in,
          suggest: m.suggest,
        });
      const relative = i.spec.startsWith('.') && !i.guarded;
      if (i.unresolved && relative && /^\.+$/.test(i.spec)) {
        for (const n of i.names.filter((x) => x !== '*'))
          names.push({ file: f.id, path: f.path, line: i.line, spec: i.spec, name: n });
      } // `from . import x`: x is neither a name nor a module of that package
      else if (
        i.unresolved &&
        relative &&
        !ASSET_SPEC.test(i.spec) &&
        !RUNTIME_MODULE.test(i.spec) &&
        !leavesProject(f.path, i.spec)
      )
        files.push({ file: f.id, path: f.path, line: i.line, spec: i.spec });
    }
  }
  const order = (a: MissingItem, b: MissingItem) =>
    a.path.localeCompare(b.path) || a.line - b.line || (a.name ?? '').localeCompare(b.name ?? '');
  return {
    names: names.sort(order),
    files: files.sort(order),
    methods: methods.sort(order),
    members: members.sort(order),
  };
}
