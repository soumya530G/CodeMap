import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  chmodSync,
} from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { configHome } from './state.js';
import { langOf } from './analyzer/walk.js';

/**
 * Open a repository by link: download it with plain git into a private cache folder, and analyse that copy like a local project.
 *
 * Safety design (the repository is untrusted):
 *   - nothing from it is ever run (no hooks, no checkout scripts, no build);
 *   - NO normal checkout: git only downloads the repository data. We list what is in it ourselves and write out only plain
 *     code files we choose, to paths we have checked, into a folder we made; symlinks, submodules, `..` paths and `.git` entries
 *     are never written, so the repository cannot choose where anything lands;
 *   - only https and ssh links; git's other transports (`ext::` runs commands, `file://` reads local disks) are refused;
 *   - no password prompts, no redirects to other hosts, no submodules, objects are verified;
 *   - size, file-count and time limits, and one clear message when git cannot sign in.
 */
export interface RepoSpec {
  url: string; // what git is given (no password or token in it)
  display: string; // host/owner/repo, safe to show
  host: string;
  name: string;
  ref?: string; // branch, tag or commit from the link (/tree/<ref>)
  subdir?: string; // a folder of the repository (/tree/<ref>/<folder>)
  pr?: { kind: 'pull' | 'merge'; number: number }; // a pull / merge request link: the code is the PR's version, and Diff compares it with where it branched off
  key: string; // names the cache folder
}
export interface PrMeta {
  kind: 'pull' | 'merge';
  number: number;
  baseCommit: string;
  headCommit: string;
  baseBranch: string;
}
export interface RepoMeta {
  pr?: PrMeta;
  url: string;
  display: string;
  name: string;
  ref?: string;
  subdir?: string;
  commit: string;
  fetchedAt: string;
  files: number;
  bytes: number;
  skipped: { symlinks: number; submodules: number; unsafe: number; notCode: number; tooBig: number };
}
export interface FetchOptions {
  maxBytes?: number; // the download may not grow past this (default 500 MB)
  maxFileKB?: number; // code files bigger than this are left out (default 1000)
  maxFiles?: number; // at most this many files are written (default 50000)
  timeoutMs?: number; // default 10 minutes
  reuseMs?: number; // a copy fetched this recently is used as it is (default 0: always ask the server)
  onProgress?: (p: { phase: 'downloading' | 'extracting'; pct?: number; message: string }) => void;
  allowLocal?: boolean; // TESTS ONLY: allows file:// links
  cacheRoot?: string;
}

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const HOST = /^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$/;
const SEG = /^[A-Za-z0-9._~+@%-]+$/;
const REF = /^[A-Za-z0-9][A-Za-z0-9._/@+-]*$/;

/** Is this text meant to be a link (rather than a folder on disk)? */
export const looksLikeLink = (s: string) =>
  /^[a-z][a-z0-9+.-]*:\/\//i.test(s) ||
  /^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:/.test(s) ||
  /^(ext|fd)::/i.test(s) ||
  /^(file|git|http|ftp|ssh):/i.test(s);

