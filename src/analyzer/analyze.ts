import { posix } from 'node:path';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve as absPath, basename } from 'node:path';
import { walk, langOf, readText } from './walk.js';
import { getParser } from './parser.js';
import { makeResolver } from './resolve.js';
import { similarName } from '../shared/similar.js';
import { extractJs } from './langs/js.js';
import { extractPy } from './langs/py.js';
import { extractGo } from './langs/go.js';
import { extractHtml, extractCss } from './langs/web.js';
import { extractApiJs } from './langs/api-js.js';
import { extractApiPy } from './langs/api-py.js';
import { extractApiGo } from './langs/api-go.js';
import { matchPaths, methodsCompatible, normalizePath } from './langs/api-util.js';
import type {
  GraphStats,
  FileFacts,
  GEdge,
  GNode,
  Graph,
  Lang,
  RawCall,
  RawDebug,
  RawImport,
  RawMount,
  RawRoute,
} from './types.js';

const dirId = (p: string) => `dir:${p || '.'}`;
const fileId = (p: string) => `file:${p}`;
const symId = (p: string, n: string) => `sym:${p}#${n}`;
const extId = (n: string) => `ext:${n}`;
const apiId = (method: string, path: string) => `api:${method} ${path}`;
const isTestFile = (p: string) =>
  /(^|\/)(tests?|__tests__|testdata)\/|\.(test|spec)\.[jt]sx?$|_test\.go$|(^|\/)test_[^/]*\.py$|_test\.py$/.test(p);

async function extract(lang: Lang, text: string, members: boolean): Promise<FileFacts> {
  const parser = await getParser(lang);
  const tree = parser.parse(text);
  const root = tree.rootNode;
  const facts =
    lang === 'python'
      ? extractPy(root, members)
      : lang === 'go'
        ? extractGo(root, members)
        : lang === 'html'
          ? extractHtml(root)
          : lang === 'css'
            ? extractCss(root)
            : extractJs(root, members);
  const api:
    { routes: RawRoute[]; calls: RawCall[]; mounts?: RawMount[]; ownerPrefix?: Record<string, string> } | undefined =
    lang === 'python'
      ? extractApiPy(root)
      : lang === 'go'
        ? extractApiGo(root)
        : lang === 'javascript' || lang === 'typescript' || lang === 'tsx'
          ? extractApiJs(root)
          : undefined;
  if (api) {
    facts.routes = api.routes;
    facts.calls = api.calls;
    facts.mounts = api.mounts;
    facts.ownerPrefix = api.ownerPrefix;
  }
  tree.delete();
  return facts;
}

export interface Options {
  ignore?: string[]; // directory names to skip anywhere
  patterns?: string[]; // gitignore-style patterns relative to the project root
  respectGitignore?: boolean; // default true
  maxFileKB?: number; // default 1000
  /** Per-file results keyed by path; reused when size + mtime are unchanged. Pass the same Map across calls (the server does). */
  cache?: Map<string, CachedFile>;
  /** Called with the project's fingerprint as soon as the file list is known (before reading), see fingerprint(). */
  onFingerprint?: (fp: string) => void;
}

export interface CachedFile {
  size: number;
  mtimeMs: number;
  maxBytes: number;
  loc?: number;
  facts?: FileFacts;
}

/** Optional <project>/codemap.config.json: { "ignore": ["generated/", "*.pb.go"], "respectGitignore": true, "maxFileKB": 1000 } */
function loadConfig(root: string): Options {
  const p = `${root}/codemap.config.json`;
  if (!existsSync(p)) return {};
  try {
    const j = JSON.parse(readFileSync(p, 'utf8'));
    return {
      patterns: Array.isArray(j.ignore) ? j.ignore : undefined,
      respectGitignore: j.respectGitignore,
      maxFileKB: j.maxFileKB,
    };
  } catch (e) {
    throw new Error(`codemap.config.json is not valid JSON: ${(e as Error).message}`);
  }
}

function walkOf(root: string, opts: Options) {
  const cfg = loadConfig(root);
  const merged: Options = {
    ignore: opts.ignore,
    patterns: [...(cfg.patterns ?? []), ...(opts.patterns ?? [])],
    respectGitignore: opts.respectGitignore ?? cfg.respectGitignore,
    maxFileKB: opts.maxFileKB ?? cfg.maxFileKB,
    cache: opts.cache,
  };
  const w = walk(root, {
    extraIgnore: merged.ignore,
    patterns: merged.patterns,
    respectGitignore: merged.respectGitignore,
  });
  return { merged, ...w };
}

/** One short string that changes when any file is added, removed, resized or touched (or the config changes). Same fingerprint = same graph. */
function fingerprintOf(root: string, dirs: string[], files: string[], maxFileKB: number | undefined): string {
  const h = createHash('sha1').update(`${maxFileKB ?? ''}|${dirs.join('\n')}|`);
  for (const f of files) {
    try {
      const s = statSync(`${root}/${f}`);
      h.update(`${f}:${s.size}:${Math.round(s.mtimeMs)}\n`);
    } catch {
      h.update(`${f}:gone\n`);
    }
  }
  try {
    const s = statSync(`${root}/codemap.config.json`);
    h.update(`cfg:${s.size}:${Math.round(s.mtimeMs)}`);
  } catch {
    /* none */
  }
  return h.digest('hex');
}

