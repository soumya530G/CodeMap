import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { serve } from '../src/serve.js';

let server: Server;
let base = '';
before(async () => {
  const s = await serve('test/fixtures/methods', 0, {}, true);
  server = s.server;
  base = `http://127.0.0.1:${s.port}`;
});
after(() => {
  server.close();
});
const get = async (q: string) => {
  const r = await fetch(`${base}/source?${q}`);
  return { status: r.status, body: (await r.json()) as any };
};

test('/source returns the requested lines of a code file (works even before the page has loaded the graph)', async () => {
  const { status, body } = await get('path=ts/lib.ts&from=2&to=4');
  assert.equal(status, 200);
  assert.equal(body.from, 2);
  assert.equal(body.to, 4);
  assert.equal(body.total, 7);
  assert.equal(body.lines.length, 3);
  assert.match(body.lines[0], /export class Widget/);
  assert.match(body.abs, /test[\\/]fixtures[\\/]methods[\\/]ts[\\/]lib\.ts$/);
});

test('/source clamps ranges instead of failing, and has no trailing phantom line', async () => {
  const a = await get('path=ts/lib.ts&from=5&to=999');
  assert.deepEqual([a.body.from, a.body.to, a.body.lines.length], [5, 7, 3]);
  assert.equal(a.body.truncated, false, 'asking past the end of the file is not a cut-off');
  const b = await get('path=ts/lib.ts&from=0&to=1');
  assert.deepEqual([b.body.from, b.body.to], [1, 1]);
  const c = await get('path=ts/lib.ts'); // no range: from the top
  assert.equal(c.body.lines.length, 7);
  const d = await get('path=ts/lib.ts&from=6&to=2'); // reversed: still sane
  assert.ok(d.body.to >= d.body.from);
});

test('/source refuses path tricks, absolute paths, non-code files and unknown files', async () => {
  for (const p of [
    '../../package.json',
    '..%2F..%2Fpackage.json',
    'ts/../../../../etc/passwd',
    '/etc/passwd',
    'C:/Windows/win.ini',
    'ts//lib.ts',
    '',
    'ts%00/lib.ts',
  ])
    assert.equal((await get(`path=${p}`)).status, 400, `should reject: ${p}`);
  assert.equal((await get('path=go/go.mod')).status, 404, 'go.mod is a project file but not code we read');
  assert.equal((await get('path=nope/missing.ts')).status, 404);
  assert.equal((await get('path=ts')).status, 404, 'a folder is not a file');
});