/** Read a link and decide whether it is safe to give to git. Returns the cleaned spec, or the reason it was refused. */
export function parseRepoLink(input: string, opts: { allowLocal?: boolean } = {}): RepoSpec | { error: string } {
  const text = input.trim();
  if (!text) return { error: 'Paste the link of a repository.' };
  if (text.length > 500) return { error: 'That link is too long.' };
  if (CONTROL.test(text) || /\s/.test(text))
    return { error: 'That does not look like a link (it has spaces or hidden characters).' };
  if (text.startsWith('-')) return { error: 'That does not look like a link.' };
  const only =
    'Only https and ssh links are allowed (for example https://github.com/owner/repo or git@github.com:owner/repo.git).';

  if (opts.allowLocal && /^file:\/\//i.test(text)) {
    // (tests only) file:///path/repo.git#pull/5 or #merge/3 stands for a pull / merge request of that repository
    const m = /^([^#]*)(?:#(pull|merge)\/(\d{1,9}))?$/.exec(text);
    if (!m) return { error: 'That does not look like a link.' };
    const [, base, kind, num] = m,
      pr = kind ? { kind: kind as 'pull' | 'merge', number: Number(num) } : undefined;
    const name =
      base
        .replace(/\/+$/, '')
        .split('/')
        .pop()!
        .replace(/\.git$/, '') || 'repo';
    return { url: base, display: name, host: 'local', name, pr, key: keyOf(base, prTag(pr), undefined) };
  }
  // scp-style: git@host:owner/repo.git
  const scp = /^([A-Za-z0-9._-]+)@([A-Za-z0-9.-]+):(?!\/)([A-Za-z0-9._~+@%/-]+)$/.exec(text);
  if (scp) {
    const [, user, host, path] = scp;
    if (!HOST.test(host) || path.split('/').some((s) => s === '..' || s === '.'))
      return { error: 'That does not look like a repository link.' };
    const clean = path.replace(/\/+$/, '').replace(/\.git$/, '');
    const name = clean.split('/').pop() || host;
    return {
      url: text,
      display: `${host}/${clean}`,
      host,
      name,
      key: keyOf(`${user}@${host}:${clean}`, undefined, undefined),
    };
  }
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    return { error: /^[./~]/.test(text) ? 'That is a folder path, not a link.' : 'That does not look like a link.' };
  }
  if (u.protocol !== 'https:' && u.protocol !== 'ssh:') return { error: only };
  if (!HOST.test(u.hostname)) return { error: 'That link has an unusual host name, so it was refused.' };
  const segs = u.pathname.split('/').filter(Boolean);
  if (segs.length < 2 || segs.some((s) => !SEG.test(s) || s === '..' || s === '.'))
    return { error: 'That link does not point at a repository (expected host/owner/repo).' };

  // the repository part, then optional  /tree/<ref>/<folder>  |  /pull/N  |  /-/merge_requests/N
  let repoSegs = segs,
    ref: string | undefined,
    subdir: string | undefined,
    pr: RepoSpec['pr'];
  const dash = segs.indexOf('-');
  const cut = (i: number) => segs.slice(0, i);
  const treeAt = segs.findIndex((s, i) => (s === 'tree' || s === 'src') && i >= 2 && i < segs.length - 1);
  if (segs.some((s, i) => s === 'pull-requests' && i >= 2 && /^\d+$/.test(segs[i + 1] ?? '')))
    return { error: 'Bitbucket is not supported for pull requests.' };
  const PRNUM = /^[1-9]\d{0,8}$/; // a plain number: it ends up in a git refspec, so nothing else is allowed through
  if (
    segs.some(
      (s, i) =>
        (s === 'pull' || s === 'pulls' || (s === 'merge_requests' && dash > 0 && i > dash)) &&
        i >= 2 &&
        segs[i + 1] !== undefined &&
        !PRNUM.test(segs[i + 1]),
    )
  )
    return { error: 'That pull request number was refused (it has to be a plain number).' };
  const pullAt = segs.findIndex((s, i) => (s === 'pull' || s === 'pulls') && i >= 2 && PRNUM.test(segs[i + 1] ?? ''));
  const mrAt =
    dash > 0 ? segs.findIndex((s, i) => s === 'merge_requests' && i > dash && PRNUM.test(segs[i + 1] ?? '')) : -1;
  if (pullAt >= 0) {
    repoSegs = cut(pullAt);
    pr = { kind: 'pull', number: Number(segs[pullAt + 1]) };
  } else if (mrAt >= 0) {
    repoSegs = cut(dash);
    pr = { kind: 'merge', number: Number(segs[mrAt + 1]) };
  } else if (treeAt >= 0) {
    repoSegs = cut(treeAt);
    const rest = segs.slice(treeAt + 1);
    if (segs[treeAt] === 'src' && (rest[0] === 'branch' || rest[0] === 'tag' || rest[0] === 'commit')) rest.shift(); // Gitea / Forgejo: /src/branch/main/dir
    ref = rest[0];
    subdir = rest.slice(1).join('/') || undefined;
    if (ref && !REF.test(ref)) return { error: 'That branch or tag name was refused.' };
  }
  const path = repoSegs.join('/').replace(/\.git$/, '');
  const name = repoSegs[repoSegs.length - 1].replace(/\.git$/, '');
  const user = u.protocol === 'ssh:' && u.username ? `${u.username}@` : '';
  const port = u.port ? `:${u.port}` : '';
  const url = `${u.protocol}//${user}${u.hostname}${port}/${path}`; // a password or token in the link is dropped here; a trailing .git is dropped so both spellings share one cache
  return {
    url,
    display: `${u.hostname}/${path}`,
    host: u.hostname,
    name,
    ref,
    subdir,
    pr,
    key: keyOf(url, pr ? prTag(pr) : ref, subdir),
  };
}

/** A pull / merge request viewer says so in its name (tab title, badge, Welcome box). */
export const prNames = (display: string, name: string, pr?: { kind: string; number: number }) => {
  const tag = pr ? `${pr.kind === 'pull' ? 'PR #' : 'MR !'}${pr.number}` : '';
  return pr ? { display: `${display} · ${tag}`, name: `${name} ${tag}` } : { display, name };
};
export const repoKey = (url: string, ref?: string, subdir?: string, pr?: RepoSpec['pr']) =>
  keyOf(url, pr ? prTag(pr) : ref, subdir);
const prTag = (pr?: { kind: string; number: number }) => (pr ? `pr:${pr.kind}:${pr.number}` : undefined);
const keyOf = (url: string, ref?: string, subdir?: string) =>
  createHash('sha256')
    .update(`${url}\0${ref ?? ''}\0${subdir ?? ''}`)
    .digest('hex')
    .slice(0, 20);

/** Check a ref or folder given by a person (flags, not from a link). */
export function cleanRef(ref: string | undefined): string | { error: string } | undefined {
  if (ref === undefined || ref === '') return undefined;
  return REF.test(ref) && ref.length <= 200 && !ref.includes('..')
    ? ref
    : { error: `"${ref}" is not a valid branch, tag or commit.` };
}
export function cleanSubdir(dir: string | undefined): string | { error: string } | undefined {
  if (dir === undefined || dir === '') return undefined;
  const d = dir.replace(/^\/+|\/+$/g, '');
  return d.split('/').every((s) => SEG.test(s) && s !== '..' && s !== '.') && d.length <= 500
    ? d
    : { error: `"${dir}" is not a valid folder.` };
}

// ───────────────────────────── the cache ─────────────────────────────

export const cacheRoot = () => join(configHome(), 'repos');
const dirSize = (dir: string): number => {
  let total = 0;
  try {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      total += e.isDirectory() ? dirSize(p) : e.isFile() ? statSync(p).size : 0;
    }
  } catch {
    /* gone or unreadable */
  }
  return total;
};
export function listRepos(root = cacheRoot()): (RepoMeta & { key: string; sizeBytes: number })[] {
  if (!existsSync(root)) return [];
  const out: (RepoMeta & { key: string; sizeBytes: number })[] = [];
  for (const k of readdirSync(root)) {
    try {
      const m = JSON.parse(readFileSync(join(root, k, 'meta.json'), 'utf8')) as RepoMeta;
      out.push({ ...m, key: k, sizeBytes: dirSize(join(root, k)) });
    } catch {
      /* not a finished copy */
    }
  }
  return out.sort((a, b) => b.fetchedAt.localeCompare(a.fetchedAt));
}
export function removeRepo(key: string, root = cacheRoot()): boolean {
  if (!/^[0-9a-f]{20}$/.test(key)) return false;
  const dir = join(root, key);
  if (!existsSync(dir)) return false;
  rmSync(dir, { recursive: true, force: true });
  return true;
}
export const clearRepos = (root = cacheRoot()) => {
  let n = 0;
  for (const r of listRepos(root)) if (removeRepo(r.key, root)) n++;
  return n;
};