/** The quick check a reload makes: walk the folder and look at sizes and dates, without reading or parsing anything. */
export function projectFingerprint(rootArg: string, opts: Options = {}): string {
  const root = absPath(rootArg);
  const { merged, dirs, files } = walkOf(root, opts);
  return fingerprintOf(root, dirs, files, merged.maxFileKB);
}

const PROFILE = !!process.env.CODEMAP_PROFILE;
const lap = (() => {
  let t = Date.now();
  return (label: string) => {
    if (PROFILE) {
      console.error(`  [profile] ${label}: ${Date.now() - t}ms`);
    }
    t = Date.now();
  };
})();

export async function analyze(rootArg: string, opts: Options = {}): Promise<Graph> {
  const root = absPath(rootArg);
  const { merged, dirs, files, skipped } = walkOf(root, opts);
  if (opts.onFingerprint) opts.onFingerprint(fingerprintOf(root, dirs, files, merged.maxFileKB));
  lap('walk');
  const maxBytes = (merged.maxFileKB ?? 1000) * 1024;
  let tooBig = 0,
    parsed = 0,
    cacheHits = 0;
  const resolver = makeResolver(root, files);

  const nodes = new Map<string, GNode>();
  const edges = new Map<string, GEdge>();
  const addNode = (n: GNode) => {
    if (!nodes.has(n.id)) nodes.set(n.id, n);
  };
  const addEdge = (e: GEdge, line?: number) => {
    const key = `${e.kind}|${e.from}|${e.to}`;
    const cur = edges.get(key);
    if (!cur) {
      edges.set(key, {
        ...e,
        names: e.names ? [...new Set(e.names)] : undefined,
        lines: line ? [line] : [],
        ...(e.confidence === 'heuristic' && line ? { guessLines: [line] } : {}),
      });
      return;
    }
    if (e.names) cur.names = [...new Set([...(cur.names ?? []), ...e.names])];
    if (line && !cur.lines!.includes(line)) cur.lines!.push(line);
    if (e.confidence === 'heuristic') {
      cur.confidence = 'heuristic';
      if (line && !cur.guessLines?.includes(line)) (cur.guessLines ??= []).push(line);
    } else if (line && cur.guessLines?.includes(line)) {
      // a sure reading of a line that was only a guess before: the sure one wins
      cur.guessLines = cur.guessLines.filter((l) => l !== line);
      if (!cur.guessLines.length) {
        delete cur.guessLines;
        cur.confidence = 'exact';
      }
    }
  };

  // ---- tree ----------------------------------------------------------------------------------
  addNode({ id: dirId(''), kind: 'dir', name: basename(root), path: '' });
  for (const d of dirs) {
    addNode({ id: dirId(d), kind: 'dir', name: posix.basename(d), path: d });
    addEdge({
      from: dirId(posix.dirname(d) === '.' ? '' : posix.dirname(d)),
      to: dirId(d),
      kind: 'contains',
      confidence: 'exact',
    });
  }
  const filesByDir = new Map<string, string[]>();
  for (const x of files) {
    const d = posix.dirname(x);
    (filesByDir.get(d) ?? filesByDir.set(d, []).get(d)!).push(x);
  }
  const goFilesCache = new Map<string, string[]>();
  const goFilesIn = (dir: string): string[] => {
    // the .go files of a folder, worked out once per folder (it used to be redone for every call)
    let l = goFilesCache.get(dir);
    if (!l) goFilesCache.set(dir, (l = (filesByDir.get(dir) ?? []).filter((x) => langOf(x) === 'go')));
    return l;
  };
  const facts = new Map<string, FileFacts>();
  for (const f of files) {
    const lang = langOf(f);
    let loc: number | undefined, fx: FileFacts | undefined;
    if (lang) {
      const st = statSync(`${root}/${f}`);
      const hit = merged.cache?.get(f);
      if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs && hit.maxBytes === maxBytes) {
        loc = hit.loc;
        fx = hit.facts;
        cacheHits++;
      } else {
        const text = readText(root, f, maxBytes);
        if (text !== undefined) {
          loc = text.split('\n').length;
          fx = await extract(lang, text, !isTestFile(f));
          parsed++;
          if (parsed % 25 === 0) await new Promise((r) => setImmediate(r));
        } // (let the server answer other requests during a long first read)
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
      addNode({
        id: symId(f, d.name),
        kind: 'symbol',
        name: d.name,
        path: f,
        symKind: d.symKind,
        line: d.line,
        endLine: d.endLine,
        exported: d.exported,
      });
      addEdge({ from: fileId(f), to: symId(f, d.name), kind: 'contains', confidence: 'exact' });
    }
  }

  lap(`read+parse+extract (${parsed} parsed, ${cacheHits} from cache)`);
  // ---- relationships ---------------------------------------------------------------------------
  /** Find where `name` is defined, starting at `file`, following re-exports (export ... from / import-then-export). */
  const findDef = (
    file: string,
    name: string,
    seen = new Set<string>(),
    depth = 0,
  ): { id: string; heuristic: boolean } | undefined => {
    if (seen.has(file) || depth > 6) return;
    seen.add(file);
    if (nodes.has(symId(file, name))) return { id: symId(file, name), heuristic: depth > 0 };
    const fx = facts.get(file);
    const lang = langOf(file);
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
      for (const pf of pkgFiles)
        for (const d of facts.get(pf)?.defs ?? []) if (d.symKind !== 'method' && !m.has(d.name)) m.set(d.name, pf);
      goDefCache.set(key, m);
    }
    return m;
  };

  /**
   * Is `name`, imported from the project file `target`, really not there? Conservative on purpose: the name must not be defined or
   * re-exported (findDef said so), must not be a submodule of the package, and must not appear AT ALL as a word in the target's
   * text (so assignments the extractor does not record, `exports.x =`, names from `import *` and the like are never flagged).
   */
  const textCache = new Map<string, string | undefined>();
  const wordRe = (w: string) => new RegExp(`(^|[^\\w$])${w.replace(/\$/g, '\\$')}([^\\w$]|$)`);
  /** Something called `stem` (any extension, or a folder) sits in `dir` on disk, even if CodeMap does not read that kind of file (.so, .pyd, .d.mts, .node...). */
  const dirEntries = new Map<string, string[]>();
  const onDisk = (dir: string, stem: string): boolean => {
    let es = dirEntries.get(dir);
    if (!es) {
      try {
        es = readdirSync(`${root}/${dir === '.' ? '' : dir}`);
      } catch {
        es = [];
      }
      dirEntries.set(dir, es);
    }
    return es.some((e) => e === stem || e.startsWith(`${stem}.`));
  };
  /** Where a relative import points (as `dir` + `stem`), for Python (`..pkg.mod`) and JS (`./a/b.js`). */
  const relTarget = (file: string, spec: string, lang: Lang): { dir: string; stem: string } | undefined => {
    if (!spec.startsWith('.')) return;
    if (lang === 'python') {
      const dots = /^\.+/.exec(spec)![0].length;
      let dir = posix.dirname(file);
      for (let k = 1; k < dots; k++) dir = posix.dirname(dir);
      const parts = spec.slice(dots).split('.').filter(Boolean);
      if (!parts.length) return { dir, stem: '' };
      return { dir: posix.join(dir, ...parts.slice(0, -1)), stem: parts[parts.length - 1] };
    }
    const joined = posix.join(posix.dirname(file), spec);
    return { dir: posix.dirname(joined), stem: posix.basename(joined).replace(/\.(m|c)?[jt]sx?$/, '') };
  };
  /** The file in which `name` is really looked up, if it is provably not there; otherwise undefined. */
  const provablyMissing = (
    target: string,
    name: string,
    resolved: string[],
    importNames: string[],
    importer: string,
    spec: string,
  ): string | undefined => {
    if (!spec.startsWith('.') && importer.startsWith(`${posix.dirname(target)}/`)) return; // `from numpy import x` inside a folder that is itself called numpy: we most likely mixed up the package with the library
    if (name === '*' || name === 'default' || !/^[A-Za-z_$][\w$]*$/.test(name) || /^__.*__$/.test(name)) return; // (__doc__, __file__... exist on every module)
    /** The module a file is: pkg/mod.py is `mod`, pkg/sub/__init__.py is `sub`; with the file where its own names live (its package's __init__). */
    const moduleOf = (p: string) => {
      const isInit = posix.basename(p, posix.extname(p)) === '__init__';
      const dir = posix.dirname(p);
      return isInit
        ? { name: posix.basename(dir), parent: posix.join(posix.dirname(dir), '__init__.py') }
        : { name: posix.basename(p, posix.extname(p)), parent: posix.join(dir, '__init__.py') };
    };
    if (resolved.some((r) => moduleOf(r).name === name)) return; // it is a module, not a name
    let where = target;
    // `from pkg import sub, thing`: sub is in the list because it is a module, but `thing` is looked up in the package itself
    const me = moduleOf(target);
    if (langOf(target) === 'python' && importNames.includes(me.name) && me.name !== name) {
      where = me.parent;
      if (!files.includes(where)) return;
    }
    if (/\.d\.ts$/.test(where) || !langOf(where)) return;
    const dir = posix.dirname(where);
    if (files.some((x) => x === `${dir}/${name}.py` || x === `${dir}/${name}/__init__.py`) || onDisk(dir, name)) return; // a submodule of this package (maybe a compiled one)
    if (!textCache.has(where)) textCache.set(where, readText(root, where, maxBytes));
    const text = textCache.get(where);
    if (text === undefined) return; // too big to read: cannot say
    if (wordRe(name).test(text)) return;
    if (
      /\bimport\s+\*|\bexport\s+\*|__getattr__|\bglobals\(\)|\bsys\.modules\b|import_module|__import__|\bsetattr\(|__all__\s*(\.|\+=)/.test(
        text,
      )
    )
      return; // names can come from anywhere
    return where;
  };

  for (const [f, fx] of facts) {
    const lang = langOf(f)!;
    const from = fileId(f);
    const dbgImports: RawDebug['imports'] = [];
    const goMissing: NonNullable<RawDebug['missingRefs']> = [];
    const usesByAlias = new Map<string, FileFacts['uses']>(); // group once instead of filtering per import
    for (const u of fx.uses) (usesByAlias.get(u.alias) ?? usesByAlias.set(u.alias, []).get(u.alias)!).push(u);

    for (const imp of fx.imports) {
      const r = resolver.resolve(f, lang, imp.spec, imp.names);
      const dbg: RawDebug['imports'][number] = {
        spec: imp.spec,
        names: imp.names,
        line: imp.line,
        usage: imp.usage,
        resolved: r.files,
        dir: r.dir,
        external: r.external?.name,
        stdlib: r.external?.stdlib,
        unresolved:
          (!r.files.length &&
            r.dir === undefined &&
            !r.external &&
            !(() => {
              const rt = relTarget(f, imp.spec, lang);
              return rt
                ? rt.stem
                  ? onDisk(rt.dir, rt.stem)
                  : imp.names.some((n) => n !== '*' && onDisk(rt.dir, n))
                : false;
            })()) ||
          undefined,
        ...(imp.guarded ? { guarded: true } : {}),
      };
      dbgImports.push(dbg);

      if (lang === 'go') {
        // Go imports a package; link to the files that define the names actually used (alias.Name).
        const pkgName = imp.alias ?? facts.get(r.files[0] ?? '')?.pkg ?? imp.spec.split('/').pop();
        const mine = usesByAlias.get(pkgName ?? '') ?? [];
        const defs = goDefs(r.dir, r.files);
        let linked = false;
        for (const u of mine) {
          const t = defs.get(u.name); // O(1): which file of the package defines it
          if (!t) {
            // pkg.Name where the package is ours and Name is nowhere in it (not declared, not even mentioned): provably not there
            if (
              r.files.length &&
              imp.alias !== '.' &&
              imp.alias !== '_' &&
              !fx.goLocal?.includes(pkgName ?? '') &&
              !goMissing.some((m) => m.name === u.name && m.line === u.line) &&
              !r.files.some((pf) => facts.get(pf)?.pkg === 'main')
            ) {
              // (a `package main` cannot normally be imported: the few tests that do it use tricks)
              const re = wordRe(u.name);
              const dirFiles = (r.dir !== undefined ? goFilesIn(r.dir) : []).concat(r.files); // every .go file of the folder, tests included
              const texts = [...new Set(dirFiles)].map((pf) => {
                if (!textCache.has(pf)) textCache.set(pf, readText(root, pf, maxBytes));
                return textCache.get(pf);
              });
              if (texts.every((x) => x !== undefined && !re.test(x)))
                goMissing.push({
                  kind: 'package',
                  name: u.name,
                  owner: pkgName ?? imp.spec,
                  line: u.line,
                  in: r.dir ?? imp.spec,
                  suggest: similarName(u.name, defs.keys()),
                });
            }
            continue;
          }
          addEdge({ from, to: fileId(t), kind: 'imports', confidence: 'exact', names: [u.name] }, imp.line);
          addEdge({ from, to: symId(t, u.name), kind: 'uses', confidence: 'exact', names: [u.name] }, u.line);
          linked = true;
        }
        if (!linked && r.dir !== undefined)
          addEdge({ from, to: dirId(r.dir), kind: 'imports', confidence: 'exact' }, imp.line);
      } else {
        for (const t of r.files) {
          addEdge(
            { from, to: fileId(t), kind: 'imports', confidence: 'exact', names: imp.names.filter((n) => n !== '*') },
            imp.line,
          );
          for (const n of imp.names) {
            if (n === '*' || n === 'default') continue;
            const hit = findDef(t, n);
            if (!hit && !imp.kind && !imp.guarded && !/\.d\.[mc]?ts$/.test(f)) {
              const where = provablyMissing(t, n, r.files, imp.names, f, imp.spec);
              if (where && !dbg.missing?.some((m) => m.name === n))
                (dbg.missing ??= []).push({
                  name: n,
                  in: where,
                  suggest: similarName(
                    n,
                    (facts.get(where)?.defs ?? []).map((d) => d.name).filter((x) => !x.includes('.')),
                  ),
                });
            } // "imported, but it is not there"
            // usage sites when we have them (JS/Python), otherwise the import line
            if (hit)
              for (const l of imp.usage?.[n] ?? [imp.line])
                addEdge(
                  { from, to: hit.id, kind: 'uses', confidence: hit.heuristic ? 'heuristic' : 'exact', names: [n] },
                  l,
                );
          }
        }
      }

      if (r.external && !r.files.length) {
        const id = extId(r.external.name);
        addNode({ id, kind: 'external', name: r.external.name, symKind: r.external.stdlib ? 'stdlib' : 'package' });
        addEdge(
          { from, to: id, kind: 'imports', confidence: 'exact', names: imp.names.filter((n) => n !== '*') },
          imp.line,
        );
      }
    }
    const fnode = nodes.get(from)!;
    fnode.raw = {
      imports: dbgImports,
      routes: [],
      calls: fx.calls ?? [],
      mounts: [],
      ...(goMissing.length ? { missingRefs: goMissing } : {}),
    };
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
      for (const pf of pkgFiles)
        for (const d of facts.get(pf)?.defs ?? []) if (d.symKind === 'method' && !m.has(d.name)) m.set(d.name, pf);
      goMethodCache.set(dir, m);
    }
    return m;
  };
  for (const [f, fx] of facts) {
    if (!fx.members?.length) continue;
    const lang = langOf(f)!;
    const resolved = new Map<RawImport, ReturnType<typeof resolver.resolve>>(); // resolve each import once per file, not once per member
    const res = (imp: RawImport) =>
      resolved.get(imp) ?? resolved.set(imp, resolver.resolve(f, lang, imp.spec, imp.names)).get(imp)!;
    let goPkgs: Map<string, RawImport> | undefined; // Go: package name -> its import
    const goImportFor = (pkg: string) =>
      (goPkgs ??= new Map(
        fx.imports.map(
          (i) => [i.alias ?? facts.get(res(i).files[0] ?? '')?.pkg ?? i.spec.split('/').pop()!, i] as const,
        ),
      )).get(pkg);
    const binds = new Map<string, { imp: RawImport; name: string }>(); // local name -> the import that binds it
    for (const imp of fx.imports)
      if (imp.locals && imp.locals.length === imp.names.length)
        imp.names.forEach((nm, i) => {
          if (imp.locals![i]) binds.set(imp.locals![i], { imp, name: nm });
        });
    const instOf = new Map((fx.instances ?? []).map((i) => [i.v, i]));
    const typedOf = new Map<string, NonNullable<typeof fx.typedParams>>(); // variable -> the functions where its type is written in an annotation
    for (const tp of fx.typedParams ?? []) (typedOf.get(tp.v) ?? typedOf.set(tp.v, []).get(tp.v)!).push(tp);
    const emit = (to: string, line: number, member: string, exact: boolean) =>
      addEdge({ from: fileId(f), to, kind: 'uses', confidence: exact ? 'exact' : 'heuristic', names: [member] }, line);

    for (const m of fx.members) {
      const b = binds.get(m.ident);
      if (b) {
        // ---- exact: member of an imported module / class
        for (const t of res(b.imp).files) {
          const isPyModule =
            lang === 'python' &&
            (posix.basename(t, '.py') === b.name ||
              (posix.basename(t) === '__init__.py' && posix.basename(posix.dirname(t)) === b.name));
          if (b.name === '*' || isPyModule) {
            const hit = findDef(t, m.member);
            if (hit) emit(hit.id, m.line, m.member, !hit.heuristic);
          } else {
            const cls = findDef(t, b.name);
            if (cls && nodes.get(cls.id)?.symKind === 'class' && nodes.has(`${cls.id}.${m.member}`))
              emit(`${cls.id}.${m.member}`, m.line, m.member, !cls.heuristic);
          }
        }
        continue;
      }
      // ---- exact: the variable's type is written (`store: NoteStore`) and the call is inside that very function
      const written = lang === 'go' ? undefined : typedOf.get(m.ident)?.find((p) => m.line >= p.from && m.line <= p.to);
      if (written) {
        const wb = binds.get(written.cls);
        let found = false;
        if (wb && wb.name !== 'default' && wb.name !== '*')
          for (const t of res(wb.imp).files) {
            const cls = findDef(t, wb.name);
            if (cls && nodes.get(cls.id)?.symKind === 'class' && nodes.has(`${cls.id}.${m.member}`)) {
              emit(`${cls.id}.${m.member}`, m.line, m.member, !cls.heuristic);
              found = true;
            }
          }
        if (found) continue;
      }
      const inst = instOf.get(m.ident);
      if (!inst) continue;
      if (lang === 'go') {
        // ---- heuristic: typed variable, Go
        const want = `${inst.cls}.${m.member}`;
        if (inst.pkg) {
          const imp = goImportFor(inst.pkg);
          if (!imp) continue;
          const r = res(imp);
          const file = goMethods(r.dir ?? '', r.files).get(want);
          if (file) emit(symId(file, want), m.line, m.member, false);
        } else {
          // type from the same package, another file
          const dir = posix.dirname(f);
          const file = goMethods(`${dir}\u0000pkg`, goFilesIn(dir)).get(want); // indexed once per package dir
          if (file && file !== f) emit(symId(file, want), m.line, m.member, false);
        }
      } else {
        // ---- heuristic: typed variable, JS/TS + Python
        const cb = binds.get(inst.cls);
        if (!cb || cb.name === 'default' || cb.name === '*') continue; // local class (same file) or an import we can't name
        for (const t of res(cb.imp).files) {
          const cls = findDef(t, cb.name);
          if (cls && nodes.get(cls.id)?.symKind === 'class' && nodes.has(`${cls.id}.${m.member}`))
            emit(`${cls.id}.${m.member}`, m.line, m.member, false);
        }
      }
    }
  }

  // ---- same-file references (JS/TS/Python from the syntax tree): `foo()` calling a function defined in the same file ----
  for (const [f, fx] of facts) {
    for (const [name, lines] of Object.entries(fx.selfRefs ?? {})) {
      if (!nodes.has(symId(f, name))) continue;
      for (const l of lines)
        addEdge(
          { from: fileId(f), to: symId(f, name), kind: 'uses', confidence: 'exact', sameFile: true, names: [name] },
          l,
        );
    }
  }

  // ---- a call on the object itself to a method that does not exist: reported only when we can PROVE it -----------------
  const subclassed = new Set<string>(); // classes some other class inherits from: a method a base calls may be provided by a subclass (hooks, mixins)
  for (const fx of facts.values())
    for (const bs of Object.values(fx.classBases ?? {})) for (const b of bs) subclassed.add(b.split('.').pop()!);
  const bindsCache = new Map<string, Map<string, { imp: RawImport; name: string }>>();
  const bindsOf = (file: string) => {
    let m = bindsCache.get(file);
    if (!m) {
      m = new Map();
      for (const imp of facts.get(file)?.imports ?? [])
        if (imp.locals && imp.locals.length === imp.names.length)
          imp.names.forEach((nm, i) => {
            if (imp.locals![i]) m!.set(imp.locals![i], { imp, name: nm });
          });
      bindsCache.set(file, m);
    }
    return m;
  };
  /** The class and everything it inherits from, as far as the project goes. `complete` is false if any base is outside the project (a library class may add methods). */
  const chainOf = (
    file: string,
    cls: string,
    acc = { files: new Set<string>(), classes: new Set<string>(), complete: true },
    depth = 0,
  ) => {
    const key = `${file}\u0000${cls}`;
    if (acc.classes.has(key)) return acc;
    acc.classes.add(key);
    acc.files.add(file);
    if (depth > 6) {
      acc.complete = false;
      return acc;
    }
    for (const b of facts.get(file)?.classBases?.[cls] ?? []) {
      if (b === 'object') continue;
      if (nodes.get(symId(file, b))?.symKind === 'class') {
        chainOf(file, b, acc, depth + 1);
        continue;
      }
      const bd = bindsOf(file).get(b);
      let ok = false;
      if (bd && bd.name !== 'default' && bd.name !== '*')
        for (const tf of resolver.resolve(file, langOf(file)!, bd.imp.spec, bd.imp.names).files) {
          const c = findDef(tf, bd.name),
            cn = c && nodes.get(c.id);
          if (cn?.symKind === 'class' && cn.path) {
            chainOf(cn.path, cn.name, acc, depth + 1);
            ok = true;
            break;
          }
        }
      if (!ok) acc.complete = false;
    }
    return acc;
  };
  /**
   * `self.name()` / `this.name()` in class `cls` of file `f`: a method that is not there. Provable only when every base class is in
   * the project, nothing dynamic can add members (__getattr__, Proxy, setattr...), and the word appears nowhere else in the files of
   * the class and its bases (so `self.name = ...`, class fields and `this.name = this.name.bind(this)` all count as "there").
   */
  const provablyNoMethod = (f: string, cls: string, member: string): { in: string; suggest?: string } | undefined => {
    if (/^__.*__$/.test(member) || member === 'constructor' || !/^[A-Za-z_$][\w$]*$/.test(member)) return;
    if (subclassed.has(cls)) return;
    const chain = chainOf(f, cls);
    if (!chain.complete) return;
    const re = wordRe(member);
    for (const file of chain.files) {
      const text = readText(root, file, maxBytes);
      if (text === undefined) return;
      if (
        /__getattr(ibute)?__|__setattr__|setattr\(|\bnew Proxy\b|Object\.assign\(this|__dict__|\bexec\(|\beval\(|\bglobals\(\)|\bsys\.modules\b|import_module|__import__|\blocals\(\)\.update/.test(
          text,
        )
      )
        return;
      const allowed = new Set(
        (facts.get(file)?.selfCalls ?? []).filter((s) => s.member === member && s.call).map((s) => s.line),
      ); // any other mention (a read, an assignment, a field) means it may be defined
      const lines = text.split('\n');
      for (let i = 0; i < lines.length; i++) if (re.test(lines[i]) && !allowed.has(i + 1)) return;
    }
    const known: string[] = [];
    for (const key of chain.classes) {
      const [file, c] = key.split('\u0000');
      for (const d of facts.get(file)?.defs ?? [])
        if (d.name.startsWith(`${c}.`)) known.push(d.name.slice(c.length + 1));
    }
    return { in: [...chain.files].sort()[0], suggest: similarName(member, known) };
  };

  // ---- calls on the object itself: self.m() / this.m() / super().m() / Cls.m() / a Go receiver r.m() -> the method ----
  //   exact:     the class itself defines the method (or, Go, the receiver's type does)
  //   heuristic: found on a base class (same file, or imported), since a subclass may override it
  for (const [f, fx] of facts) {
    if (!fx.selfCalls?.length) continue;
    const lang = langOf(f)!;
    if (lang === 'go') {
      const dir = posix.dirname(f);
      const methods = goMethods(`${dir}\u0000pkg`, goFilesIn(dir)); // the same index the typed-variable calls use
      for (const sc of fx.selfCalls) {
        const want = `${sc.cls}.${sc.member}`,
          file = methods.get(want);
        if (file)
          addEdge(
            {
              from: fileId(f),
              to: symId(file, want),
              kind: 'uses',
              confidence: 'exact',
              ...(file === f ? { sameFile: true } : { samePkg: true }),
              names: [sc.member],
            },
            sc.line,
          );
      }
      continue;
    }
    const binds = new Map<string, { imp: RawImport; name: string }>(); // a base class that is imported: local name -> its import
    for (const imp of fx.imports)
      if (imp.locals && imp.locals.length === imp.names.length)
        imp.names.forEach((nm, i) => {
          if (imp.locals![i]) binds.set(imp.locals![i], { imp, name: nm });
        });
    const bases = fx.classBases ?? {};
    const find = (
      cls: string,
      member: string,
      depth: number,
      seen: Set<string>,
    ): { to: string; exact: boolean; cross: boolean } | undefined => {
      if (seen.has(cls) || depth > 6) return;
      seen.add(cls);
      if (nodes.has(symId(f, `${cls}.${member}`)))
        return { to: symId(f, `${cls}.${member}`), exact: depth === 0, cross: false };
      return fromBases(cls, member, depth + 1, seen);
    };
    const fromBases = (
      cls: string,
      member: string,
      depth: number,
      seen: Set<string>,
    ): { to: string; exact: boolean; cross: boolean } | undefined => {
      for (const b of bases[cls] ?? []) {
        const hit = find(b, member, depth, seen);
        if (hit) return { ...hit, exact: false };
        const bd = binds.get(b);
        if (!bd || bd.name === 'default' || bd.name === '*') continue;
        for (const t of resolver.resolve(f, lang, bd.imp.spec, bd.imp.names).files) {
          const cls2 = findDef(t, bd.name);
          if (cls2 && nodes.get(cls2.id)?.symKind === 'class' && nodes.has(`${cls2.id}.${member}`))
            return { to: `${cls2.id}.${member}`, exact: false, cross: true };
        }
      }
    };
    for (const sc of fx.selfCalls) {
      const hit = sc.super ? fromBases(sc.cls, sc.member, 1, new Set([sc.cls])) : find(sc.cls, sc.member, 0, new Set());
      if (hit)
        addEdge(
          {
            from: fileId(f),
            to: hit.to,
            kind: 'uses',
            confidence: hit.exact ? 'exact' : 'heuristic',
            ...(hit.cross ? {} : { sameFile: true }),
            names: [sc.member],
          },
          sc.line,
        );
      else if (!sc.super && sc.call) {
        // only something written as a call can be "a method that is not there"
        const bad = provablyNoMethod(f, sc.cls, sc.member);
        const raw = nodes.get(fileId(f))?.raw;
        if (
          bad &&
          raw &&
          !raw.missingRefs?.some(
            (m) => m.kind === 'method' && m.owner === sc.cls && m.name === sc.member && m.line === sc.line,
          )
        )
          (raw.missingRefs ??= []).push({
            kind: 'method',
            name: sc.member,
            owner: sc.cls,
            line: sc.line,
            in: bad.in,
            suggest: bad.suggest,
          });
      }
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
        if (!pfx || pfx.pkg !== pkg) continue; // another package in the same directory
        for (const d of pfx.defs)
          if (d.symKind !== 'method') r.defs.has(d.name) ? r.dup.add(d.name) : r.defs.set(d.name, pf);
      }
      pkgDefCache.set(key, r);
    }
    return r;
  };
  for (const [f, fx] of facts) {
    if (!fx.goIdents) continue;
    const { defs, dup } = pkgDefs(posix.dirname(f), fx.pkg);
    const own = new Set(fx.defs.map((d) => d.name)),
      local = new Set(fx.goLocal);
    for (const [name, lines] of Object.entries(fx.goIdents)) {
      const t = defs.get(name);
      if (own.has(name)) {
        // defined right here: a same-file reference
        const def = fx.defs.find((d) => d.name === name && d.symKind !== 'method');
        const ls = lines.filter((l) => l !== def?.line); // not the `func name(` line itself
        if (def && ls.length)
          for (const l of ls)
            addEdge(
              {
                from: fileId(f),
                to: symId(f, name),
                kind: 'uses',
                confidence: local.has(name) ? 'heuristic' : 'exact',
                sameFile: true,
                names: [name],
              },
              l,
            );
        continue;
      }
      if (!t || t === f) continue;
      const confidence = local.has(name) || dup.has(name) ? 'heuristic' : 'exact';
      for (const l of lines)
        addEdge({ from: fileId(f), to: symId(t, name), kind: 'uses', confidence, samePkg: true, names: [name] }, l);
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
      for (const css of sheets)
        if (nodes.has(symId(css, u.name)))
          addEdge(
            { from: fileId(f), to: symId(css, u.name), kind: 'uses', confidence: 'exact', names: [u.name] },
            u.line,
          );
    }
  }

  // ---- API layer: server routes <-> client calls ---------------------------------------------------
  // Router prefixes. A mount `app.use('/api', router)` / `include_router(r, prefix='/v1')` either targets a router
  // variable in the same file (prefix applies to routes registered on it) or one imported from another file
  // (prefix applies to every route in that file, and composes through nested mounts).
  const fileMounts = new Map<string, { from: string; prefix: string }[]>(); // target file -> who mounts it
  const sameFile = new Map<string, Map<string, string>>(); // file -> owner var -> prefix
  for (const [f, fx] of facts) {
    const owners = new Map<string, string>(Object.entries(fx.ownerPrefix ?? {}));
    const lang = langOf(f)!;
    for (const m of fx.mounts ?? []) {
      const imp = m.local ? fx.imports.find((i) => i.locals?.includes(m.local!)) : undefined;
      const targets = m.spec
        ? resolver.resolve(f, lang, m.spec, ['*']).files
        : imp
          ? resolver.resolve(f, lang, imp.spec, imp.names).files
          : [];
      if (targets.length)
        for (const t of targets)
          (fileMounts.get(t) ?? fileMounts.set(t, []).get(t)!).push({ from: f, prefix: m.prefix });
      else if (m.local) owners.set(m.local, (owners.get(m.local) ?? '') + m.prefix); // router defined in this file
    }
    sameFile.set(f, owners);
  }
  const filePrefixes = (f: string, depth = 0, seen = new Set<string>()): string[] => {
    const ms = fileMounts.get(f);
    if (!ms || depth > 5 || seen.has(f)) return [''];
    seen.add(f);
    const out = ms.flatMap((m) => filePrefixes(m.from, depth + 1, new Set(seen)).map((pp) => pp + m.prefix));
    return out.length ? [...new Set(out)] : [''];
  };
  const effectiveRoutes = (f: string, fx: FileFacts) =>
    (fx.routes ?? []).flatMap((r) => {
      const own = r.owner ? (sameFile.get(f)?.get(r.owner) ?? '') : '';
      return filePrefixes(f).map((pp) => {
        const np = normalizePath(pp + own + r.path);
        return { ...r, path: np?.path ?? r.path, written: r.path };
      });
    });

  const routeIds = new Set<string>();
  const routeNodes: { id: string; method: string; path: string }[] = [];
  for (const [f, fx] of facts) {
    const rawNode = nodes.get(fileId(f))!;
    for (const m of fx.mounts ?? [])
      rawNode.raw?.mounts.push({ prefix: m.prefix, target: m.local ?? m.spec, line: m.line });
    for (const r of effectiveRoutes(f, fx)) {
      rawNode.raw?.routes.push({
        method: r.method,
        path: r.path,
        written: r.written,
        line: r.line,
        handler: r.handler,
      });
      const id = apiId(r.method, r.path);
      addNode({ id, kind: 'endpoint', name: `${r.method} ${r.path}`, path: f, symKind: 'route', line: r.line });
      if (!routeIds.has(id)) {
        routeIds.add(id);
        routeNodes.push({ id, method: r.method, path: r.path });
      }
      // handler: a function in this file, or (Go) in a sibling file of the same package; otherwise the file itself
      let target = fileId(f);
      if (r.handler) {
        const dir = posix.dirname(f);
        const cands = [f, ...(filesByDir.get(dir) ?? []).filter((x) => x !== f && langOf(x) === langOf(f))];
        const hit = cands.find((c) => nodes.has(symId(c, r.handler!)));
        if (hit) target = symId(hit, r.handler);
      }
      addEdge({ from: id, to: target, kind: 'handles', confidence: 'exact' }, r.line);
    }
  }
  for (const [f, fx] of facts) {
    if (isTestFile(f)) continue; // test clients would drown the real picture
    for (const c of fx.calls ?? []) {
      const hits = routeNodes
        .map((rn) => ({ rn, m: methodsCompatible(rn.method, c.method) ? matchPaths(rn.path, c.path) : undefined }))
        .filter((x) => x.m);
      const exact = hits.filter((h) => h.m === 'exact');
      const chosen = exact.length ? exact : hits;
      if (chosen.length) {
        for (const h of chosen)
          addEdge(
            {
              from: fileId(f),
              to: h.rn.id,
              kind: 'calls',
              confidence: c.heuristic || h.m === 'heuristic' ? 'heuristic' : 'exact',
            },
            c.line,
          );
      } else {
        const id = apiId(c.method, c.path);
        const external = !c.path.startsWith('/') || c.path.startsWith('/{}/'); // variable base URL => some other service
        addNode({
          id,
          kind: 'endpoint',
          name: `${c.method} ${c.path}`,
          symKind: external ? 'external-api' : 'unmatched',
        });
        addEdge({ from: fileId(f), to: id, kind: 'calls', confidence: c.heuristic ? 'heuristic' : 'exact' }, c.line);
      }
    }
  }

  lap('api + html');
  const stats: GraphStats = {
    files: files.length,
    parsed: parsed + cacheHits,
    skippedByGitignore: skipped.gitignore,
    skippedByPatterns: skipped.patterns,
    skippedTooBigOrMinified: tooBig,
  };
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return {
    version: 1,
    stats,
    root: basename(root),
    nodes: [...nodes.values()].sort((a, b) => cmp(a.id, b.id)),
    // `contains` edges are implied by node paths (the viewer rebuilds the hierarchy), so they're not emitted: ~25% smaller output
    edges: [...edges.values()]
      .filter((e) => e.kind !== 'contains')
      .sort((a, b) => cmp(`${a.kind}|${a.from}|${a.to}`, `${b.kind}|${b.from}|${b.to}`)),
  };
}
