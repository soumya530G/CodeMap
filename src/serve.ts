import { createServer, type Server } from 'node:http';
import { gzipSync } from 'node:zlib';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { join, extname, dirname, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildContext, currentBlock, isCurrent } from './shared/context.js';
import { readCaught } from './errors.js';
import { compareProject, compareCommits, NotARepoError } from './changes.js';
import type { ChangesMeta } from './changes.js';
import type { DiffResult } from './shared/diff.js';
import {
  fetchRepo,
  cleanRef,
  cleanSubdir,
  clearRepos,
  listRepos,
  parseRepoLink,
  removeRepo,
  repoKey,
  prNames,
  cacheRoot as repoCache,
  type RepoSpec,
  type PrMeta,
} from './repo.js';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { exportNotes, ExportError } from './notesexport.js';
import { analyze, projectFingerprint, type CachedFile, type Options } from './analyzer/analyze.js';
import { loadParseCache, saveParseCache } from './analyzer/diskcache.js';
import { langOf } from './analyzer/walk.js';
import { isTextDoc } from './shared/textdoc.js';
import { mergeState, readState, sanitize } from './state.js';

const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.map': 'application/json',
};

/** Start the visualizer server. `port` 0 picks a free port. Returns the server (so tests can close it) and the port. */
export function serve(
  projectArg: string,
  port: number,
  baseOpts: Options = {},
  quiet = false,
): Promise<{ server: Server; port: number }> {
  const project = resolve(projectArg);
  // The cache makes a reload re-read only changed files; it is also kept on disk, so a restart does not start from scratch.
  const cache: Map<string, CachedFile> =
    existsSync(project) && statSync(project).isDirectory() ? loadParseCache(project) : new Map();
  let savedAs = new Map(cache); // what is already on disk (to know when there is something new to save)
  let lastFp: string | undefined;
  const opts: Options = {
    ...baseOpts,
    cache,
    onFingerprint: (fp) => {
      lastFp = fp;
    },
  };
  if (!existsSync(project) || !statSync(project).isDirectory()) {
    console.error(`error: "${project}" is not a directory. Pass the path of a real project folder.`);
    process.exit(1);
  }
  const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'viewer', 'dist');
  // /source may only read code files (and Markdown / text documents) the analyzer itself listed (so no .env, no keys, no files outside the project)
  let known = new Set<string>();
  const MAX_WINDOW = 400,
    MAX_BYTES = (opts.maxFileKB ?? 1000) * 1024;
  const remember = (g: Awaited<ReturnType<typeof analyze>>) => {
    known = new Set(
      g.nodes.filter((n) => n.kind === 'file' && (n.lang || isTextDoc(n.path ?? ''))).map((n) => n.path!),
    );
    return g;
  };
  // One analysis at a time. Loading the page reads the project again (so a reload shows your latest edits), but everyone who asks
  // while a reading is running shares it, a reading made in the last few seconds is reused, the project is read in the background
  // as soon as the server starts, and /source never starts a second reading.
  // When this project is a downloaded repository (codemap <link>), the page shows where it came from, and Sync fetches it again.
  type RepoInfo = {
    url: string;
    display: string;
    name: string;
    ref?: string;
    subdir?: string;
    key: string;
    commit: string;
    fetchedAt: string;
    pr?: PrMeta;
  };
  let repoInfo: RepoInfo | undefined;
  try {
    repoInfo = JSON.parse(process.env.CODEMAP_REPO_INFO ?? 'null') ?? undefined;
  } catch {
    /* not a repository */
  }
  const refetch = async () => {
    if (!repoInfo) return;
    const spec: RepoSpec = {
      url: repoInfo.url,
      display: repoInfo.display,
      host: '',
      name: repoInfo.name,
      ref: repoInfo.ref,
      subdir: repoInfo.subdir,
      key: repoInfo.key,
      pr: repoInfo.pr && { kind: repoInfo.pr.kind, number: repoInfo.pr.number },
    };
    const r = await fetchRepo(spec, {
      reuseMs: 0,
      maxFileKB: opts.maxFileKB,
      allowLocal: process.env.CODEMAP_ALLOW_LOCAL_REPOS === '1',
    });
    repoInfo = { ...repoInfo, commit: r.meta.commit, fetchedAt: r.meta.fetchedAt, pr: r.meta.pr };
    changesCache.clear();
  };
  const changesCache = new Map<string, { at: number; meta: ChangesMeta; result: DiffResult }>();
  const changesJobs = new Map<string, Promise<{ meta: ChangesMeta; result: DiffResult }>>();
  // ---- opening a repository from the page: one download at a time, each repository served by its own codemap process (at most two) ----
  const token = randomBytes(16).toString('hex'); // the page gets it from /repo; every request that changes something must send it back
  type Job = {
    id: string;
    status: 'running' | 'ready' | 'error';
    phase: string;
    pct?: number;
    message: string;
    name?: string;
    url?: string;
    key?: string;
  };
  const jobs = new Map<string, Job>();
  const children = new Map<string, { proc: ChildProcess; port: number; name: string }>(); // by cache key
  const MAX_CHILDREN = 2;
  let signalsHooked = false;
  const killChildren = () => {
    for (const c of children.values()) {
      try {
        c.proc.kill('SIGTERM');
      } catch {
        /* gone */
      }
    }
    children.clear();
  };
  process.once('exit', killChildren);
  const cliPath = () =>
    process.env.CODEMAP_CLI ??
    (/cli\.js$/.test(fileURLToPath(import.meta.url))
      ? fileURLToPath(import.meta.url)
      : join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'cli.js'));
  const startChild = (dir: string, info: RepoInfo): Promise<number> =>
    new Promise((ok, fail) => {
      const alive = [...children.entries()].filter(([, c]) => c.proc.exitCode === null);
      for (const [k] of [...children.entries()]) if (!alive.some(([a]) => a === k)) children.delete(k);
      const same = children.get(info.key);
      if (same) return ok(same.port);
      if (alive.length >= MAX_CHILDREN)
        return fail(
          new Error(
            `Two repositories are already open. Close one of those tabs and stop it with Ctrl+C in the terminal that started it, or restart CodeMap, then open this one.`,
          ),
        );
      if (!signalsHooked) {
        signalsHooked = true;
        for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const)
          process.once(sig, () => {
            killChildren();
            process.exit(sig === 'SIGINT' ? 130 : 143);
          });
      } // stopping CodeMap stops the viewers it started
      const proc = spawn(process.execPath, [cliPath(), dir, '--no-open'], {
        env: { ...process.env, CODEMAP_REPO_INFO: JSON.stringify(info) },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let out = '',
        done = false;
      const timer = setTimeout(() => {
        if (!done) {
          done = true;
          proc.kill('SIGTERM');
          fail(new Error('The repository viewer did not start in time.'));
        }
      }, 120_000);
      proc.stdout.on('data', (d) => {
        out += d;
        const m = /http:\/\/localhost:(\d+)/.exec(out);
        if (m && !done) {
          done = true;
          clearTimeout(timer);
          children.set(info.key, { proc, port: Number(m[1]), name: info.display });
          ok(Number(m[1]));
        }
      });
      proc.on('exit', () => {
        clearTimeout(timer);
        if (!done) {
          done = true;
          fail(new Error('The repository viewer stopped before it was ready.'));
        }
        children.delete(info.key);
      });
    });
  const startOpen = (spec: RepoSpec): Job => {
    const job: Job = {
      id: randomBytes(6).toString('hex'),
      status: 'running',
      phase: 'downloading',
      pct: 0,
      message: `Connecting to ${spec.display}…`,
      name: spec.display,
      key: spec.key,
    };
    jobs.set(job.id, job);
    void (async () => {
      try {
        const r = await fetchRepo(spec, {
          maxFileKB: opts.maxFileKB,
          allowLocal: process.env.CODEMAP_ALLOW_LOCAL_REPOS === '1',
          onProgress: (p) => {
            job.phase = p.phase;
            job.pct = p.pct;
            job.message = p.message;
          },
        });
        job.phase = 'starting';
        job.pct = undefined;
        job.message = `Reading ${r.meta.files} files…`;
        const port = await startChild(r.dir, {
          url: spec.url,
          ...prNames(spec.display, spec.name, r.meta.pr),
          ref: spec.ref,
          subdir: spec.subdir,
          key: spec.key,
          commit: r.meta.commit,
          fetchedAt: r.meta.fetchedAt,
          pr: r.meta.pr,
        });
        job.url = `http://localhost:${port}/`;
        job.status = 'ready';
        job.message = `${spec.display} is ready.`;
      } catch (e) {
        job.status = 'error';
        job.message = (e as Error).message;
      }
    })();
    return job;
  };
  /** A request that changes something: from our own page (same origin), with JSON, and with this session's token. */
  const mayChange = (req: import('node:http').IncomingMessage): string | undefined => {
    const origin = req.headers.origin;
    if (
      (origin && !LOCAL_ORIGIN.test(origin)) ||
      (req.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(String(req.headers['sec-fetch-site'])))
    )
      return 'cross-site request refused';
    if (req.headers['x-codemap-token'] !== token) return 'missing or wrong session token (reload the page)';
    return undefined;
  };
  /** A web page on another site can fire a POST/PUT at localhost: only same-origin JSON requests are accepted. Returns [status, message] to refuse. */
  const refuseNonLocalJson = (req: import('node:http').IncomingMessage): [number, string] | undefined => {
    const origin = req.headers.origin;
    if (
      (origin && !LOCAL_ORIGIN.test(origin)) ||
      (req.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(String(req.headers['sec-fetch-site'])))
    )
      return [403, 'cross-site request refused'];
    if (!/^application\/json\b/i.test(String(req.headers['content-type'] ?? ''))) return [415, 'send application/json'];
    return undefined;
  };
  const readBody = async (req: import('node:http').IncomingMessage): Promise<unknown> => {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req) {
      size += (c as Buffer).length;
      if (size > 20_000) throw new Error('too big');
      chunks.push(c as Buffer);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  };
  type Packed = {
    json: string;
    gz?: Buffer;
    at: number;
    fp?: string;
    changes?: { added: number; removed: number; edited: number };
  };
  let packed: Packed | undefined;
  let job: Promise<Packed> | undefined;
  /** A reading younger than this counts as fresh (the one made at startup is still good when the browser opens a moment later). */
  const freshMs = () => {
    const v = Number(process.env.CODEMAP_FRESH_MS);
    return Number.isFinite(v) && process.env.CODEMAP_FRESH_MS !== undefined ? v : 5000;
  };
  const getGraph = (refresh: boolean): Promise<Packed> => {
    if (job) return job;
    if (packed && !refresh) return Promise.resolve(packed);
    const before = new Map(cache); // to tell, afterwards, which files were read again (the cache gets a new entry for each one)
    const knownBefore = known;
    job = (
      refresh
        ? refetch().catch((e) => {
            console.error(`CodeMap: could not fetch the repository again: ${(e as Error).message}`);
          })
        : Promise.resolve()
    )
      .then(() => analyze(project, opts))
      .then((g) => {
        if (repoInfo) {
          // a downloaded copy lives in a folder called 'tree': show the repository's own name, also on the Tree's root folder
          g.root = repoInfo.name;
          const top = g.nodes.find((n) => n.id === 'dir:.');
          if (top) top.name = repoInfo.name;
        }
        remember(g);
        let added = 0,
          removed = 0,
          edited = 0;
        for (const f of known) {
          if (!knownBefore.has(f)) added++;
          else if (cache.get(f) !== before.get(f)) edited++;
        }
        for (const f of knownBefore) if (!known.has(f)) removed++;
        packed = {
          json: JSON.stringify(g),
          at: Date.now(),
          fp: lastFp,
          // (the very first reading has nothing to compare with: everything would count as new)
          changes: knownBefore.size ? { added, removed, edited } : { added: 0, removed: 0, edited: 0 },
        };
        if (cache.size !== savedAs.size || [...cache].some(([k, v]) => savedAs.get(k) !== v)) {
          savedAs = new Map(cache);
          void saveParseCache(project, cache);
        }
        return packed;
      })
      .finally(() => {
        job = undefined;
      });
    return job;
  };
  const json = (res: import('node:http').ServerResponse, status: number, body: unknown) => {
    res.statusCode = status;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(body));
  };
  // DNS-rebinding guard: a web page you visit can make your browser talk to localhost under ANOTHER hostname. We only ever answer to
  // localhost / 127.0.0.1 / [::1], so such a page gets a 403 instead of a way to read your files through /source.
  const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
  const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
  const server = createServer(async (req, res) => {
    try {
      if (!LOCAL_HOST.test(String(req.headers.host ?? '')))
        return json(res, 403, { error: 'CodeMap only answers to localhost' });
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (url.pathname === '/graph.json') {
        res.setHeader('content-type', 'application/json');
        const sync = url.searchParams.has('refresh'); // the Sync button
        let reuse = !sync && !!packed && Date.now() - packed.at < freshMs(); // read a moment ago (e.g. at startup): good enough
        // Otherwise a quick look at file sizes and dates tells whether anything changed; if not, the graph we have is still right.
        if (!reuse && packed?.fp && !job && !repoInfo) {
          try {
            if (projectFingerprint(project, baseOpts) === packed.fp) {
              packed.at = Date.now();
              reuse = true;
            }
          } catch {
            /* read it again */
          }
        }
        const p = await getGraph(!reuse);
        res.setHeader('x-codemap-graph', reuse ? 'reused' : 'rebuilt'); // (so tests, and curious people, can see which)
        // what the Sync button reports: how many files are new, removed, or were edited since the last reading
        if (sync) {
          const c = reuse ? undefined : p.changes; // a graph that was reused has nothing new in it
          res.setHeader('x-codemap-synced', c ? `${c.added},${c.removed},${c.edited}` : '0,0,0');
        }
        if (/\bgzip\b/.test(String(req.headers['accept-encoding']))) {
          res.setHeader('content-encoding', 'gzip');
          res.end((p.gz ??= gzipSync(p.json)));
        } else res.end(p.json);
        return;
      }
      if (url.pathname === '/errors') {
        // the newest error trace `codemap run` / `codemap watch` caught for this project (see errors.ts); never for a repository opened by link
        const e = repoInfo ? undefined : readCaught(project);
        return json(res, 200, e ?? { seq: 0 });
      }
      if (url.pathname === '/repo') return json(res, 200, { repo: repoInfo ?? null, token, canOpen: true });
      if (url.pathname === '/repos' && req.method === 'GET') {
        const all = listRepos();
        return json(res, 200, { repos: all, totalBytes: all.reduce((n, r) => n + r.sizeBytes, 0) });
      }
      if (url.pathname === '/repos/open' && req.method === 'POST') {
        const bad = mayChange(req);
        if (bad) return json(res, 403, { error: bad });
        if (!/^application\/json\b/i.test(String(req.headers['content-type'] ?? '')))
          return json(res, 415, { error: 'send application/json' });
        let body: Record<string, unknown>;
        try {
          body = (await readBody(req)) as Record<string, unknown>;
        } catch {
          return json(res, 400, { error: 'not valid JSON' });
        }
        const parsed = parseRepoLink(String(body.url ?? ''), {
          allowLocal: process.env.CODEMAP_ALLOW_LOCAL_REPOS === '1',
        });
        if ('error' in parsed) return json(res, 400, { error: parsed.error });
        const ref = cleanRef(typeof body.ref === 'string' ? body.ref : undefined),
          sub = cleanSubdir(typeof body.subdir === 'string' ? body.subdir : undefined);
        if (typeof ref === 'object') return json(res, 400, { error: ref.error });
        if (typeof sub === 'object') return json(res, 400, { error: sub.error });
        if ([...jobs.values()].some((j) => j.status === 'running'))
          return json(res, 409, { error: 'A repository is being downloaded already. Wait for it to finish.' });
        if (parsed.pr && ref)
          return json(res, 400, {
            error: 'A pull request link already says which version to open, so no branch can be added to it.',
          });
        const spec = { ...parsed, ref: ref ?? parsed.ref, subdir: sub ?? parsed.subdir };
        spec.key = repoKey(spec.url, spec.ref, spec.subdir, spec.pr);
        return json(res, 200, { id: startOpen(spec).id });
      }
      if (url.pathname.startsWith('/repos/job/') && req.method === 'GET') {
        const j = jobs.get(url.pathname.slice('/repos/job/'.length));
        return j ? json(res, 200, j) : json(res, 404, { error: 'unknown job' });
      }
      if (url.pathname === '/repos/clear' && req.method === 'POST') {
        const bad = mayChange(req);
        if (bad) return json(res, 403, { error: bad });
        return json(res, 200, { removed: clearRepos() });
      }
      if (url.pathname.startsWith('/repos/') && req.method === 'DELETE') {
        const bad = mayChange(req);
        if (bad) return json(res, 403, { error: bad });
        const key = url.pathname.slice('/repos/'.length);
        return removeRepo(key)
          ? json(res, 200, { ok: true })
          : json(res, 404, { error: 'no downloaded repository has that key' });
      }
      if (url.pathname === '/changes') {
        // GET /changes?base=<rev>&head=<rev>  ->  what the change did (see shared/diff.ts). Read-only; the old version is read out of git without a checkout.
        if (repoInfo?.pr) {
          // a downloaded pull / merge request: compared inside the private download (its head against where it branched off the default branch)
          const pr = repoInfo.pr,
            key = 'pr';
          const hit = changesCache.get(key);
          if (hit && !url.searchParams.has('refresh') && Date.now() - hit.at < 30_000)
            return json(res, 200, { meta: hit.meta, result: hit.result });
          try {
            const done =
              changesJobs.get(key) ??
              changesJobs
                .set(
                  key,
                  compareCommits({
                    gitDir: join(repoCache(), repoInfo.key, 'git'),
                    baseCommit: pr.baseCommit,
                    headCommit: pr.headCommit,
                    subdir: repoInfo.subdir,
                    project,
                    baseLabel: `${pr.baseBranch} (where ${pr.kind === 'pull' ? 'PR #' : 'MR !'}${pr.number} started)`,
                    headLabel: `${pr.kind === 'pull' ? 'PR #' : 'MR !'}${pr.number}`,
                    analysis: opts,
                  }).finally(() => changesJobs.delete(key)),
                )
                .get(key)!;
            const r = await done;
            changesCache.set(key, { at: Date.now(), meta: r.meta, result: r.result });
            return json(res, 200, { meta: r.meta, result: r.result });
          } catch (e) {
            return json(res, 500, { error: (e as Error).message });
          }
        }
        if (repoInfo)
          return json(res, 400, {
            error:
              'This is a downloaded copy of one version, so there is no history to compare. To see changes, clone the repository (git clone) and run codemap inside the clone.',
            notRepo: true,
          });
        const q = (n: string) => {
          const v = url.searchParams.get(n);
          return v && v.trim() ? v.trim() : undefined;
        };
        const key = `${q('base') ?? ''}|${q('head') ?? ''}`;
        const hit = changesCache.get(key);
        if (hit && !url.searchParams.has('refresh') && Date.now() - hit.at < 30_000)
          return json(res, 200, { meta: hit.meta, result: hit.result });
        try {
          const done =
            changesJobs.get(key) ??
            changesJobs
              .set(
                key,
                compareProject({ project, base: q('base'), head: q('head'), analysis: opts }).finally(() =>
                  changesJobs.delete(key),
                ),
              )
              .get(key)!;
          const r = await done;
          changesCache.set(key, { at: Date.now(), meta: r.meta, result: r.result });
          return json(res, 200, { meta: r.meta, result: r.result });
        } catch (e) {
          return json(res, 400, { error: (e as Error).message, notRepo: e instanceof NotARepoError });
        }
      }
      if (url.pathname === '/context') {
        // GET /context?budget=N -> the project map for AI assistants (see shared/context.ts), plus the state of the AGENTS.md / CLAUDE.md files in the project.
        // Read-only: the page shows the command to write it; nothing here ever writes into the project.
        const asked = url.searchParams.get('budget');
        const budget = asked === null ? 1500 : /^\d+$/.test(asked) ? Number(asked) : NaN;
        if (!Number.isInteger(budget) || budget < 150 || budget > 50_000)
          return json(res, 400, { error: 'budget must be a whole number of tokens, 150 to 50000' });
        const p = await getGraph(false);
        const graph = JSON.parse(p.json);
        const ctx = buildContext(graph, budget);
        const files = ['AGENTS.md', 'CLAUDE.md'].map((name) => {
          const abs = join(project, name);
          if (!existsSync(abs)) return { name, state: 'none' as const };
          let text = '';
          try {
            text = readFileSync(abs, 'utf8');
          } catch {
            return { name, state: 'none' as const };
          }
          const cur = currentBlock(text);
          return {
            name,
            state:
              cur === undefined
                ? ('no-map' as const)
                : isCurrent(graph, cur)
                  ? ('current' as const)
                  : ('stale' as const),
          };
        });
        return json(res, 200, { project, budget, tokens: ctx.tokens, trimmed: ctx.level > 0, text: ctx.text, files });
      }
      if (url.pathname === '/notes/export') {
        // POST { page? } -> writes the saved notes (one page, or all) into <project>/.codemap/notes/. The text comes from the saved
        // state, never from this request, and the file name is built here.
        if (req.method !== 'POST') return json(res, 405, { error: 'use POST' });
        const refused = refuseNonLocalJson(req);
        if (refused) return json(res, refused[0], { error: refused[1] });
        if (repoInfo)
          return json(res, 409, {
            error:
              'This project was opened by link, so there is no folder of yours to save into. Use Download instead.',
          });
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const c of req) {
          size += (c as Buffer).length;
          if (size > 10_000) return json(res, 413, { error: 'too big' });
          chunks.push(c as Buffer);
        }
        let body: { page?: unknown } = {};
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        } catch {
          return json(res, 400, { error: 'send JSON' });
        }
        if (body.page !== undefined && typeof body.page !== 'string')
          return json(res, 400, { error: 'page must be a string' });
        const notes = readState(project).project.notes;
        if (!notes) return json(res, 404, { error: 'There are no notes to save yet.' });
        try {
          return json(res, 200, exportNotes(project, notes, body.page));
        } catch (e) {
          if (e instanceof ExportError) return json(res, 400, { error: e.message });
          return json(res, 500, { error: `Could not save the notes: ${(e as Error).message}` });
        }
      }
      if (url.pathname === '/state') {
        // GET /state -> { global, project, meta }      PUT /state { global?, project? } -> merges what changed
        if (req.method === 'GET') return json(res, 200, readState(project));
        if (req.method !== 'PUT') return json(res, 405, { error: 'use GET or PUT' });
        const refused = refuseNonLocalJson(req);
        if (refused) return json(res, refused[0], { error: refused[1] });
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const c of req) {
          size += (c as Buffer).length;
          if (size > 2_000_000) return json(res, 413, { error: 'too big' });
          chunks.push(c as Buffer);
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          return json(res, 400, { error: 'not valid JSON' });
        }
        const clean = sanitize(parsed);
        if (typeof clean === 'string') return json(res, 400, { error: clean });
        mergeState(project, clean);
        return json(res, 200, { ok: true });
      }
      if (url.pathname === '/source') {
        // GET /source?path=<project-relative file>&from=<line>&to=<line>  ->  { path, abs, total, from, to, lines }
        const rel = (url.searchParams.get('path') ?? '').replace(/\\/g, '/');
        const bad =
          !rel ||
          rel.includes('\0') ||
          rel.startsWith('/') ||
          /^[a-zA-Z]:/.test(rel) ||
          rel.split('/').some((s) => s === '..' || s === '');
        if (bad) return json(res, 400, { error: 'bad path' });
        if (!known.size) await getGraph(false); // asked before the page loaded the graph
        if (!known.has(rel) || !(langOf(rel) || isTextDoc(rel)))
          return json(res, 404, { error: 'not a code or text file of this project' });
        const abs = join(project, rel);
        const size = statSync(abs).size;
        if (size > MAX_BYTES)
          return json(res, 413, {
            error: 'file too big to show',
            tooBig: true,
            sizeKB: Math.round(size / 1024),
            limitKB: Math.round(MAX_BYTES / 1024),
            abs,
          });
        const all = (await readFile(abs, 'utf8')).split(/\r?\n/);
        if (all.length && all[all.length - 1] === '') all.pop(); // trailing newline is not a line
        const total = all.length;
        const asInt = (v: string | null, d: number) => (v !== null && /^\d+$/.test(v) ? Number(v) : d);
        if (url.searchParams.get('all') === '1')
          return json(res, 200, { path: rel, abs, total, from: 1, to: total, truncated: false, lines: all }); // the whole file (it is within the file-size cap above); the page draws only the lines on screen
        const from = Math.min(Math.max(asInt(url.searchParams.get('from'), 1), 1), Math.max(total, 1));
        const to = Math.min(
          Math.max(asInt(url.searchParams.get('to'), from + MAX_WINDOW - 1), from),
          total,
          from + MAX_WINDOW - 1,
        );
        return json(res, 200, {
          path: rel,
          abs,
          total,
          from,
          to,
          truncated: to < Math.min(asInt(url.searchParams.get('to'), total), total),
          lines: all.slice(from - 1, to),
        });
      }
      const rel = posix.normalize(url.pathname === '/' ? '/index.html' : url.pathname);
      if (rel.includes('..')) {
        res.statusCode = 400;
        res.end();
        return;
      }
      const body = await readFile(join(dist, rel));
      res.setHeader('content-type', TYPES[extname(rel)] ?? 'application/octet-stream');
      // The page itself must never be served from the browser's cache (it names the current build); the built files have hashed names, so those may be kept.
      res.setHeader('cache-control', rel.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
      res.end(body);
    } catch (e) {
      const isGraph = req.url?.startsWith('/graph.json');
      res.statusCode = !isGraph && (e as NodeJS.ErrnoException).code === 'ENOENT' ? 404 : 500;
      if (isGraph) res.setHeader('content-type', 'application/json');
      res.end(
        isGraph
          ? JSON.stringify({ error: String(e) })
          : res.statusCode === 404
            ? 'not found (did you run `npm run build:viewer`?)'
            : String(e),
      );
    }
  });
  server.on('close', killChildren);
  return new Promise((ok, fail) => {
    server.once('error', (e) => {
      if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE') return fail(e);
      fail(Object.assign(new Error(`port ${port} is already in use (try -p <another port>)`), { code: 'EADDRINUSE' }));
    });
    server.listen(port, '127.0.0.1', () => {
      const actual = (server.address() as { port: number }).port;
      if (!quiet) console.log(`CodeMap → http://localhost:${actual}  (analyzing ${project})`);
      void getGraph(false).catch(() => {}); // start reading the project now, while the browser is still opening
      ok({ server, port: actual });
    });
  });
}