// ───────────────────────────── git, under restraint ─────────────────────────────

/** Settings every git call gets, on top of the user's own (their credentials and SSH setup are kept). */
const gitFlags = (allowLocal: boolean) => [
  '-c',
  'protocol.allow=never',
  '-c',
  'protocol.https.allow=always',
  '-c',
  'protocol.ssh.allow=always',
  ...(allowLocal ? ['-c', 'protocol.file.allow=always'] : []),
  '-c',
  'core.hooksPath=/dev/null',
  '-c',
  'core.fsmonitor=false',
  '-c',
  'core.symlinks=false',
  '-c',
  'http.followRedirects=initial',
  '-c',
  'submodule.recurse=false',
  '-c',
  'fetch.recurseSubmodules=false',
  '-c',
  'transfer.fsckObjects=true',
  '-c',
  'advice.detachedHead=false',
  '-c',
  'gc.auto=0',
];
const gitEnv = (allowLocal: boolean): NodeJS.ProcessEnv => ({
  ...process.env,
  GIT_TERMINAL_PROMPT: '0',
  GCM_INTERACTIVE: 'never',
  GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? 'ssh -o BatchMode=yes',
  GIT_ALLOW_PROTOCOL: allowLocal ? 'https:ssh:file' : 'https:ssh',
  GIT_NO_LAZY_FETCH: '1',
  GIT_OPTIONAL_LOCKS: '0',
  LC_ALL: 'C',
});

