import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { analyze, type CachedFile, type Options } from './analyzer/analyze.js';
import { configHome } from './state.js';
import { extractTree, gitRun } from './repo.js';
import { buildIndex } from './shared/query.js';
import { compare, type DiffResult, type Side } from './shared/diff.js';

/**
 * "What did this change do?" for a project that lives in a git repository: the version you started from (the base) is read out of git
 * WITHOUT a checkout (the same safe extraction as for downloaded repositories) and compared with what is on disk now, uncommitted work
 * included. Nothing in your working folder is touched.
 */
export class NotARepoError extends Error {}
export interface ChangesMeta {
  project: string;
  baseRef: string;
  baseCommit: string;
  head: string;
  prefix: string;
}
export interface ChangesOptions {
  project: string;
  base?: string;
  head?: string;
  analysis?: Options;
  onProgress?: (m: string) => void;
  cacheRoot?: string;
}

const REV = /^[A-Za-z0-9][A-Za-z0-9._/@^~+-]*$/;
const MAX_CACHED = 8;
const run = async (cwd: string, args: string[], timeoutMs = 60_000) => {
  const r = await gitRun(args, { cwd, allowLocal: true, timeoutMs });
  return { ok: r.code === 0, out: r.out.toString('utf8').trim(), err: r.err.trim() };
};

/** The base to compare against when none was named: where this branch left main (or master), else the last commit (so: just your uncommitted work). */
async function defaultBase(root: string): Promise<{ ref: string; commit: string }> {
  for (const cand of ['origin/HEAD', 'origin/main', 'origin/master', 'main', 'master']) {
    const v = await run(root, ['rev-parse', '--verify', '-q', `${cand}^{commit}`]);
    if (!v.ok) continue;
    const mb = await run(root, ['merge-base', 'HEAD', cand]);
    if (mb.ok && /^[0-9a-f]{40,64}$/.test(mb.out)) {
      const here = await run(root, ['rev-parse', '--verify', 'HEAD^{commit}']);
      return here.ok && here.out === mb.out
        ? { ref: 'HEAD (your uncommitted changes)', commit: mb.out }
        : { ref: `${cand} (where this branch started)`, commit: mb.out }; // on main itself there is no "where it started": just the work not committed yet
    }
  }
  const h = await run(root, ['rev-parse', '--verify', 'HEAD^{commit}']);
  if (!h.ok) throw new Error('This repository has no commits yet, so there is nothing to compare against.');
  return { ref: 'HEAD (your uncommitted changes)', commit: h.out };
}

async function resolveRev(root: string, rev: string): Promise<{ ref: string; commit: string }> {
  if (!REV.test(rev) || rev.length > 200 || rev.includes('..'))
    throw new Error(`"${rev}" is not a valid branch, tag or commit.`);
  const v = await run(root, ['rev-parse', '--verify', '-q', `${rev}^{commit}`]);
  if (!v.ok || !/^[0-9a-f]{40,64}$/.test(v.out)) throw new Error(`Git does not know "${rev}" in this repository.`);
  return { ref: rev, commit: v.out };
}

/** Which files git saw renamed between two versions: base path -> head path, relative to the project folder. */
async function renamesBetween(
  root: string,
  prefix: string,
  baseCommit: string,
  headCommit?: string,
): Promise<Map<string, string>> {
  const r = await gitRun(
    [
      'diff',
      '--name-status',
      '-M',
      '-z',
      '--no-ext-diff',
      '--no-textconv',
      baseCommit,
      ...(headCommit ? [headCommit] : []),
    ],
    { cwd: root, allowLocal: true, timeoutMs: 60_000 },
  );
  const out = new Map<string, string>();
  if (r.code !== 0) return out;
  const t = r.out.toString('utf8').split('\0');
  for (let i = 0; i < t.length; i++) {
    const st = t[i];
    if (!st) continue;
    if (st[0] === 'R' || st[0] === 'C') {
      const from = t[i + 1],
        to = t[i + 2];
      i += 2;
      if (st[0] === 'R' && from && to && from.startsWith(prefix) && to.startsWith(prefix))
        out.set(from.slice(prefix.length), to.slice(prefix.length));
    } else i += 1;
  }
  return out;
}

