import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzip } from 'node:zlib';
import { promisify } from 'node:util';
import { configHome } from '../state.js';
import { analyze, type CachedFile, type Options } from './analyze.js';
import type { Graph } from './types.js';

/**
 * The per-file reading cache, kept on disk so a restart does not start from scratch.
 *   <config>/codemap/parse/<hash of the project's full path>.json.gz
 * Safe by construction: it is only used when it was written by this very version of the readers (their source files' names, sizes and
 * dates are part of the stamp), every entry is still checked against the file's size and date, a damaged file is ignored, and it is
 * written to a temporary name and renamed, so two CodeMaps on one project can never leave half a file behind.
 */
const FORMAT = 1;

let stampCache: string | undefined;
/** Changes whenever the code that reads files changes (a new release, or an edit while developing). */
export function readerStamp(): string {
  if (stampCache) return stampCache;
  const here = dirname(fileURLToPath(import.meta.url));
  const h = createHash('sha1').update(`format ${FORMAT}`);
  for (const dir of [here, join(here, 'langs'), join(here, '..', 'shared')]) {
    try {
      for (const f of readdirSync(dir)
        .filter((x) => /\.(ts|js)$/.test(x) && !x.endsWith('.d.ts'))
        .sort()) {
        const s = statSync(join(dir, f));
        h.update(`${f}:${s.size}:${Math.round(s.mtimeMs)};`);
      }
    } catch {
      /* a missing folder just means a different stamp */
    }
  }
  try {
    h.update(readFileSync(join(here, '..', '..', 'package.json'), 'utf8'));
  } catch {
    /* ignore */
  }
  return (stampCache = h.digest('hex').slice(0, 16));
}

/** Off when asked to, and under the test runner unless a test names its own CODEMAP_HOME (so tests never write into your real config folder). */
const disabled = (): boolean =>
  !!process.env.CODEMAP_NO_DISK_CACHE || (!!process.env.NODE_TEST_CONTEXT && !process.env.CODEMAP_HOME);

export const cacheFile = (project: string): string =>
  join(configHome(), 'parse', createHash('sha1').update(resolve(project)).digest('hex').slice(0, 16) + '.json.gz');

/** What was saved for this project, or an empty cache when there is nothing usable. Never throws. */
export function loadParseCache(project: string): Map<string, CachedFile> {
  const out = new Map<string, CachedFile>();
  if (disabled()) return out;
  try {
    const p = cacheFile(project);
    if (!existsSync(p)) return out;
    const j = JSON.parse(gunzipSync(readFileSync(p)).toString('utf8'));
    if (j?.stamp !== readerStamp() || j.project !== resolve(project) || typeof j.files !== 'object' || j.files === null)
      return out;
    for (const [f, e] of Object.entries(j.files as Record<string, CachedFile>)) {
      if (e && typeof e.size === 'number' && typeof e.mtimeMs === 'number' && typeof e.maxBytes === 'number')
        out.set(f, e);
    }
  } catch {
    out.clear();
  }
  return out;
}

const gzipAsync = promisify(gzip);

/** Save the cache without blocking the server (best effort: a read-only disk just means a slower next start). */
export async function saveParseCache(project: string, cache: Map<string, CachedFile>): Promise<void> {
  if (disabled()) return;
  const p = cacheFile(project);
  const tmp = `${p}.${process.pid}.${Date.now()}.tmp`;
  try {
    mkdirSync(dirname(p), { recursive: true, mode: 0o700 });
    const body = await gzipAsync(
      JSON.stringify({ stamp: readerStamp(), project: resolve(project), files: Object.fromEntries(cache) }),
    );
    await writeFile(tmp, body, { mode: 0o600 });
    await rename(tmp, p);
  } catch {
    await unlink(tmp).catch(() => {});
  }
}

/** analyze() with the on-disk cache: reads what was saved, re-reads only changed files, and saves again when something new was read. */
export async function analyzeCached(project: string, opts: Options = {}): Promise<Graph> {
  const cache = opts.cache ?? loadParseCache(project);
  const before = new Map(cache);
  const g = await analyze(project, { ...opts, cache });
  if (cache.size !== before.size || [...cache].some(([k, v]) => before.get(k) !== v))
    await saveParseCache(project, cache);
  return g;
}
