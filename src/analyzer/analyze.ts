import { posix } from 'node:path';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve as absPath, basename } from 'node:path';
import { walk, langOf, readText } from './walk.js';
import { getParser } from './parser.js';
import { makeResolver } from './resolve.js';
import { extractJs } from './langs/js.js';
import { extractPy } from './langs/py.js';
import { extractGo } from './langs/go.js';
import { extractHtml, extractCss } from './langs/web.js';
import { extractApiJs } from './langs/api-js.js';
import { extractApiPy } from './langs/api-py.js';
import { extractApiGo } from './langs/api-go.js';
import { matchPaths, methodsCompatible, normalizePath } from './langs/api-util.js';
import type { GraphStats, FileFacts, GEdge, GNode, Graph, Lang, RawCall, RawDebug, RawImport, RawMount, RawRoute } from './types.js';

const dirId = (p: string) => `dir:${p || '.'}`;
const fileId = (p: string) => `file:${p}`;
const symId = (p: string, n: string) => `sym:${p}#${n}`;
const extId = (n: string) => `ext:${n}`;
const apiId = (method: string, path: string) => `api:${method} ${path}`;
const isTestFile = (p: string) => /(^|\/)(tests?|__tests__|testdata)\/|\.(test|spec)\.[jt]sx?$|_test\.go$|(^|\/)test_[^/]*\.py$|_test\.py$/.test(p);

async function extract(lang: Lang, text: string, members: boolean): Promise<FileFacts> {
  const parser = await getParser(lang);
  const tree = parser.parse(text);
  const root = tree.rootNode;
  const facts =
    lang === 'python' ? extractPy(root, members) :
    lang === 'go' ? extractGo(root, members) :
    lang === 'html' ? extractHtml(root) :
    lang === 'css' ? extractCss(root) :
    extractJs(root, members);
  const api: { routes: RawRoute[]; calls: RawCall[]; mounts?: RawMount[]; ownerPrefix?: Record<string, string> } | undefined =
    lang === 'python' ? extractApiPy(root) :
    lang === 'go' ? extractApiGo(root) :
    lang === 'javascript' || lang === 'typescript' || lang === 'tsx' ? extractApiJs(root) : undefined;
  if (api) {
    facts.routes = api.routes; facts.calls = api.calls;
    facts.mounts = api.mounts; facts.ownerPrefix = api.ownerPrefix;
  }
  tree.delete();
  return facts;
}

export interface Options {
  ignore?: string[];            // directory names to skip anywhere
  patterns?: string[];          // gitignore-style patterns relative to the project root
  respectGitignore?: boolean;   // default true
  maxFileKB?: number;           // default 1000
  /** Per-file results keyed by path; reused when size + mtime are unchanged. Pass the same Map across calls (the server does). */
  cache?: Map<string, CachedFile>;
}

export interface CachedFile { size: number; mtimeMs: number; maxBytes: number; loc?: number; facts?: FileFacts }

/** Optional <project>/codemap.config.json: { "ignore": ["generated/", "*.pb.go"], "respectGitignore": true, "maxFileKB": 1000 } */
function loadConfig(root: string): Options {
  const p = `${root}/codemap.config.json`;
  if (!existsSync(p)) return {};
  try {
    const j = JSON.parse(readFileSync(p, 'utf8'));
    return { patterns: Array.isArray(j.ignore) ? j.ignore : undefined, respectGitignore: j.respectGitignore, maxFileKB: j.maxFileKB };
  } catch (e) { throw new Error(`codemap.config.json is not valid JSON: ${(e as Error).message}`); }
}

const PROFILE = !!process.env.CODEMAP_PROFILE;
const lap = (() => { let t = Date.now(); return (label: string) => { if (PROFILE) { console.error(`  [profile] ${label}: ${Date.now() - t}ms`); } t = Date.now(); }; })();

