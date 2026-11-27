import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync, spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:net';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { openBrowser, openCommand, serveWithFallback } from '../src/launch.js';

const CLI = join(process.cwd(), 'dist/cli.js');
const running: ChildProcess[] = [];
before(() => { execSync('npm run build:cli', { stdio: 'ignore' }); });
after(() => { running.forEach(p => p.kill()); rmSync('test/.tmp-cli', { recursive: true, force: true }); });

/** Run the built CLI; resolves with its output and exit code once it exits. */
const run = (args: string[], cwd = process.cwd()) => new Promise<{ code: number | null; out: string; err: string }>(ok => {
  const p = spawn(process.execPath, [CLI, ...args], { cwd, env: { ...process.env, CODEMAP_NO_OPEN: '1' } });
  let out = '', err = '';
  p.stdout.on('data', d => (out += d)); p.stderr.on('data', d => (err += d));
  p.on('close', code => ok({ code, out, err }));
});
/** Start the server through the CLI and wait for its URL. */
const start = (args: string[], cwd = process.cwd()) => new Promise<{ url: string; out: () => string }>((ok, fail) => {
  const p = spawn(process.execPath, [CLI, ...args], { cwd, env: { ...process.env, CODEMAP_NO_OPEN: '1' } });
  running.push(p);
  let out = '';
  p.stdout.on('data', d => { out += d; const m = /http:\/\/localhost:(\d+)/.exec(out); if (m) ok({ url: m[0], out: () => out }); });
  p.stderr.on('data', d => (out += d));
  p.on('close', code => fail(new Error(`exited ${code}: ${out}`)));
});
const rootOf = async (url: string) => ((await (await fetch(`${url}/graph.json`)).json()) as { root: string }).root;
const occupy = (port = 0) => new Promise<{ srv: Server; port: number }>(ok => { const srv = createServer(); srv.listen(port, '127.0.0.1', () => ok({ srv, port: (srv.address() as { port: number }).port })); });

test('`codemap` with no folder reads the current directory', async () => {
  const { url, out } = await start(['--no-open', '-p', '0'], 'test/fixtures/api');
  assert.equal(await rootOf(url), 'api');
  assert.match(out(), /Press Ctrl\+C to stop/);
  assert.match(out(), /reading .*test\/fixtures\/api/);
});

test('`codemap <dir>` and `codemap serve <dir>` both work, from any current directory', async () => {
  assert.equal(await rootOf((await start(['test/fixtures/overview', '--no-open', '-p', '0'])).url), 'overview');
  assert.equal(await rootOf((await start(['serve', 'test/fixtures/many', '--no-open', '-p', '0'])).url), 'many');
});

test('bad input gives a clear message and a non-zero exit', async () => {
  const dir = await run(['/definitely/not/here', '--no-open', '-p', '0']);
  assert.equal(dir.code, 1); assert.match(dir.err, /not a directory/);
  const port = await run(['-p', 'abc', '--no-open']);
  assert.equal(port.code, 1); assert.match(port.err, /not a valid port/);
  const missing = await run(['-p']);
  assert.equal(missing.code, 1); assert.match(missing.err, /needs a value/);
});

test('--help prints the usage and exits 0', async () => {
  const r = await run(['--help']);
  assert.equal(r.code, 0); assert.match(r.out, /codemap \[dir\]/); assert.match(r.out, /--no-open/);
});

test('`codemap analyze` writes the graph file', async () => {
  const r = await run(['analyze', 'test/fixtures/api', '-o', 'test/.tmp-cli/graph.json']);
  assert.equal(r.code, 0);
  assert.ok(existsSync('test/.tmp-cli/graph.json'));
  assert.ok(JSON.parse(readFileSync('test/.tmp-cli/graph.json', 'utf8')).nodes.length > 10);
});

test('the default port moves on to the next free one; an explicit busy port is an error', async () => {
  const { srv, port } = await occupy();
  try {
    const s = await serveWithFallback('test/fixtures/api', port, {}, true);
    try { assert.ok(s.port > port && s.port < port + 20, `got ${s.port}`); } finally { s.server.close(); }
    await assert.rejects(serveWithFallback('test/fixtures/api', port, {}, true, 1), /no free port/);
    const r = await run(['test/fixtures/api', '-p', String(port), '--no-open']);       // explicit: no wandering off to another port
    assert.equal(r.code, 1); assert.match(r.err, /already in use/);
  } finally { srv.close(); }
});

test('opening the browser: the right command per OS, and it never throws', () => {
  assert.deepEqual(openCommand('darwin', 'http://localhost:1'), { cmd: 'open', args: ['http://localhost:1'] });
  assert.deepEqual(openCommand('linux', 'http://localhost:1'), { cmd: 'xdg-open', args: ['http://localhost:1'] });
  assert.equal(openCommand('win32', 'http://localhost:1').cmd, 'cmd');
  const calls: string[] = [];
  const fake = ((cmd: string) => { calls.push(cmd); return { on() {}, unref() {} }; }) as unknown as typeof spawn;
  openBrowser('http://localhost:1', 'linux', fake);
  assert.deepEqual(calls, ['xdg-open']);
  const boom = (() => { throw new Error('no opener'); }) as unknown as typeof spawn;
  assert.doesNotThrow(() => openBrowser('http://localhost:1', 'linux', boom));
});

