import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { join, resolve } from 'node:path';
import { serve } from '../src/serve.js';
import { sanitize } from '../src/state.js';

const HOME = resolve('test/.tmp-home');
const ROOT = resolve('test/.tmp-state');
before(() => {
  process.env.CODEMAP_HOME = HOME;
  rmSync(HOME, { recursive: true, force: true });
  rmSync(ROOT, { recursive: true, force: true });
});
after(() => {
  delete process.env.CODEMAP_HOME;
  rmSync(HOME, { recursive: true, force: true });
  rmSync(ROOT, { recursive: true, force: true });
});

const project = (path: string) => {
  const d = join(ROOT, path);
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, 'a.py'), 'x = 1\n');
  return d;
};
const up = async (dir: string) => {
  const s = await serve(dir, 0, {}, true);
  return { ...s, url: `http://127.0.0.1:${s.port}` };
};
const get = async (url: string) => (await fetch(`${url}/state`)).json() as Promise<any>;
const put = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${url}/state`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

test('state starts empty, saves what you send, and merges later patches', async () => {
  const s = await up(project('one/app'));
  try {
    const first = await get(s.url);
    assert.deepEqual(first.global, {});
    assert.deepEqual(first.project, {});
    assert.equal(first.meta.root, 'app');
    assert.equal(
      (await put(s.url, { global: { colorMode: 'file' }, project: { explored: ['file:a.py'], startDismissed: true } }))
        .status,
      200,
    );
    assert.equal((await put(s.url, { project: { filters: { hideLangs: ['css'], treeText: 'src' } } })).status, 200);
    assert.equal((await put(s.url, { project: { filters: { showStd: true } } })).status, 200); // filters merge by key
    const now = await get(s.url);
    assert.equal(now.global.colorMode, 'file');
    assert.deepEqual(now.project.explored, ['file:a.py']);
    assert.equal(now.project.startDismissed, true);
    assert.deepEqual(now.project.filters, { hideLangs: ['css'], treeText: 'src', showStd: true });
  } finally {
    s.server.close();
  }
});

test('the bug that motivated this: progress survives the port changing between runs', async () => {
  const dir = project('two/app');
  const a = await up(dir);
  await put(a.url, { project: { explored: ['file:a.py'] } });
  a.server.close();
  const b = await up(dir); // a different server, a different (random) port
  try {
    assert.notEqual(a.port, b.port);
    assert.deepEqual((await get(b.url)).project.explored, ['file:a.py']);
  } finally {
    b.server.close();
  }
});

test('the other motivating bug: two projects with the same folder name keep separate state', async () => {
  const x = await up(project('left/app')),
    y = await up(project('right/app'));
  try {
    await put(x.url, { project: { explored: ['file:from-left.py'] } });
    assert.deepEqual((await get(y.url)).project, {}, 'the right-hand "app" has not been touched');
    assert.deepEqual((await get(x.url)).project.explored, ['file:from-left.py']);
    // preferences that follow you are shared between projects
    await put(x.url, { global: { density: 'compact' } });
    assert.equal((await get(y.url)).global.density, 'compact');
  } finally {
    x.server.close();
    y.server.close();
  }
});

test('state is stored in the config folder, never inside the project, with no leftover temp files', async () => {
  const dir = project('three/app');
  const s = await up(dir);
  try {
    await put(s.url, { project: { explored: ['file:a.py'] }, global: { bar: false } });
    assert.deepEqual(readdirSync(dir).sort(), ['a.py'], 'nothing was written into the project');
    const files = readdirSync(join(HOME, 'projects'));
    assert.ok(files.length >= 1 && files.every((f) => f.endsWith('.json')), String(files));
    assert.ok(readdirSync(HOME).includes('settings.json'));
    assert.ok(
      !readdirSync(HOME)
        .concat(files)
        .some((f) => f.endsWith('.tmp')),
      'writes are atomic',
    );
    const saved = JSON.parse(
      readFileSync(
        join(
          HOME,
          'projects',
          files.find((f) => readFileSync(join(HOME, 'projects', f), 'utf8').includes('three'))!,
        ),
        'utf8',
      ),
    );
    assert.equal(saved.path, dir); // keyed by the full path, readable by a human
  } finally {
    s.server.close();
  }
});

test('bad input is refused with a clear message and changes nothing', async () => {
  const s = await up(project('four/app'));
  try {
    await put(s.url, { project: { explored: ['file:keep.py'] } });
    for (const [body, msg] of [
      [{ global: { colorMode: 'neon' } }, /colorMode/],
      [{ global: { density: 5 } }, /density/],
      [{ global: { bar: 'yes' } }, /bar/],
      [{ project: { explored: 'file:a.py' } }, /explored/],
      [{ project: { explored: [1, 2] } }, /explored/],
      [{ project: { startDismissed: 1 } }, /startDismissed/],
      [{ project: { filters: { showStd: 'x' } } }, /showStd/],
      [{ project: { filters: [] } }, /filters/],
      [[], /object/],
      [{ global: [] }, /objects/],
    ] as [unknown, RegExp][]) {
      const r = await put(s.url, body);
      assert.equal(r.status, 400, JSON.stringify(body));
      assert.match(((await r.json()) as any).error, msg);
    }
    assert.equal((await put(s.url, '{not json')).status, 400);
    assert.equal((await fetch(`${s.url}/state`, { method: 'PUT', body: '{}' })).status, 415, 'JSON only');
    assert.equal((await fetch(`${s.url}/state`, { method: 'DELETE' })).status, 405);
    assert.deepEqual((await get(s.url)).project.explored, ['file:keep.py'], 'nothing above changed it');
    // unknown keys are ignored, not stored
    await put(s.url, { project: { explored: ['file:keep.py'], evil: '<script>' }, bogus: 1 });
    assert.equal((await get(s.url)).project.evil, undefined);
    // too big
    const huge = await put(s.url, { project: { explored: Array.from({ length: 60_000 }, (_, i) => `file:${i}`) } });
    assert.ok([400, 413].includes(huge.status), `huge list refused, got ${huge.status}`);
  } finally {
    s.server.close();
  }
});

test('a web page on another site cannot write your state', async () => {
  const s = await up(project('five/app'));
  const send = (headers: Record<string, string>) =>
    new Promise<number>((ok, fail) => {
      const r = request(
        `${s.url}/state`,
        { method: 'PUT', headers: { 'content-type': 'application/json', ...headers } },
        (res) => {
          res.resume();
          ok(res.statusCode ?? 0);
        },
      );
      r.on('error', fail);
      r.end('{"global":{"bar":false}}');
    });
  try {
    assert.equal(await send({ Origin: 'https://evil.example.com' }), 403);
    assert.equal(await send({ 'Sec-Fetch-Site': 'cross-site' }), 403);
    assert.equal(await send({ Origin: s.url }), 200, 'our own page is fine');
    assert.equal(await send({}), 200, 'no Origin (curl, scripts) is fine');
    assert.equal(await send({ Host: 'evil.example.com' }), 403, 'and the Host guard still applies');
  } finally {
    s.server.close();
  }
});

test('every true/false filter the viewer defines is accepted by the server (that is how Test files was once not remembered)', async () => {
  const { DEFAULT_FILTERS } = await import('../viewer/src/filters.js');
  const bools = Object.entries(DEFAULT_FILTERS)
    .filter(([, v]) => typeof v === 'boolean')
    .map(([k]) => k);
  const r = sanitize({ project: { filters: Object.fromEntries(bools.map((k) => [k, true])) } });
  assert.ok(typeof r !== 'string', String(r));
  assert.deepEqual(Object.keys((r as { project: { filters: object } }).project.filters).sort(), bools.sort());
});

test('pinned Tree folders: a short list of strings is kept, anything else is refused', () => {
  const ok = sanitize({ project: { treePins: ['dir:src', 'dir:src/api'] } });
  assert.deepEqual((ok as { project: { treePins: string[] } }).project.treePins, ['dir:src', 'dir:src/api']);
  assert.match(String(sanitize({ project: { treePins: 'dir:src' } })), /treePins/);
  assert.match(String(sanitize({ project: { treePins: Array(20).fill('dir:x') } })), /treePins/);
});

test('sanitize keeps every filter option the viewer has (a missing one would silently not be remembered) and the filters version', () => {
  const all = [
    'showStd',
    'showExternal',
    'showSamePkg',
    'showInside',
    'showUsedBy',
    'showSource',
    'showDebug',
    'showLines',
    'groupByFile',
    'showUnmatched',
    'showExternalApi',
    'showTests',
  ];
  const r = sanitize({ project: { filters: { ...Object.fromEntries(all.map((k) => [k, true])), v: 2 } } });
  assert.ok(typeof r !== 'string', String(r));
  assert.deepEqual(Object.keys((r as { project: { filters: object } }).project.filters).sort(), [...all, 'v'].sort());
  assert.match(String(sanitize({ project: { filters: { v: 'two' } } })), /filters\.v/);
  assert.match(String(sanitize({ project: { filters: { v: 1.5 } } })), /filters\.v/);
});

test('a saved canvas is validated (types, sizes), saved per project, and null clears it', async () => {
  const canvas = {
    v: 1,
    focus: { id: 'file:a.py' },
    page: 'files',
    trail: { stops: [{ id: 'file:a.py' }], index: 0 },
    files: [{ id: 'file:a.py', x: 10.4, y: 20 }],
    links: [{ id: 'a:s:b->b', s: 'file:a.py', sh: 's:b', t: 'file:b.py', th: 't:file', d: 1 }],
    folders: {
      root: 'dir:.',
      open: [
        ['dir:.', null],
        ['dir:sub', ['file:sub/x.py']],
      ],
    },
    views: { files: [1, 2, 0.8] },
  };
  const ok = sanitize({ project: { canvas } }) as { project: { canvas?: { files: { x: number }[] } } };
  assert.equal(ok.project.canvas?.files[0].x, 10, 'numbers are rounded');
  for (const bad of [
    { ...canvas, v: 2 },
    { ...canvas, page: 'impact' },
    { ...canvas, files: [{ id: 'x', x: 'a', y: 1 }] },
    { ...canvas, files: Array.from({ length: 501 }, (_, i) => ({ id: `f${i}`, x: 0, y: 0 })) },
    { ...canvas, links: [{ id: 1 }] },
    { ...canvas, folders: { root: 'dir:.', open: [['dir:.', 'no']] } },
    { ...canvas, views: { files: [1, 2] } },
    'text',
  ])
    assert.equal(
      typeof sanitize({ project: { canvas: bad } }),
      'string',
      `refused: ${JSON.stringify(bad).slice(0, 60)}`,
    );
  const s = await up(project('canvas/app'));
  try {
    assert.equal((await put(s.url, { project: { canvas } })).status, 200);
    assert.equal((await get(s.url)).project.canvas.links[0].d, 1);
    assert.equal((await put(s.url, { project: { canvas: { v: 1 } } })).status, 400, 'a bad canvas changes nothing');
    assert.equal((await get(s.url)).project.canvas.focus.id, 'file:a.py');
    assert.equal((await put(s.url, { project: { canvas: null } })).status, 200);
    assert.equal((await get(s.url)).project.canvas, null, 'null clears it');
  } finally {
    s.server.close();
  }
});
