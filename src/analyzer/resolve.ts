import { posix } from 'node:path';
import { builtinModules } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import pyStdlib from './py-stdlib.json' with { type: 'json' };
import type { Lang } from './types.js';

const JS_EXTS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.json'];
const pyStd = new Set<string>(pyStdlib as string[]);
const nodeStd = new Set(builtinModules);

export interface Resolver {
  /** Resolve an import to repo files (or a dir for Go packages). `externalName` is set when nothing local matched. */
  resolve(from: string, lang: Lang, spec: string, names: string[]): Resolved;
}
export interface Resolved {
  files: string[]; // local files the import points at
  dir?: string; // Go package dir
  external?: { name: string; stdlib: boolean };
}

export function makeResolver(root: string, files: string[]): Resolver {
  const fileSet = new Set(files);
  const dirOf = (f: string) => (posix.dirname(f) === '.' ? '' : posix.dirname(f));
  const has = (p: string) => fileSet.has(p);

  // ---- tsconfig / jsconfig paths -------------------------------------------------------------
  let baseUrl = '';
  const pathMaps: { prefix: string; suffix: string; targets: string[] }[] = [];
  for (const cfg of ['tsconfig.json', 'jsconfig.json']) {
    const p = join(root, cfg);
    if (!existsSync(p)) continue;
    try {
      const j = JSON.parse(
        readFileSync(p, 'utf8')
          .replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '')
          .replace(/,(\s*[}\]])/g, '$1'),
      );
      const co = j.compilerOptions ?? {};
      baseUrl = posix.normalize(co.baseUrl ?? '.').replace(/^\.$/, '');
      for (const [k, v] of Object.entries<string[]>(co.paths ?? {})) {
        const star = k.indexOf('*');
        pathMaps.push({
          prefix: star < 0 ? k : k.slice(0, star),
          suffix: star < 0 ? '' : k.slice(star + 1),
          targets: v.map((t) => t.replace('*', '\u0000')),
        });
      }
    } catch {
      /* ignore malformed config */
    }
    break;
  }

  // ---- go.mod modules (module path -> dir) ---------------------------------------------------
  const goModules: { path: string; dir: string }[] = [];
  for (const f of files) {
    if (posix.basename(f) !== 'go.mod') continue;
    const m = /^module\s+(\S+)/m.exec(readFileSync(join(root, f), 'utf8'));
    if (m) goModules.push({ path: m[1], dir: dirOf(f) });
  }
  goModules.sort((a, b) => b.path.length - a.path.length);
  const goPkgFiles = new Map<string, string[]>();
  for (const f of files)
    if (f.endsWith('.go') && !f.endsWith('_test.go')) {
      const d = dirOf(f);
      (goPkgFiles.get(d) ?? goPkgFiles.set(d, []).get(d)!).push(f);
    }

  // ---- helpers ---------------------------------------------------------------------------------
  const tryJs = (base: string): string | undefined => {
    base = posix.normalize(base);
    if (has(base)) return base;
    // TS convention: import './x.js' really means ./x.ts
    const m = /^(.*)\.(js|jsx|mjs|cjs)$/.exec(base);
    if (m) for (const e of ['.ts', '.tsx', '.mts', '.cts']) if (has(m[1] + e)) return m[1] + e;
    for (const e of JS_EXTS) if (has(base + e)) return base + e;
    for (const e of JS_EXTS) if (has(posix.join(base, 'index' + e))) return posix.join(base, 'index' + e);
  };

  const pkgName = (spec: string) => (spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]);

  const resolveJs = (from: string, spec: string): Resolved => {
    if (spec.startsWith('.')) {
      const r = tryJs(posix.join(dirOf(from), spec));
      return { files: r ? [r] : [] };
    }
    if (spec.startsWith('/')) {
      const r = tryJs(spec.slice(1));
      return { files: r ? [r] : [] };
    }
    for (const pm of pathMaps) {
      if (
        spec.startsWith(pm.prefix) &&
        spec.endsWith(pm.suffix) &&
        spec.length >= pm.prefix.length + pm.suffix.length
      ) {
        const mid = spec.slice(pm.prefix.length, spec.length - pm.suffix.length);
        for (const t of pm.targets) {
          const r = tryJs(posix.join(baseUrl, t.replace('\u0000', mid)));
          if (r) return { files: [r] };
        }
      }
    }
    if (baseUrl !== '' || existsSync(join(root, 'tsconfig.json'))) {
      const r = tryJs(posix.join(baseUrl, spec));
      if (r) return { files: [r] };
    }
    const bare = spec.replace(/^node:/, '');
    return {
      files: [],
      external: { name: pkgName(spec), stdlib: spec.startsWith('node:') || nodeStd.has(bare.split('/')[0]) },
    };
  };

  const pyModule = (modPath: string): string | undefined => {
    if (has(modPath + '.py')) return modPath + '.py';
    if (has(posix.join(modPath, '__init__.py'))) return posix.join(modPath, '__init__.py');
  };

  const resolvePy = (from: string, spec: string, names: string[]): Resolved => {
    const dots = /^\.*/.exec(spec)![0].length;
    const rest = spec.slice(dots).replace(/\./g, '/');
    const bases: string[] = [];
    if (dots > 0) {
      let d = dirOf(from);
      for (let i = 1; i < dots; i++) d = dirOf(d);
      bases.push(d);
    } else {
      // absolute: repo root, src/, and every ancestor of the importing file
      bases.push('', 'src');
      for (let d = dirOf(from); d !== ''; d = dirOf(d)) bases.push(d);
    }
    const out: string[] = [];
    for (const b of bases) {
      const mod = rest ? posix.join(b, rest) : b;
      const m = rest || dots ? pyModule(mod) : undefined;
      // `from pkg import submodule` -> submodule files
      const subs = names
        .filter((n) => n !== '*')
        .map((n) => pyModule(posix.join(mod, n)))
        .filter((x): x is string => !!x);
      if (subs.length) out.push(...subs);
      if (m && !subs.length) out.push(m);
      if (out.length) break;
    }
    if (out.length) return { files: [...new Set(out)] };
    if (dots > 0) return { files: [] };
    const top = spec.split('.')[0];
    return { files: [], external: { name: top, stdlib: pyStd.has(top) } };
  };

  const resolveGo = (spec: string): Resolved => {
    for (const m of goModules)
      if (spec === m.path || spec.startsWith(m.path + '/')) {
        const dir = posix.join(m.dir, spec.slice(m.path.length + 1));
        const normalized = dir === '.' ? '' : dir;
        if (goPkgFiles.has(normalized)) return { files: goPkgFiles.get(normalized)!, dir: normalized };
      }
    return { files: [], external: { name: spec, stdlib: !spec.split('/')[0].includes('.') } };
  };

  const resolveWeb = (from: string, spec: string): Resolved => {
    if (/^([a-z]+:)?\/\//i.test(spec) || spec.startsWith('data:'))
      return { files: [], external: { name: spec, stdlib: false } };
    const clean = spec.split(/[?#]/)[0];
    const p = clean.startsWith('/') ? clean.slice(1) : posix.join(dirOf(from), clean);
    const n = posix.normalize(p);
    return { files: has(n) ? [n] : [] };
  };

  return {
    resolve(from, lang, spec, names) {
      switch (lang) {
        case 'python':
          return resolvePy(from, spec, names);
        case 'go':
          return resolveGo(spec);
        case 'html':
        case 'css':
          return resolveWeb(from, spec);
        default:
          return resolveJs(from, spec);
      }
    },
  };
}