test('/source never returns more than the maximum window', async () => {
  const { mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const dir = 'test/.tmp-source';
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/big.py`, Array.from({ length: 1000 }, (_, i) => `x${i} = ${i}`).join('\n') + '\n');
  const s = await serve(dir, 0, {}, true);
  try {
    const r = (await (await fetch(`http://127.0.0.1:${s.port}/source?path=big.py&from=1&to=100000`)).json()) as any;
    assert.equal(r.lines.length, 400);
    assert.equal(r.total, 1000);
    assert.equal(r.truncated, true);
    const r2 = (await (await fetch(`http://127.0.0.1:${s.port}/source?path=big.py&from=401&to=800`)).json()) as any;
    assert.equal(r2.lines[0], 'x400 = 400');
    assert.equal(r2.truncated, false);
  } finally {
    s.server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the server only answers to localhost names (DNS-rebinding guard)', async () => {
  const { request } = await import('node:http');
  const port = new URL(base).port;
  const ask = (host: string) =>
    new Promise<number>((ok, fail) => {
      const r = request(
        { host: '127.0.0.1', port, path: '/source?path=ts/lib.ts&from=1&to=1', headers: { Host: host } },
        (res) => {
          res.resume();
          ok(res.statusCode ?? 0);
        },
      );
      r.on('error', fail);
      r.end();
    });
  for (const good of [`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`, 'localhost', 'LOCALHOST:80'])
    assert.equal(await ask(good), 200, good);
  for (const bad of [
    'evil.example.com',
    `evil.example.com:${port}`,
    `localhost.evil.com:${port}`,
    `127.0.0.1.evil.com`,
    'localhost@evil.com',
    '10.0.0.5:4173',
  ])
    assert.equal(await ask(bad), 403, `should refuse Host: ${bad}`);
  // ...for every route, not just /source
  const graph = await new Promise<number>((ok) => {
    request({ host: '127.0.0.1', port, path: '/graph.json', headers: { Host: 'evil.example.com' } }, (r) => {
      r.resume();
      ok(r.statusCode ?? 0);
    }).end();
  });
  assert.equal(graph, 403);
});

test('the page is never served from the browser cache (so a rebuilt viewer shows up on a plain reload); hashed asset files may be cached', async () => {
  const page = await fetch(`${base}/`);
  assert.equal(page.headers.get('cache-control'), 'no-cache');
  const html = await page.text();
  const asset = /\/?assets\/[^"']+\.js/.exec(html)?.[0];
  if (asset)
    assert.match((await fetch(`${base}/${asset.replace(/^\//, '')}`)).headers.get('cache-control') ?? '', /immutable/);
});

test('/source?all=1 returns the whole file (for the code view, which draws only what is on screen); windows still work as before', async () => {
  const r = await fetch(`${base}/source?path=ts/lib.ts&all=1`);
  const j = (await r.json()) as any;
  assert.equal(r.status, 200);
  assert.deepEqual([j.from, j.to, j.total, j.truncated, j.lines.length], [1, 7, 7, false, 7]);
  const w = (await (await fetch(`${base}/source?path=ts/lib.ts&from=2&to=3`)).json()) as any;
  assert.deepEqual([w.from, w.to, w.lines.length], [2, 3, 2]);
  assert.equal((await fetch(`${base}/source?path=../x.py&all=1`)).status, 400, 'the same path guards apply');
});

test('a file that is over the size limit says so (size, limit, where it is) instead of a vague error, with the same guards as before', async () => {
  const { cpSync, mkdirSync, rmSync, writeFileSync } = await import('node:fs');
  const dir = 'test/.tmp-toobig';
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  cpSync('test/fixtures/calls', dir, { recursive: true });
  const s = await serve(dir, 0, { maxFileKB: 20 }, true);
  const url = `http://127.0.0.1:${s.port}`;
  try {
    await fetch(`${url}/graph.json`); // CodeMap has read the project: a.py is a known code file
    assert.equal((await fetch(`${url}/source?path=a.py&all=1`)).status, 200);
    writeFileSync(`${dir}/a.py`, 'x = 1\n'.repeat(8000)); // ...and it grows past the limit (48 KB > 20 KB)
    const r = await fetch(`${url}/source?path=a.py&all=1`);
    const j = (await r.json()) as any;
    assert.equal(r.status, 413);
    assert.deepEqual([j.tooBig, j.sizeKB, j.limitKB], [true, 47, 20]);
    assert.match(j.abs, /\.tmp-toobig[\\/]a\.py$/);
    assert.equal((await fetch(`${url}/source?path=../x.py`)).status, 400);
  } finally {
    s.server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Markdown and text files can be read like code; settings files (yaml, toml) are listed in the project but never served', async () => {
  const s = await serve('test/fixtures/docs', 0, {}, true);
  try {
    const at = `http://127.0.0.1:${s.port}`;
    const g = (await (await fetch(`${at}/graph.json`)).json()) as {
      nodes: { path?: string; kind: string; lang?: string }[];
    };
    const listed = g.nodes.filter((n) => n.kind === 'file').map((n) => n.path);
    for (const p of ['README.md', 'notes/todo.txt', 'config.yaml', 'settings.toml'])
      assert.ok(listed.includes(p), `${p} is in the tree`);
    const read = async (p: string) => {
      const r = await fetch(`${at}/source?path=${encodeURIComponent(p)}&all=1`);
      return { status: r.status, body: (await r.json()) as any };
    };
    const md = await read('README.md');
    assert.equal(md.status, 200);
    assert.equal(md.body.lines[0], '# The docs project');
    assert.equal(md.body.total, 6);
    const txt = await read('notes/todo.txt');
    assert.equal(txt.status, 200);
    assert.deepEqual(txt.body.lines, ['Plain notes, one thing per line.', 'Call the printer person.']);
    for (const p of ['config.yaml', 'settings.toml']) {
      const r = await read(p);
      assert.equal(r.status, 404, `${p} is not served`);
      assert.doesNotMatch(JSON.stringify(r.body), /not-for-the-code-panel|also-not-for/);
    }
  } finally {
    s.server.close();
  }
});