interface Run {
  code: number | null;
  out: Buffer;
  err: string;
  killed?: 'timeout' | 'size';
}
function runGit(
  args: string[],
  o: {
    cwd?: string;
    allowLocal: boolean;
    timeoutMs: number;
    onStderr?: (s: string) => void;
    watch?: { dir: string; maxBytes: number };
    input?: Buffer | string;
  },
): Promise<Run> {
  return new Promise((ok) => {
    const p = spawn('git', [...gitFlags(o.allowLocal), ...args], {
      cwd: o.cwd,
      env: gitEnv(o.allowLocal),
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const chunks: Buffer[] = [];
    let err = '';
    let killed: Run['killed'];
    const timer = setTimeout(() => {
      killed = 'timeout';
      p.kill('SIGKILL');
    }, o.timeoutMs);
    const watcher = o.watch
      ? setInterval(() => {
          if (dirSize(o.watch!.dir) > o.watch!.maxBytes) {
            killed = 'size';
            p.kill('SIGKILL');
          }
        }, 400)
      : undefined;
    p.stdout.on('data', (d) => chunks.push(d));
    p.stderr.on('data', (d) => {
      const s = String(d);
      err = (err + s).slice(-8000);
      o.onStderr?.(s);
    });
    p.on('error', (e) => {
      clearTimeout(timer);
      if (watcher) clearInterval(watcher);
      ok({ code: -1, out: Buffer.alloc(0), err: String(e.message) });
    });
    p.on('close', (code) => {
      clearTimeout(timer);
      if (watcher) clearInterval(watcher);
      ok({ code, out: Buffer.concat(chunks), err, killed });
    });
    if (o.input !== undefined) p.stdin.end(o.input);
    else p.stdin.end();
  });
}

/** What went wrong, in words a person can act on. */
export function explainGitFailure(err: string, display: string): string {
  const e = err.toLowerCase();
  if (
    /could not read username|terminal prompts disabled|authentication failed|permission denied|publickey|403|401|access denied/.test(
      e,
    )
  )
    return `Git could not sign in to ${display}. CodeMap never asks for passwords or tokens: it uses your own git setup. If "git clone" of this link works in your terminal it will work here; for a private repository set up an SSH key or your git credentials first. Also check the link: GitHub reports a mistyped link the same way.`;
  if (/host key verification failed/.test(e))
    return `SSH does not know this host yet. Connect to it once in a terminal (ssh ${display.split('/')[0]}), accept its key, then try again.`;
  if (/repository not found|not found|does not appear to be a git repository|could not read from remote/.test(e))
    return `Git could not find ${display}. Check the link (a private repository also looks like "not found" when you are not signed in).`;
  if (/could not resolve host|unable to access|network is unreachable|timed out|connection refused/.test(e))
    return `Could not reach the server for ${display}. Check your connection and the link.`;
  if (/couldn't find remote ref|invalid refspec|unknown revision|not a valid object/.test(e))
    return `That branch, tag or commit was not found in ${display}.`;
  if (/protocol .* is not allowed|transport .* not allowed/.test(e))
    return 'That kind of link is not allowed (only https and ssh).';
  const last = err.trim().split('\n').filter(Boolean).pop() ?? 'unknown error';
  return `Git could not download ${display}: ${last.replace(/[\u0000-\u001f]/g, ' ').slice(0, 200)}`;
}

/** A path inside the repository that is safe to write to disk under our own folder. */
export function safeRelPath(p: string): boolean {
  if (!p || p.length > 4096 || CONTROL.test(p) || p.includes('\\') || p.startsWith('/')) return false;
  for (const seg of p.split('/')) {
    if (!seg || seg === '.' || seg === '..' || seg.length > 255) return false;
    const low = seg.toLowerCase();
    if (
      low === '.git' ||
      low === 'git~1' ||
      low.startsWith('.git ') ||
      low.startsWith('.git.') ||
      /^\.git[\s.]*$/.test(low)
    )
      return false;
  }
  return true;
}

export interface ExtractOptions {
  gitDir: string;
  commit: string;
  subdir?: string;
  dest: string;
  maxBytes: number;
  maxFileBytes: number;
  maxFiles: number;
  timeoutMs: number;
  allowLocal: boolean;
  progress?: FetchOptions['onProgress'];
}
export interface Extracted {
  written: number;
  bytes: number;
  skipped: RepoMeta['skipped'];
}

/**
 * Write the plain code files of one commit into `dest`, without a checkout: list the tree, keep only regular files with safe paths in
 * languages we read, and write them ourselves. Used for downloaded repositories and for the "before" side of a comparison.
 */
export async function extractTree(o: ExtractOptions): Promise<Extracted> {
  const { gitDir, commit, subdir, dest, maxBytes, maxFileBytes, maxFiles, timeoutMs, allowLocal } = o;
  const progress = o.progress ?? (() => {});
  progress({ phase: 'extracting', message: 'Reading the file list…' });
  const ls = await runGit(
    ['--git-dir', gitDir, 'ls-tree', '-r', '-z', '--full-tree', commit, ...(subdir ? ['--', subdir] : [])],
    { allowLocal, timeoutMs: 120_000 },
  );
  if (ls.code !== 0) throw new Error('Could not list the files of that version.');
  const skipped = { symlinks: 0, submodules: 0, unsafe: 0, notCode: 0, tooBig: 0 };
  const picked: { oid: string; path: string }[] = [];
  for (const rec of ls.out.toString('utf8').split('\0')) {
    if (!rec) continue;
    const m = /^(\d{6}) (\w+) ([0-9a-f]{40,64})\t([\s\S]*)$/.exec(rec);
    if (!m) {
      skipped.unsafe++;
      continue;
    }
    const [, mode, type, oid, path] = m;
    if (mode === '120000') {
      skipped.symlinks++;
      continue;
    }
    if (mode === '160000' || type === 'commit') {
      skipped.submodules++;
      continue;
    }
    if (type !== 'blob' || (mode !== '100644' && mode !== '100755')) {
      skipped.unsafe++;
      continue;
    }
    if (!safeRelPath(path)) {
      skipped.unsafe++;
      continue;
    }
    if (subdir && !(path === subdir || path.startsWith(`${subdir}/`))) continue;
    if (!langOf(path) && !/\.(html?|css)$/i.test(path)) {
      skipped.notCode++;
      continue;
    }
    if (picked.length >= maxFiles) {
      skipped.tooBig++;
      continue;
    }
    picked.push({ oid, path });
  }
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true, mode: 0o700 });
  let bytes = 0,
    written = 0;
  try {
    const blobs = await new Promise<Buffer>((ok, fail) => {
      const p = spawn('git', [...gitFlags(allowLocal), '--git-dir', gitDir, 'cat-file', '--batch'], {
        env: gitEnv(allowLocal),
        shell: false,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      const chunks: Buffer[] = [];
      let total = 0;
      let dead = false;
      const timer = setTimeout(() => {
        dead = true;
        p.kill('SIGKILL');
        fail(new Error('Reading the files took too long.'));
      }, timeoutMs);
      p.stdout.on('data', (d) => {
        total += d.length;
        if (total > maxBytes) {
          dead = true;
          p.kill('SIGKILL');
          fail(new Error('The code files together are bigger than the limit.'));
        } else chunks.push(d);
      });
      p.on('error', (e) => {
        clearTimeout(timer);
        fail(e);
      });
      p.on('close', () => {
        clearTimeout(timer);
        if (!dead) ok(Buffer.concat(chunks));
      });
      p.stdin.end(picked.map((x) => x.oid).join('\n') + '\n');
    });
    let at = 0;
    for (const f of picked) {
      const nl = blobs.indexOf(10, at);
      if (nl < 0) break;
      const head = blobs.subarray(at, nl).toString().split(' ');
      if (head[1] === 'missing') {
        at = nl + 1;
        continue;
      }
      const size = Number(head[2]);
      const body = blobs.subarray(nl + 1, nl + 1 + size);
      at = nl + 1 + size + 1;
      if (size > maxFileBytes) {
        skipped.tooBig++;
        continue;
      }
      const out = resolve(dest, f.path);
      if (!out.startsWith(dest + sep)) {
        skipped.unsafe++;
        continue;
      } // (belt and braces: safeRelPath already refused these)
      mkdirSync(dirname(out), { recursive: true, mode: 0o700 });
      writeFileSync(out, body, { mode: 0o644 });
      bytes += size;
      written++;
      if (written % 200 === 0)
        progress({ phase: 'extracting', message: `Writing files… ${written} of ${picked.length}` });
    }
  } catch (e) {
    rmSync(dest, { recursive: true, force: true });
    throw e;
  }
  return { written, bytes, skipped };
}

/** Download and unpack a repository (see the design notes at the top). A failed first attempt leaves nothing behind. */
export async function fetchRepo(
  spec: RepoSpec,
  o: FetchOptions = {},
): Promise<{ dir: string; meta: RepoMeta; reused: boolean }> {
  const base = join(o.cacheRoot ?? cacheRoot(), spec.key);
  const had = existsSync(join(base, 'meta.json'));
  try {
    return await fetchRepoInner(spec, o);
  } catch (e) {
    if (!had) rmSync(base, { recursive: true, force: true });
    throw e;
  }
}

async function fetchRepoInner(
  spec: RepoSpec,
  o: FetchOptions,
): Promise<{ dir: string; meta: RepoMeta; reused: boolean }> {
  const maxBytes = o.maxBytes ?? 500 * 1024 * 1024,
    maxFileBytes = (o.maxFileKB ?? 1000) * 1024,
    maxFiles = o.maxFiles ?? 50_000,
    timeoutMs = o.timeoutMs ?? 10 * 60_000;
  const allowLocal = !!o.allowLocal;
  const okUrl =
    /^(https|ssh):\/\/[A-Za-z0-9]/.test(spec.url) ||
    /^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:[^:]/.test(spec.url) ||
    (allowLocal && /^file:\/\//.test(spec.url));
  if (!okUrl || /[\s\u0000-\u001f]/.test(spec.url) || spec.url.startsWith('-'))
    throw new Error('Only https and ssh links are allowed.');
  const root = o.cacheRoot ?? cacheRoot(),
    base = join(root, spec.key),
    gitDir = join(base, 'git'),
    treeDir = join(base, 'tree'),
    metaFile = join(base, 'meta.json');
  const progress = o.onProgress ?? (() => {});
  mkdirSync(base, { recursive: true, mode: 0o700 });
  try {
    chmodSync(root, 0o700);
    chmodSync(base, 0o700);
  } catch {
    /* not ours to change */
  }

  const existing: RepoMeta | undefined = (() => {
    try {
      return JSON.parse(readFileSync(metaFile, 'utf8'));
    } catch {
      return undefined;
    }
  })();
  const usable = () => join(treeDir, spec.subdir ?? '');
  if (existing && o.reuseMs && Date.now() - Date.parse(existing.fetchedAt) < o.reuseMs && existsSync(usable()))
    return { dir: usable(), meta: existing, reused: true };

  // 1. download the repository data (no working copy); for a pull / merge request: its head, and where it branched off the default branch
  if (!existsSync(join(gitDir, 'HEAD'))) {
    const init = await runGit(['init', '--bare', '--quiet', gitDir], { allowLocal, timeoutMs: 30_000 });
    if (init.code !== 0) throw new Error(`Could not prepare the download folder: ${init.err.trim().split('\n').pop()}`);
  }
  progress({ phase: 'downloading', pct: 0, message: `Connecting to ${spec.display}…` });
  const grab = (refspec: string, depth: number) =>
    fetchInto({ spec, gitDir, refspec, depth, allowLocal, timeoutMs, maxBytes, base, progress });
  let commit: string, prMeta: PrMeta | undefined;
  if (spec.pr) {
    const r = await fetchPrRefs(spec, spec.pr, { gitDir, allowLocal, timeoutMs, grab, progress });
    commit = r.headCommit;
    prMeta = r;
  } else {
    await grab(spec.ref ?? 'HEAD', 1);
    const rev = await runGit(['--git-dir', gitDir, 'rev-parse', '--verify', 'FETCH_HEAD^{commit}'], {
      allowLocal,
      timeoutMs: 30_000,
    });
    commit = rev.out.toString().trim();
    if (rev.code !== 0 || !/^[0-9a-f]{40,64}$/.test(commit))
      throw new Error('Git did not return a commit for that link.');
  }
  if (existing?.commit === commit && existing.pr?.baseCommit === prMeta?.baseCommit && existsSync(usable())) {
    const meta = { ...existing, fetchedAt: new Date().toISOString() };
    writeFileSync(metaFile, JSON.stringify(meta));
    return { dir: usable(), meta, reused: true };
  }

  // 2 + 3. list what is in it, pick the plain code files we are willing to write out, and write only those, ourselves, into a fresh folder
  const tmp = join(base, `tree.new-${process.pid}-${Date.now()}`);
  const { written, bytes, skipped } = await extractTree({
    gitDir,
    commit,
    subdir: spec.subdir,
    dest: tmp,
    maxBytes,
    maxFileBytes,
    maxFiles,
    timeoutMs,
    allowLocal,
    progress,
  });
  rmSync(treeDir, { recursive: true, force: true });
  renameSync(tmp, treeDir);
  const meta: RepoMeta = {
    pr: prMeta,
    url: spec.url,
    display: spec.display,
    name: spec.name,
    ref: spec.ref,
    subdir: spec.subdir,
    commit,
    fetchedAt: new Date().toISOString(),
    files: written,
    bytes,
    skipped,
  };
  writeFileSync(metaFile, JSON.stringify(meta));
  if (!existsSync(usable()))
    throw new Error(
      `${spec.display} has no code files${spec.subdir ? ` in ${spec.subdir}` : ''} that CodeMap can read.`,
    );
  return { dir: usable(), meta, reused: false };
}

/** One `git fetch` of one refspec into the private repository, with the size and time limits and a progress line. */
async function fetchInto(o: {
  spec: RepoSpec;
  gitDir: string;
  refspec: string;
  depth: number;
  allowLocal: boolean;
  timeoutMs: number;
  maxBytes: number;
  base: string;
  progress: NonNullable<FetchOptions['onProgress']>;
}): Promise<void> {
  const { spec, gitDir, maxBytes, timeoutMs } = o;
  const fetched = await runGit(
    [
      '--git-dir',
      gitDir,
      'fetch',
      '--depth',
      String(o.depth),
      '--no-tags',
      '--no-recurse-submodules',
      '--progress',
      '--',
      spec.url,
      o.refspec,
    ],
    {
      allowLocal: o.allowLocal,
      timeoutMs,
      watch: { dir: gitDir, maxBytes },
      onStderr: (s) => {
        const m = /(Receiving objects|Resolving deltas|Counting objects|Compressing objects):\s+(\d+)%/.exec(
          s.split('\r').filter(Boolean).pop() ?? '',
        );
        if (m) o.progress({ phase: 'downloading', pct: Number(m[2]), message: `${m[1]}… ${m[2]}%` });
      },
    },
  );
  if (fetched.killed === 'size') {
    rmSync(o.base, { recursive: true, force: true });
    throw new Error(
      `${spec.display} is bigger than the limit (${Math.round(maxBytes / 1048576)} MB), so the download was stopped. Raise it with --max-size, or open one folder of it.`,
    );
  }
  if (fetched.killed === 'timeout')
    throw new Error(
      `Downloading ${spec.display} took longer than ${Math.round(timeoutMs / 60000)} minutes, so it was stopped.`,
    );
  if (fetched.code !== 0)
    throw Object.assign(new Error(explainGitFailure(fetched.err, spec.display)), { gitErr: fetched.err });
  if (dirSize(gitDir) > maxBytes)
    throw new Error(
      `${spec.display} is bigger than the limit (${Math.round(maxBytes / 1048576)} MB), so it was not opened. Raise it with --max-size, or open one folder of it.`,
    ); // (a fast download can finish before the size check above ran)
}

/**
 * A pull / merge request, with plain git only: the hosts publish its head as a git ref (GitHub, Gitea, Forgejo: refs/pull/N/head, GitLab:
 * refs/merge-requests/N/head). Plain git cannot say which branch the request is aimed at (only the host's web API can, and that would need
 * tokens), so the "before" is where the request's head branched off the repository's DEFAULT branch (the merge-base), which is what a
 * request into main shows. The refspecs are built from a checked number only; the default branch's name is text from the remote and is
 * only ever shown, never given back to git.
 */
async function fetchPrRefs(
  spec: RepoSpec,
  pr: NonNullable<RepoSpec['pr']>,
  o: {
    gitDir: string;
    allowLocal: boolean;
    timeoutMs: number;
    grab: (refspec: string, depth: number) => Promise<void>;
    progress: NonNullable<FetchOptions['onProgress']>;
  },
): Promise<PrMeta> {
  if (!Number.isInteger(pr.number) || pr.number < 1 || pr.number > 999_999_999)
    throw new Error('That pull request number was refused.');
  const headRef = pr.kind === 'pull' ? `refs/pull/${pr.number}/head` : `refs/merge-requests/${pr.number}/head`;
  const what = pr.kind === 'pull' ? `pull request #${pr.number}` : `merge request !${pr.number}`;
  const git = (args: string[]) =>
    runGit(['--git-dir', o.gitDir, ...args], { allowLocal: o.allowLocal, timeoutMs: 60_000 });
  const rev = async (name: string) => {
    const r = await git(['rev-parse', '--verify', '-q', `${name}^{commit}`]);
    const c = r.out.toString().trim();
    return r.code === 0 && /^[0-9a-f]{40,64}$/.test(c) ? c : undefined;
  };
  const getBoth = async (depth: number) => {
    try {
      await o.grab(`+${headRef}:refs/codemap/head`, depth);
    } catch (e) {
      // only git's own "no such ref" means the request is not there; a sign-in problem or a wrong link keeps its own, accurate message
      if (/couldn't find remote ref|could not find remote ref/i.test((e as { gitErr?: string }).gitErr ?? ''))
        throw new Error(
          `${spec.display} has no ${what} (git found the repository but not that request). Check the number in the link${spec.host === 'github.com' ? '' : ', and that this host publishes requests as git branches'}.`,
        );
      if (/^https:/.test(spec.url) && e instanceof Error)
        e.message += ` Private repository, and you sign in to git with an SSH key? Paste the link as ssh://git@${spec.host}/owner/repo/${pr.kind === 'pull' ? 'pull' : '-/merge_requests'}/${pr.number} instead.`;
      throw e;
    }
    await o.grab('+HEAD:refs/codemap/base', depth);
  };
  let mergeBase: string | undefined;
  for (const depth of [50, 300, 2000]) {
    // look further back until the two histories meet
    o.progress({
      phase: 'downloading',
      pct: 0,
      message: depth === 50 ? `Fetching ${what}…` : `Looking further back for where ${what} started…`,
    });
    await getBoth(depth);
    const mb = await git(['merge-base', 'refs/codemap/base', 'refs/codemap/head']);
    const c = mb.out.toString().trim();
    if (mb.code === 0 && /^[0-9a-f]{40,64}$/.test(c)) {
      mergeBase = c;
      break;
    }
  }
  const headCommit = await rev('refs/codemap/head'),
    baseTip = await rev('refs/codemap/base');
  if (!headCommit || !baseTip) throw new Error(`Git did not return the commits of ${what}.`);
  if (!mergeBase)
    throw new Error(
      `Could not find where ${what} started: its history does not meet the default branch within 2000 commits.`,
    );
  if (mergeBase === headCommit)
    throw new Error(
      `${what} is already part of the default branch (merged, or nothing new in it), so there is nothing to compare.`,
    );
  const ls = await runGit(['ls-remote', '--symref', '--', spec.url, 'HEAD'], {
    allowLocal: o.allowLocal,
    timeoutMs: 60_000,
  });
  const m = /^ref: refs\/heads\/(\S+)\s+HEAD/m.exec(ls.out.toString('utf8'));
  const baseBranch = m && REF.test(m[1]) && m[1].length <= 100 ? m[1] : 'the default branch';
  return { kind: pr.kind, number: pr.number, baseCommit: mergeBase, headCommit, baseBranch };
}

/** For the tests only. */
export const __test = { runGit, gitFlags, gitEnv };
/** git, with the same restraint, for code in this project that needs to ask a local repository things (see changes.ts). */
export const gitRun = runGit;
