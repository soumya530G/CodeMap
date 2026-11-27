import { createServer, type Server } from 'node:http';
import { gzipSync } from 'node:zlib';
import { readFile } from 'node:fs/promises';
import { join, extname, dirname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { analyze, type CachedFile, type Options } from './analyzer/analyze.js';
import { langOf } from './analyzer/walk.js';
import { mergeState, readState, sanitize } from './state.js';

const TYPES: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json',
};

/** Start the visualizer server. `port` 0 picks a free port. Returns the server (so tests can close it) and the port. */
export function serve(projectArg: string, port: number, baseOpts: Options = {}, quiet = false): Promise<{ server: Server; port: number }> {
  const opts: Options = { ...baseOpts, cache: new Map<string, CachedFile>() }; // makes Refresh re-parse only changed files
  const project = resolve(projectArg);
  if (!existsSync(project) || !statSync(project).isDirectory()) {
    console.error(`error: "${project}" is not a directory. Pass the path of a real project folder.`);
    process.exit(1);
  }
  const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'viewer', 'dist');
  // /source may only read code files the analyzer itself listed (so no .env, no keys, no files outside the project)
  let known = new Set<string>();
  const MAX_WINDOW = 400, MAX_BYTES = (opts.maxFileKB ?? 1000) * 1024;
  const remember = (g: Awaited<ReturnType<typeof analyze>>) => { known = new Set(g.nodes.filter(n => n.kind === 'file' && n.lang).map(n => n.path!)); return g; };
  // One analysis at a time. Loading the page reads the project again (so a reload shows your latest edits), but everyone who asks
  // while a reading is running shares it, a reading made in the last few seconds is reused, the project is read in the background
  // as soon as the server starts, and /source never starts a second reading.
  type Packed = { json: string; gz?: Buffer; at: number };
  let packed: Packed | undefined;
  let job: Promise<Packed> | undefined;
  /** A reading younger than this counts as fresh (the one made at startup is still good when the browser opens a moment later). */
  const freshMs = () => { const v = Number(process.env.CODEMAP_FRESH_MS); return Number.isFinite(v) && process.env.CODEMAP_FRESH_MS !== undefined ? v : 5000; };
  const getGraph = (refresh: boolean): Promise<Packed> => {
    if (job) return job;
    if (packed && !refresh) return Promise.resolve(packed);
    job = analyze(project, opts)
      .then(g => { remember(g); packed = { json: JSON.stringify(g), at: Date.now() }; return packed; })
      .finally(() => { job = undefined; });
    return job;
  };
  const json = (res: import('node:http').ServerResponse, status: number, body: unknown) => {
    res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body));
  };
  // DNS-rebinding guard: a web page you visit can make your browser talk to localhost under ANOTHER hostname. We only ever answer to
  // localhost / 127.0.0.1 / [::1], so such a page gets a 403 instead of a way to read your files through /source.
  const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
  const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
  const server = createServer(async (req, res) => {
    try {
      if (!LOCAL_HOST.test(String(req.headers.host ?? ''))) return json(res, 403, { error: 'CodeMap only answers to localhost' });
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (url.pathname === '/graph.json') {
        res.setHeader('content-type', 'application/json');
        const reuse = packed && Date.now() - packed.at < freshMs();         // read a moment ago (e.g. at startup): good enough
        const p = await getGraph(url.searchParams.has('refresh') ? true : !reuse);   // ?refresh=1 (the Sync button) always reads again
        if (/\bgzip\b/.test(String(req.headers['accept-encoding']))) { res.setHeader('content-encoding', 'gzip'); res.end(p.gz ??= gzipSync(p.json)); }
        else res.end(p.json);
        return;
      }
      if (url.pathname === '/state') {
        // GET /state -> { global, project, meta }      PUT /state { global?, project? } -> merges what changed
        if (req.method === 'GET') return json(res, 200, readState(project));
        if (req.method !== 'PUT') return json(res, 405, { error: 'use GET or PUT' });
        // a web page on another site can fire a PUT at localhost: only same-origin JSON requests are accepted
        const origin = req.headers.origin;
        if ((origin && !LOCAL_ORIGIN.test(origin)) || (req.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(String(req.headers['sec-fetch-site']))))
          return json(res, 403, { error: 'cross-site request refused' });
        if (!/^application\/json\b/i.test(String(req.headers['content-type'] ?? ''))) return json(res, 415, { error: 'send application/json' });
        const chunks: Buffer[] = []; let size = 0;
        for await (const c of req) { size += (c as Buffer).length; if (size > 2_000_000) return json(res, 413, { error: 'too big' }); chunks.push(c as Buffer); }
        let parsed: unknown;
        try { parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return json(res, 400, { error: 'not valid JSON' }); }
        const clean = sanitize(parsed);
        if (typeof clean === 'string') return json(res, 400, { error: clean });
        mergeState(project, clean);
        return json(res, 200, { ok: true });
      }
      if (url.pathname === '/source') {
        // GET /source?path=<project-relative file>&from=<line>&to=<line>  ->  { path, abs, total, from, to, lines }
        const rel = (url.searchParams.get('path') ?? '').replace(/\\/g, '/');
        const bad = !rel || rel.includes('\0') || rel.startsWith('/') || /^[a-zA-Z]:/.test(rel) || rel.split('/').some(s => s === '..' || s === '');
        if (bad) return json(res, 400, { error: 'bad path' });
        if (!known.size) await getGraph(false);                             // asked before the page loaded the graph
        if (!known.has(rel) || !langOf(rel)) return json(res, 404, { error: 'not a code file of this project' });
        const abs = join(project, rel);
        if (statSync(abs).size > MAX_BYTES) return json(res, 413, { error: 'file too big to show' });
        const all = (await readFile(abs, 'utf8')).split(/\r?\n/);
        if (all.length && all[all.length - 1] === '') all.pop();             // trailing newline is not a line
        const total = all.length;
        const asInt = (v: string | null, d: number) => (v !== null && /^\d+$/.test(v) ? Number(v) : d);
        const from = Math.min(Math.max(asInt(url.searchParams.get('from'), 1), 1), Math.max(total, 1));
        const to = Math.min(Math.max(asInt(url.searchParams.get('to'), from + MAX_WINDOW - 1), from), total, from + MAX_WINDOW - 1);
        return json(res, 200, { path: rel, abs, total, from, to, truncated: to < Math.min(asInt(url.searchParams.get('to'), total), total), lines: all.slice(from - 1, to) });
      }
      const rel = normalize(url.pathname === '/' ? '/index.html' : url.pathname);
      if (rel.includes('..')) { res.statusCode = 400; res.end(); return; }
      const body = await readFile(join(dist, rel));
      res.setHeader('content-type', TYPES[extname(rel)] ?? 'application/octet-stream');
      // The page itself must never be served from the browser's cache (it names the current build); the built files have hashed names, so those may be kept.
      res.setHeader('cache-control', rel.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
      res.end(body);
    } catch (e) {
      const isGraph = req.url?.startsWith('/graph.json');
      res.statusCode = !isGraph && (e as NodeJS.ErrnoException).code === 'ENOENT' ? 404 : 500;
      if (isGraph) res.setHeader('content-type', 'application/json');
      res.end(isGraph ? JSON.stringify({ error: String(e) })
        : res.statusCode === 404 ? 'not found (did you run `npm run build:viewer`?)' : String(e));
    }
  });
  return new Promise((ok, fail) => {
    server.once('error', e => {
      if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE') return fail(e);
      fail(Object.assign(new Error(`port ${port} is already in use (try -p <another port>)`), { code: 'EADDRINUSE' }));
    });
    server.listen(port, '127.0.0.1', () => {
      const actual = (server.address() as { port: number }).port;
      if (!quiet) console.log(`CodeMap → http://localhost:${actual}  (analyzing ${project})`);
      void getGraph(false).catch(() => {});                              // start reading the project now, while the browser is still opening
      ok({ server, port: actual });
    });
  });
}