export async function analyze(rootArg: string, opts: Options = {}): Promise<Graph> {
  const root = absPath(rootArg);
  const cfg = loadConfig(root);
  const merged: Options = {
    ignore: opts.ignore, patterns: [...(cfg.patterns ?? []), ...(opts.patterns ?? [])],
    respectGitignore: opts.respectGitignore ?? cfg.respectGitignore, maxFileKB: opts.maxFileKB ?? cfg.maxFileKB, cache: opts.cache,
  };
  const { dirs, files, skipped } = walk(root, { extraIgnore: merged.ignore, patterns: merged.patterns, respectGitignore: merged.respectGitignore });
  lap('walk');
  const maxBytes = (merged.maxFileKB ?? 1000) * 1024;
  let tooBig = 0, parsed = 0, cacheHits = 0;
  const resolver = makeResolver(root, files);

  const nodes = new Map<string, GNode>();
  const edges = new Map<string, GEdge>();
  const addNode = (n: GNode) => { if (!nodes.has(n.id)) nodes.set(n.id, n); };
  const addEdge = (e: GEdge, line?: number) => {
    const key = `${e.kind}|${e.from}|${e.to}`;
    const cur = edges.get(key);
    if (!cur) { edges.set(key, { ...e, names: e.names ? [...new Set(e.names)] : undefined, lines: line ? [line] : [] }); return; }
    if (e.names) cur.names = [...new Set([...(cur.names ?? []), ...e.names])];
    if (line && !cur.lines!.includes(line)) cur.lines!.push(line);
    if (e.confidence === 'heuristic') cur.confidence = 'heuristic';
  };

  // ---- tree ----------------------------------------------------------------------------------
  addNode({ id: dirId(''), kind: 'dir', name: basename(root), path: '' });
  for (const d of dirs) {
    addNode({ id: dirId(d), kind: 'dir', name: posix.basename(d), path: d });
    addEdge({ from: dirId(posix.dirname(d) === '.' ? '' : posix.dirname(d)), to: dirId(d), kind: 'contains', confidence: 'exact' });
  }
  const filesByDir = new Map<string, string[]>();
  for (const x of files) { const d = posix.dirname(x); (filesByDir.get(d) ?? filesByDir.set(d, []).get(d)!).push(x); }
  const facts = new Map<string, FileFacts>();
  for (const f of files) {
    const lang = langOf(f);
    let loc: number | undefined, fx: FileFacts | undefined;
    if (lang) {
      const st = statSync(`${root}/${f}`);
      const hit = merged.cache?.get(f);
      if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs && hit.maxBytes === maxBytes) { loc = hit.loc; fx = hit.facts; cacheHits++; }
      else {
        const text = readText(root, f, maxBytes);
        if (text !== undefined) { loc = text.split('\n').length; fx = await extract(lang, text, !isTestFile(f)); parsed++; }
        merged.cache?.set(f, { size: st.size, mtimeMs: st.mtimeMs, maxBytes, loc, facts: fx });
      }
      if (!fx) tooBig++;
    }
    addNode({ id: fileId(f), kind: 'file', name: posix.basename(f), path: f, lang, loc });
    const parent = posix.dirname(f) === '.' ? '' : posix.dirname(f);
    addEdge({ from: dirId(parent), to: fileId(f), kind: 'contains', confidence: 'exact' });
    if (!lang || !fx) continue;
    facts.set(f, fx);
    for (const d of fx.defs) {
      addNode({ id: symId(f, d.name), kind: 'symbol', name: d.name, path: f, symKind: d.symKind, line: d.line, endLine: d.endLine, exported: d.exported });
      addEdge({ from: fileId(f), to: symId(f, d.name), kind: 'contains', confidence: 'exact' });
    }
  }

  lap(`read+parse+extract (${parsed} parsed, ${cacheHits} from cache)`);
  // ---- relationships ---------------------------------------------------------------------------
  /** Find where `name` is defined, starting at `file`, following re-exports (export ... from / import-then-export). */
  const findDef = (file: string, name: string, seen = new Set<string>(), depth = 0): { id: string; heuristic: boolean } | undefined => {
    if (seen.has(file) || depth > 6) return;
    seen.add(file);
    if (nodes.has(symId(file, name))) return { id: symId(file, name), heuristic: depth > 0 };
    const fx = facts.get(file); const lang = langOf(file);
    if (!fx || !lang) return;
    for (const imp of fx.imports) {
      if (!imp.names.includes(name) && !imp.names.includes('*')) continue;
      const r = resolver.resolve(file, lang, imp.spec, imp.names);
      for (const t of r.files) {
        const hit = findDef(t, name, seen, depth + 1);
        if (hit) return { id: hit.id, heuristic: hit.heuristic || imp.names.includes('*') };
      }
    }
  };

  // Go: package dir -> (exported-or-not name -> defining file). Methods are excluded: pkg.Name can't call a method.
  const goDefCache = new Map<string, Map<string, string>>();
  const goDefs = (dir: string | undefined, pkgFiles: string[]) => {
    const key = dir ?? '';
    let m = goDefCache.get(key);
    if (!m) {
      m = new Map();
      for (const pf of pkgFiles) for (const d of facts.get(pf)?.defs ?? []) if (d.symKind !== 'method' && !m.has(d.name)) m.set(d.name, pf);
      goDefCache.set(key, m);
    }
    return m;
  };

  for (const [f, fx] of facts) {
    const lang = langOf(f)!;
    const from = fileId(f);
    const dbgImports: RawDebug['imports'] = [];
    const usesByAlias = new Map<string, FileFacts['uses']>();                     // group once instead of filtering per import
    for (const u of fx.uses) (usesByAlias.get(u.alias) ?? usesByAlias.set(u.alias, []).get(u.alias)!).push(u);

    for (const imp of fx.imports) {
      const r = resolver.resolve(f, lang, imp.spec, imp.names);
      dbgImports.push({
        spec: imp.spec, names: imp.names, line: imp.line, usage: imp.usage, resolved: r.files, dir: r.dir,
        external: r.external?.name, stdlib: r.external?.stdlib,
        unresolved: !r.files.length && r.dir === undefined && !r.external || undefined,
      });

      if (lang === 'go') {
        // Go imports a package; link to the files that define the names actually used (alias.Name).
        const pkgName = imp.alias ?? facts.get(r.files[0] ?? '')?.pkg ?? imp.spec.split('/').pop();
        const mine = (usesByAlias.get(pkgName ?? '') ?? []);
        const defs = goDefs(r.dir, r.files);
        let linked = false;
        for (const u of mine) {
          const t = defs.get(u.name);                       // O(1): which file of the package defines it
          if (!t) continue;
          addEdge({ from, to: fileId(t), kind: 'imports', confidence: 'exact', names: [u.name] }, imp.line);
          addEdge({ from, to: symId(t, u.name), kind: 'uses', confidence: 'exact', names: [u.name] }, u.line);
          linked = true;
        }
        if (!linked && r.dir !== undefined) addEdge({ from, to: dirId(r.dir), kind: 'imports', confidence: 'exact' }, imp.line);
      } else {
        for (const t of r.files) {
          addEdge({ from, to: fileId(t), kind: 'imports', confidence: 'exact', names: imp.names.filter(n => n !== '*') }, imp.line);
          for (const n of imp.names) {
            if (n === '*' || n === 'default') continue;
            const hit = findDef(t, n);
            // usage sites when we have them (JS/Python), otherwise the import line
            if (hit) for (const l of imp.usage?.[n] ?? [imp.line])
              addEdge({ from, to: hit.id, kind: 'uses', confidence: hit.heuristic ? 'heuristic' : 'exact', names: [n] }, l);
          }
        }
      }

      if (r.external && !r.files.length) {
        const id = extId(r.external.name);
        addNode({ id, kind: 'external', name: r.external.name, symKind: r.external.stdlib ? 'stdlib' : 'package' });
        addEdge({ from, to: id, kind: 'imports', confidence: 'exact', names: imp.names.filter(n => n !== '*') }, imp.line);
      }
    }
    const fnode = nodes.get(from)!;
    fnode.raw = { imports: dbgImports, routes: [], calls: fx.calls ?? [], mounts: [] };
  }

  // ---- member / method calls ------------------------------------------------------------------
  //   exact:     lib.helper()  (module alias / namespace import),  Widget.make()  (static member of an imported class),
  //              svc.helper()  (python `from pkg import svc`)
  //   heuristic: w.run() where  w = new Widget() / w = Service() / `var c pkg.Client` / `func f(s *Server)`  (variable type read from the code)
  const goMethodCache = new Map<string, Map<string, string>>();
  const goMethods = (dir: string, pkgFiles: string[]) => {
    let m = goMethodCache.get(dir);
    if (!m) {
      m = new Map();
      for (const pf of pkgFiles) for (const d of facts.get(pf)?.defs ?? []) if (d.symKind === 'method' && !m.has(d.name)) m.set(d.name, pf);
      goMethodCache.set(dir, m);
    }
    return m;
  };
  for (const [f, fx] of facts) {
    if (!fx.members?.length) continue;
    const lang = langOf(f)!;
    const resolved = new Map<RawImport, ReturnType<typeof resolver.resolve>>();            // resolve each import once per file, not once per member
    const res = (imp: RawImport) => resolved.get(imp) ?? resolved.set(imp, resolver.resolve(f, lang, imp.spec, imp.names)).get(imp)!;
    let goPkgs: Map<string, RawImport> | undefined;                                          // Go: package name -> its import
    const goImportFor = (pkg: string) => (goPkgs ??= new Map(fx.imports.map(i => [i.alias ?? facts.get(res(i).files[0] ?? '')?.pkg ?? i.spec.split('/').pop()!, i] as const))).get(pkg);
    const binds = new Map<string, { imp: RawImport; name: string }>();               // local name -> the import that binds it
    for (const imp of fx.imports)
      if (imp.locals && imp.locals.length === imp.names.length) imp.names.forEach((nm, i) => { if (imp.locals![i]) binds.set(imp.locals![i], { imp, name: nm }); });
    const instOf = new Map((fx.instances ?? []).map(i => [i.v, i]));
    const emit = (to: string, line: number, member: string, exact: boolean) =>
      addEdge({ from: fileId(f), to, kind: 'uses', confidence: exact ? 'exact' : 'heuristic', names: [member] }, line);

    for (const m of fx.members) {
      const b = binds.get(m.ident);
      if (b) {                                                                    // ---- exact: member of an imported module / class
        for (const t of res(b.imp).files) {
          const isPyModule = lang === 'python' && (posix.basename(t, '.py') === b.name || (posix.basename(t) === '__init__.py' && posix.basename(posix.dirname(t)) === b.name));
          if (b.name === '*' || isPyModule) {
            const hit = findDef(t, m.member);
            if (hit) emit(hit.id, m.line, m.member, !hit.heuristic);
          } else {
            const cls = findDef(t, b.name);
            if (cls && nodes.get(cls.id)?.symKind === 'class' && nodes.has(`${cls.id}.${m.member}`)) emit(`${cls.id}.${m.member}`, m.line, m.member, !cls.heuristic);
          }
        }
        continue;
      }
      const inst = instOf.get(m.ident);
      if (!inst) continue;
      if (lang === 'go') {                                                        // ---- heuristic: typed variable, Go
        const want = `${inst.cls}.${m.member}`;
        if (inst.pkg) {
          const imp = goImportFor(inst.pkg);
          if (!imp) continue;
          const r = res(imp);
          const file = goMethods(r.dir ?? '', r.files).get(want);
          if (file) emit(symId(file, want), m.line, m.member, false);
        } else {                                                                  // type from the same package, another file
          const dir = posix.dirname(f);
          const file = goMethods(`${dir}\u0000pkg`, (filesByDir.get(dir) ?? []).filter(x => langOf(x) === 'go')).get(want);   // indexed once per package dir
          if (file && file !== f) emit(symId(file, want), m.line, m.member, false);
        }
      } else {                                                                    // ---- heuristic: typed variable, JS/TS + Python
        const cb = binds.get(inst.cls);
        if (!cb || cb.name === 'default' || cb.name === '*') continue;            // local class (same file) or an import we can't name
        for (const t of res(cb.imp).files) {
          const cls = findDef(t, cb.name);
          if (cls && nodes.get(cls.id)?.symKind === 'class' && nodes.has(`${cls.id}.${m.member}`)) emit(`${cls.id}.${m.member}`, m.line, m.member, false);
        }
      }
    }
  }

  // ---- same-file references (JS/TS/Python from the syntax tree): `foo()` calling a function defined in the same file ----
  for (const [f, fx] of facts) {
    for (const [name, lines] of Object.entries(fx.selfRefs ?? {})) {
      if (!nodes.has(symId(f, name))) continue;
      for (const l of lines) addEdge({ from: fileId(f), to: symId(f, name), kind: 'uses', confidence: 'exact', sameFile: true, names: [name] }, l);
    }
  }

  // ---- Go: references to other files of the SAME package (no import involved) ---------------------
  // A package-level func/type/var/const used by name in a sibling file. Exact unless the file also declares that name
  // locally (parameter, `:=`, `var`) or several files of the package define it (build-tag variants): then heuristic.
  const pkgDefCache = new Map<string, { defs: Map<string, string>; dup: Set<string> }>();
  const pkgDefs = (dir: string, pkg: string | undefined) => {
    const key = `${dir}\u0000${pkg}`;
    let r = pkgDefCache.get(key);
    if (!r) {
      r = { defs: new Map(), dup: new Set() };
      for (const pf of filesByDir.get(dir) ?? []) {
        if (langOf(pf) !== 'go' || isTestFile(pf)) continue;
        const pfx = facts.get(pf);
        if (!pfx || pfx.pkg !== pkg) continue;                                      // another package in the same directory
        for (const d of pfx.defs) if (d.symKind !== 'method') (r.defs.has(d.name) ? r.dup.add(d.name) : r.defs.set(d.name, pf));
      }
      pkgDefCache.set(key, r);
    }
    return r;
  };
  for (const [f, fx] of facts) {
    if (!fx.goIdents) continue;
    const { defs, dup } = pkgDefs(posix.dirname(f), fx.pkg);
    const own = new Set(fx.defs.map(d => d.name)), local = new Set(fx.goLocal);
    for (const [name, lines] of Object.entries(fx.goIdents)) {
      const t = defs.get(name);
      if (own.has(name)) {                                                         // defined right here: a same-file reference
        const def = fx.defs.find(d => d.name === name && d.symKind !== 'method');
        const ls = lines.filter(l => l !== def?.line);                              // not the `func name(` line itself
        if (def && ls.length) for (const l of ls) addEdge({ from: fileId(f), to: symId(f, name), kind: 'uses', confidence: local.has(name) ? 'heuristic' : 'exact', sameFile: true, names: [name] }, l);
        continue;
      }
      if (!t || t === f) continue;
      const confidence = local.has(name) || dup.has(name) ? 'heuristic' : 'exact';
      for (const l of lines) addEdge({ from: fileId(f), to: symId(t, name), kind: 'uses', confidence, samePkg: true, names: [name] }, l);
      addEdge({ from: fileId(f), to: fileId(t), kind: 'imports', confidence, samePkg: true, names: [name] }, lines[0]);
    }
  }

  lap('imports/uses edges');
  // ---- HTML class=/id= -> CSS selector definitions (in stylesheets the page links, incl. nested @import) ----
  const cssReach = (file: string, seen = new Set<string>()): string[] => {
    if (seen.has(file)) return [];
    seen.add(file);
    const out: string[] = [];
    for (const imp of facts.get(file)?.imports ?? [])
      for (const t of resolver.resolve(file, langOf(file)!, imp.spec, imp.names).files)
        if (langOf(t) === 'css') out.push(t, ...cssReach(t, seen));
    return out;
  };
  for (const [f, fx] of facts) {
    if (langOf(f) !== 'html') continue;
    const sheets = [...new Set(cssReach(f))];
    for (const u of fx.uses) {
      if (u.alias !== 'css') continue;
      for (const css of sheets) if (nodes.has(symId(css, u.name)))
        addEdge({ from: fileId(f), to: symId(css, u.name), kind: 'uses', confidence: 'exact', names: [u.name] }, u.line);
    }
  }

  // ---- API layer: server routes <-> client calls ---------------------------------------------------
  // Router prefixes. A mount `app.use('/api', router)` / `include_router(r, prefix='/v1')` either targets a router
  // variable in the same file (prefix applies to routes registered on it) or one imported from another file
  // (prefix applies to every route in that file, and composes through nested mounts).
  const fileMounts = new Map<string, { from: string; prefix: string }[]>();      // target file -> who mounts it
  const sameFile = new Map<string, Map<string, string>>();                        // file -> owner var -> prefix
  for (const [f, fx] of facts) {
    const owners = new Map<string, string>(Object.entries(fx.ownerPrefix ?? {}));
    const lang = langOf(f)!;
    for (const m of fx.mounts ?? []) {
      const imp = m.local ? fx.imports.find(i => i.locals?.includes(m.local!)) : undefined;
      const targets = m.spec ? resolver.resolve(f, lang, m.spec, ['*']).files
        : imp ? resolver.resolve(f, lang, imp.spec, imp.names).files : [];
      if (targets.length) for (const t of targets) (fileMounts.get(t) ?? fileMounts.set(t, []).get(t)!).push({ from: f, prefix: m.prefix });
      else if (m.local) owners.set(m.local, (owners.get(m.local) ?? '') + m.prefix);   // router defined in this file
    }
    sameFile.set(f, owners);
  }
  const filePrefixes = (f: string, depth = 0, seen = new Set<string>()): string[] => {
    const ms = fileMounts.get(f);
    if (!ms || depth > 5 || seen.has(f)) return [''];
    seen.add(f);
    const out = ms.flatMap(m => filePrefixes(m.from, depth + 1, new Set(seen)).map(pp => pp + m.prefix));
    return out.length ? [...new Set(out)] : [''];
  };
  const effectiveRoutes = (f: string, fx: FileFacts) =>
    (fx.routes ?? []).flatMap(r => {
      const own = r.owner ? sameFile.get(f)?.get(r.owner) ?? '' : '';
      return filePrefixes(f).map(pp => {
        const np = normalizePath(pp + own + r.path);
        return { ...r, path: np?.path ?? r.path, written: r.path };
      });
    });

  const routeIds = new Set<string>();
  const routeNodes: { id: string; method: string; path: string }[] = [];
  for (const [f, fx] of facts) {
    const rawNode = nodes.get(fileId(f))!;
    for (const m of fx.mounts ?? []) rawNode.raw?.mounts.push({ prefix: m.prefix, target: m.local ?? m.spec, line: m.line });
    for (const r of effectiveRoutes(f, fx)) {
      rawNode.raw?.routes.push({ method: r.method, path: r.path, written: r.written, line: r.line, handler: r.handler });
      const id = apiId(r.method, r.path);
      addNode({ id, kind: 'endpoint', name: `${r.method} ${r.path}`, path: f, symKind: 'route', line: r.line });
      if (!routeIds.has(id)) { routeIds.add(id); routeNodes.push({ id, method: r.method, path: r.path }); }
      // handler: a function in this file, or (Go) in a sibling file of the same package; otherwise the file itself
      let target = fileId(f);
      if (r.handler) {
        const dir = posix.dirname(f);
        const cands = [f, ...(filesByDir.get(dir) ?? []).filter(x => x !== f && langOf(x) === langOf(f))];
        const hit = cands.find(c => nodes.has(symId(c, r.handler!)));
        if (hit) target = symId(hit, r.handler);
      }
      addEdge({ from: id, to: target, kind: 'handles', confidence: 'exact' }, r.line);
    }
  }
  for (const [f, fx] of facts) {
    if (isTestFile(f)) continue; // test clients would drown the real picture
    for (const c of fx.calls ?? []) {
      const hits = routeNodes
        .map(rn => ({ rn, m: methodsCompatible(rn.method, c.method) ? matchPaths(rn.path, c.path) : undefined }))
        .filter(x => x.m);
      const exact = hits.filter(h => h.m === 'exact');
      const chosen = exact.length ? exact : hits;
      if (chosen.length) {
        for (const h of chosen)
          addEdge({ from: fileId(f), to: h.rn.id, kind: 'calls', confidence: c.heuristic || h.m === 'heuristic' ? 'heuristic' : 'exact' }, c.line);
      } else {
        const id = apiId(c.method, c.path);
        const external = !c.path.startsWith('/') || c.path.startsWith('/{}/'); // variable base URL => some other service
        addNode({ id, kind: 'endpoint', name: `${c.method} ${c.path}`, symKind: external ? 'external-api' : 'unmatched' });
        addEdge({ from: fileId(f), to: id, kind: 'calls', confidence: c.heuristic ? 'heuristic' : 'exact' }, c.line);
      }
    }
  }

  lap('api + html');
  const stats: GraphStats = {
    files: files.length, parsed: parsed + cacheHits, skippedByGitignore: skipped.gitignore, skippedByPatterns: skipped.patterns,
    skippedTooBigOrMinified: tooBig,
  };
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return {
    version: 1,
    stats,
    root: basename(root),
    nodes: [...nodes.values()].sort((a, b) => cmp(a.id, b.id)),
    // `contains` edges are implied by node paths (the viewer rebuilds the hierarchy), so they're not emitted: ~25% smaller output
    edges: [...edges.values()].filter(e => e.kind !== 'contains').sort((a, b) => cmp(`${a.kind}|${a.from}|${a.to}`, `${b.kind}|${b.from}|${b.to}`)),
  };
}