// ───────────────────────── questions from the command line ─────────────────────────
const ask = (args: string[]) => run([...args, '--dir', 'test/fixtures/calls']);

test('`codemap blast` lists what depends on a function, by distance, with endpoints and the files that call them', async () => {
  const r = await ask(['blast', 'leaf']);
  assert.equal(r.code, 0);
  assert.match(r.out, /If you change leaf \(function, c\.py:1\)/);
  assert.match(r.out, /directly \(2\):[\s\S]*mid[\s\S]*K\.run/);
  assert.match(r.out, /2 steps away \(1\):\s+top .* via mid/);
  assert.match(r.out, /endpoints affected: GET \/go/);
  assert.match(r.out, /files that call them: client\.js/);
});

test('`codemap who-uses` and `path`, in words', async () => {
  const w = await ask(['who-uses', 'leaf']);
  assert.match(w.out, /used in 2 places/); assert.match(w.out, /K\.run\s+c\.py:7/);
  const p = await ask(['path', 'top', 'leaf']);
  assert.match(p.out, /reaches leaf .* in 2 steps/); assert.match(p.out, /top uses mid\s+at a\.py:5/);
  const none = await ask(['path', 'leaf', 'top']);
  assert.equal(none.code, 0); assert.match(none.out, /no path from leaf/); assert.match(none.out, /goes the other way/);
  assert.match((await ask(['who-uses', 'helper'])).err, /matches 2 things/);          // (ambiguity is covered below)
});

test('--json gives the same answers for scripts and AI agents', async () => {
  const b = JSON.parse((await ask(['blast', 'sym:c.py#leaf', '--json'])).out);
  assert.equal(b.target.name, 'leaf');
  assert.deepEqual(b.layers.map((l: { name: string }[]) => l.map(x => x.name).sort()), [['K.run', 'mid'], ['top'], ['go_handler']]);
  assert.deepEqual(b.endpoints.map((e: { name: string }) => e.name), ['GET /go']);
  assert.deepEqual(b.clients, ['client.js']);
  const p = JSON.parse((await ask(['path', 'top', 'leaf', '--json'])).out);
  assert.equal(p.found, true); assert.equal(p.steps.length, 2);
  const u = JSON.parse((await ask(['who-uses', 'a.py#helper', '--json'])).out);
  assert.deepEqual(u.users, []);
});

test('questions: ambiguity exits 2 with the candidates, unknown names exit 1, bad usage exits 1, --depth limits blast', async () => {
  const amb = await ask(['who-uses', 'helper']);
  assert.equal(amb.code, 2); assert.match(amb.err, /a\.py#helper[\s\S]*b\.py#helper/); assert.match(amb.err, /for example "a\.py#helper"/);
  const ambJson = JSON.parse((await ask(['blast', 'helper', '--json'])).out);
  assert.equal(ambJson.error, 'ambiguous'); assert.equal(ambJson.candidates.length, 2);
  const unknown = await ask(['blast', 'doesNotExist']);
  assert.equal(unknown.code, 1); assert.match(unknown.err, /nothing matches "doesNotExist"/);
  assert.equal((await ask(['path', 'top'])).code, 1);
  assert.equal((await ask(['blast', 'leaf', '--depth', '0'])).code, 1);
  assert.match((await ask(['blast', 'leaf', '--depth', '1'])).out, /stopped after 1 steps/);
});

test('`codemap missing` lists imports that cannot work and exits 3 (like a linter, so CI can use it); 0 when there are none', async () => {
  const bad = await run(['missing', '--dir', 'test/fixtures/missing']);
  assert.equal(bad.code, 3, bad.err);
  assert.match(bad.out, /app\.py:2\s+imports ghost from lib, but lib\.py never mentions it/);
  assert.match(bad.out, /app\.ts:2\s+imports \.\/nofile/);
  assert.match(bad.out, /shapes\.py:15\s+Circle has no method aera\. Did you mean area\?/);
  assert.match(bad.out, /go\/main\.go:8\s+package util has no Reall\. Did you mean Real\?/);
  const json = JSON.parse((await run(['missing', '--dir', 'test/fixtures/missing', '--json'])).out);
  assert.deepEqual(json.names.map((x: { name: string }) => x.name).sort(), ['ghost', 'ghost', 'nosuch']);
  assert.equal(json.files.length, 2);
  assert.equal(json.methods.length, 3);
  assert.equal(json.members.length, 1);
  const good = await run(['missing', '--dir', 'test/fixtures/calls']);
  assert.equal(good.code, 0, good.out);
  assert.match(good.out, /\(0\)[\s\S]*\(0\)[\s\S]*\(0\)[\s\S]*\(0\)/);
});