const tidy = (root: string) => {
  // keep only the newest few extracted versions
  try {
    const all = readdirSync(root)
      .map((n) => ({ n, t: statSync(join(root, n)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    for (const x of all.slice(MAX_CACHED)) rmSync(join(root, x.n), { recursive: true, force: true });
  } catch {
    /* nothing to tidy */
  }
};

/** A commit's files, extracted (once) into the cache; returns the folder that corresponds to the project folder. */
async function versionDir(
  root: string,
  gitDir: string,
  prefix: string,
  commit: string,
  cacheRoot: string,
  maxFileKB?: number,
): Promise<string> {
  const key = createHash('sha256').update(`${gitDir}\0${commit}\0${prefix}`).digest('hex').slice(0, 20);
  const dest = join(cacheRoot, key, 'tree');
  if (!existsSync(join(cacheRoot, key, 'done'))) {
    mkdirSync(join(cacheRoot, key), { recursive: true, mode: 0o700 });
    await extractTree({
      gitDir,
      commit,
      subdir: prefix ? prefix.replace(/\/$/, '') : undefined,
      dest,
      maxBytes: 500 * 1024 * 1024,
      maxFileBytes: (maxFileKB ?? 1000) * 1024,
      maxFiles: 100_000,
      timeoutMs: 5 * 60_000,
      allowLocal: true,
    });
    writeFileSync(join(cacheRoot, key, 'done'), commit);
    tidy(cacheRoot);
  }
  const dir = join(dest, prefix.replace(/\/$/, ''));
  mkdirSync(dir, { recursive: true });
  return dir;
}

export async function compareProject(o: ChangesOptions): Promise<{ result: DiffResult; meta: ChangesMeta }> {
  const project = resolve(o.project),
    say = o.onProgress ?? (() => {});
  const top = await run(project, ['rev-parse', '--show-toplevel']);
  if (!top.ok)
    throw new NotARepoError(
      'This folder is not inside a git repository, so there is nothing to compare against. (A repository opened by link has no history here either.)',
    );
  const gitDir = (await run(project, ['rev-parse', '--absolute-git-dir'])).out,
    root = top.out;
  const prefix = (await run(project, ['rev-parse', '--show-prefix'])).out; // "sub/" when the project is a folder of the repository
  const cacheRoot = o.cacheRoot ?? join(configHome(), 'diff');

  say('Finding the version to compare with…');
  const base = o.base ? await resolveRev(project, o.base) : await defaultBase(project);
  const head = o.head ? await resolveRev(project, o.head) : undefined;
  say(`Reading ${base.ref} out of git (no checkout)…`);
  const baseDir = await versionDir(root, gitDir, prefix, base.commit, cacheRoot, o.analysis?.maxFileKB);
  const headDir = head
    ? await versionDir(root, gitDir, prefix, head.commit, cacheRoot, o.analysis?.maxFileKB)
    : project;
  // your own settings (what to ignore) apply to the old version too
  for (const dir of head ? [baseDir, headDir] : [baseDir]) {
    const cfg = join(project, 'codemap.config.json');
    if (existsSync(cfg))
      try {
        copyFileSync(cfg, join(dir, 'codemap.config.json'));
      } catch {
        /* ignore */
      }
  }

  const renames = await renamesBetween(root, prefix, base.commit, head?.commit);
  const side = async (dir: string, label: string): Promise<Side> => {
    say(`Reading ${label}…`);
    const g = await analyze(dir, { ...o.analysis, cache: new Map<string, CachedFile>() });
    return {
      g,
      ix: buildIndex(g),
      read: (p) => {
        try {
          return readFileSync(join(dir, p), 'utf8');
        } catch {
          return undefined;
        }
      },
    };
  };
  const b = await side(baseDir, 'the old version'),
    h = await side(headDir, head ? head.ref : 'your current code');
  say('Comparing…');
  const result = compare({ base: b, head: h, renames });
  return {
    result,
    meta: { project, baseRef: base.ref, baseCommit: base.commit, head: head ? head.ref : 'working tree', prefix },
  };
}

/**
 * The same comparison for a downloaded pull / merge request: both versions are commits inside the private download (no working tree).
 * The head side is the PR's own code; the base side is where it branched off the default branch.
 */
export async function compareCommits(o: {
  gitDir: string;
  baseCommit: string;
  headCommit: string;
  subdir?: string;
  baseLabel: string;
  headLabel: string;
  project: string;
  analysis?: Options;
  onProgress?: (m: string) => void;
  cacheRoot?: string;
}): Promise<{ result: DiffResult; meta: ChangesMeta }> {
  const say = o.onProgress ?? (() => {});
  const commit = /^[0-9a-f]{40,64}$/;
  if (!commit.test(o.baseCommit) || !commit.test(o.headCommit)) throw new Error('Not a valid commit.');
  const prefix = o.subdir ? `${o.subdir.replace(/^\/+|\/+$/g, '')}/` : '';
  const cacheRoot = o.cacheRoot ?? join(configHome(), 'diff');
  say(`Reading ${o.baseLabel}…`);
  const baseDir = await versionDir(o.gitDir, o.gitDir, prefix, o.baseCommit, cacheRoot, o.analysis?.maxFileKB);
  const headDir = await versionDir(o.gitDir, o.gitDir, prefix, o.headCommit, cacheRoot, o.analysis?.maxFileKB);
  const renames = await renamesBetween(o.gitDir, prefix, o.baseCommit, o.headCommit);
  const side = async (dir: string, label: string): Promise<Side> => {
    say(`Reading ${label}…`);
    const g = await analyze(dir, { ...o.analysis, cache: new Map<string, CachedFile>() });
    return {
      g,
      ix: buildIndex(g),
      read: (p) => {
        try {
          return readFileSync(join(dir, p), 'utf8');
        } catch {
          return undefined;
        }
      },
    };
  };
  const b = await side(baseDir, 'the old version'),
    h = await side(headDir, o.headLabel);
  say('Comparing…');
  const result = compare({ base: b, head: h, renames });
  return {
    result,
    meta: { project: o.project, baseRef: o.baseLabel, baseCommit: o.baseCommit, head: o.headLabel, prefix },
  };
}
