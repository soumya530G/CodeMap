import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { resolve } from 'node:path';
import { serve } from '../src/serve.js';

const DIR = 'test/.tmp-graphcache';
const servers: Server[] = [];
after(() => {
  servers.forEach((s) => s.close());
  rmSync(DIR, { recursive: true, force: true });
});
const names = async (base: string, q = '') =>
  ((await (await fetch(`${base}/graph.json${q}`)).json()) as { nodes: { name: string; kind: string }[] }).nodes
    .filter((n) => n.kind === 'file')
    .map((n) => n.name);

test('a page load reads the project again (a reload shows your edits), unless a reading was made in the last few seconds', async () => {
  rmSync(DIR, { recursive: true, force: true });
  mkdirSync(DIR, { recursive: true });
  cpSync('test/fixtures/calls', DIR, { recursive: true });
  const { server, port } = await serve(DIR, 0, {}, true);
  servers.push(server);
  const base = `http://127.0.0.1:${port}`;
  process.env.CODEMAP_FRESH_MS = '60000';
  try {
    assert.ok((await names(base)).includes('a.py'));
    writeFileSync(`${DIR}/brand_new.py`, 'def fresh():\n    return 1\n');
    assert.equal(
      (await names(base)).includes('brand_new.py'),
      false,
      'a reading made moments ago is reused (this is what the startup reading is for)',
    );
    assert.equal((await names(base, '?refresh=1')).includes('brand_new.py'), true, 'Sync always reads again');
    writeFileSync(`${DIR}/another.py`, 'def more():\n    return 2\n');
    process.env.CODEMAP_FRESH_MS = '0';
    assert.equal(
      (await names(base)).includes('another.py'),
      true,
      'once the reading is old, a plain load reads again: a reload shows your edits',
    );
  } finally {
    delete process.env.CODEMAP_FRESH_MS;
  }
});

test('requests that arrive together share one analysis, and /source does not start another', async () => {
  rmSync(DIR, { recursive: true, force: true });
  mkdirSync(DIR, { recursive: true });
  cpSync('test/fixtures/calls', DIR, { recursive: true });
  const { server, port } = await serve(DIR, 0, {}, true);
  servers.push(server);
  const base = `http://127.0.0.1:${port}`;
  const bodies = await Promise.all(
    [
      fetch(`${base}/graph.json`),
      fetch(`${base}/graph.json`),
      fetch(`${base}/graph.json?refresh=1`),
      fetch(`${base}/source?path=a.py&from=1&to=3`),
    ].map(async (p) => (await p).text()),
  );
  assert.equal(bodies[0], bodies[1]);
  assert.equal(
    bodies[0],
    bodies[2],
    'a refresh that arrives during a reading joins it instead of starting a second one',
  );
  assert.match(bodies[3], /from b import mid/);
});

test('/context gives the project map and the state of AGENTS.md / CLAUDE.md (none, no map, current, stale); it reads only, and refuses a silly budget', async () => {
  const { buildContext, withBlock } = await import('../src/shared/context.js');
  const { analyze } = await import('../src/analyzer/analyze.js');
  rmSync(DIR, { recursive: true, force: true });
  mkdirSync(DIR, { recursive: true });
  cpSync('test/fixtures/calls', DIR, { recursive: true });
  const { server, port } = await serve(DIR, 0, {}, true);
  servers.push(server);
  const base = `http://127.0.0.1:${port}`;
  const get = async (q = '') => {
    const r = await fetch(`${base}/context${q}`);
    return { status: r.status, body: (await r.json()) as any };
  };
  const first = await get();
  assert.equal(first.status, 200);
  assert.match(first.body.text, /^## Project map: /);
  assert.equal(first.body.budget, 1500);
  assert.ok(first.body.project.endsWith('.tmp-graphcache'));
  assert.deepEqual(first.body.files, [
    { name: 'AGENTS.md', state: 'none' },
    { name: 'CLAUDE.md', state: 'none' },
  ]);
  assert.ok((await get('?budget=300')).body.tokens <= first.body.tokens, 'a smaller budget is never bigger');
  assert.equal((await get('?budget=300')).body.budget, 300);
  for (const bad of ['?budget=5', '?budget=abc', '?budget=99999', '?budget=-1'])
    assert.equal((await get(bad)).status, 400, `refused ${bad}`);
  writeFileSync(`${DIR}/AGENTS.md`, '# Notes\n');
  assert.equal((await get()).body.files[0].state, 'no-map');
  const g = await analyze(DIR);
  writeFileSync(`${DIR}/AGENTS.md`, withBlock('# Notes\n', buildContext(g, 300).text)); // written with another size than the default: still current
  assert.equal((await get()).body.files[0].state, 'current', 'compared at the size of the map in the file');
  writeFileSync(`${DIR}/CLAUDE.md`, withBlock(undefined, buildContext(g, 1500).text));
  assert.equal((await get('?budget=1500')).body.files[1].state, 'current');
  writeFileSync(`${DIR}/brand_new.py`, 'def fresh():\n    return 1\n');
  await fetch(`${base}/graph.json?refresh=1`);
  assert.deepEqual(
    (await get()).body.files.map((f: { state: string }) => f.state),
    ['stale', 'stale'],
    'the code changed since',
  );
});

test('a reload of a project where nothing changed reuses the graph; an edit, a new file or Sync-after-an-edit rebuilds it', async () => {
  rmSync(DIR, { recursive: true, force: true });
  mkdirSync(DIR, { recursive: true });
  cpSync('test/fixtures/calls', DIR, { recursive: true });
  const { server, port } = await serve(DIR, 0, {}, true);
  servers.push(server);
  const base = `http://127.0.0.1:${port}`;
  process.env.CODEMAP_FRESH_MS = '0';
  const how = async (q = '') => (await fetch(`${base}/graph.json${q}`)).headers.get('x-codemap-graph');
  try {
    await how(); // (the reading made at startup)
    assert.equal(
      await how(),
      'reused',
      'nothing changed: no rebuild, even though the reading is older than the fresh window',
    );
    assert.equal(await how('?refresh=1'), 'reused', 'Sync with nothing changed has nothing new to find');
    const later = new Date(Date.now() + 5000);
    utimesSync(`${DIR}/a.py`, later, later); // same size, newer date: counts as an edit
    assert.equal(await how(), 'rebuilt', 'a touched file is noticed');
    assert.equal(await how(), 'reused');
    writeFileSync(`${DIR}/brand_new.py`, 'def fresh():\n    return 1\n');
    assert.equal(await how('?refresh=1'), 'rebuilt', 'a new file is noticed by Sync');
    assert.equal(await how(), 'reused');
    rmSync(`${DIR}/brand_new.py`);
    assert.equal(await how(), 'rebuilt', 'a removed file is noticed');
  } finally {
    delete process.env.CODEMAP_FRESH_MS;
  }
});

test('the reading cache is kept on disk: a restart reuses it, an edit is still noticed, and a stale, foreign or damaged file is ignored', async () => {
  const { loadParseCache, saveParseCache, cacheFile } = await import('../src/analyzer/diskcache.js');
  const HOME = `${DIR}-home`;
  rmSync(HOME, { recursive: true, force: true });
  rmSync(DIR, { recursive: true, force: true });
  mkdirSync(HOME, { recursive: true });
  mkdirSync(DIR, { recursive: true });
  cpSync('test/fixtures/calls', DIR, { recursive: true });
  process.env.CODEMAP_HOME = HOME;
  try {
    const first = await serve(DIR, 0, {}, true);
    servers.push(first.server);
    const g1 = await (await fetch(`http://127.0.0.1:${first.port}/graph.json`)).text();
    for (let i = 0; i < 50 && !existsSync(cacheFile(DIR)); i++) await new Promise((r) => setTimeout(r, 50));
    assert.ok(existsSync(cacheFile(DIR)), 'saved after the first reading');
    assert.ok(resolve(cacheFile(DIR)).startsWith(resolve(HOME)), 'inside the config folder, never the project');
    first.server.close();
    const saved = loadParseCache(DIR);
    assert.ok(saved.size > 0 && saved.has('a.py'), 'the next start gets the earlier readings');
    const second = await serve(DIR, 0, {}, true);
    servers.push(second.server);
    assert.equal(
      await (await fetch(`http://127.0.0.1:${second.port}/graph.json`)).text(),
      g1,
      'same graph after a restart',
    );
    second.server.close();
    // an edit made while CodeMap was not running is still seen (the entry no longer matches the file's size/date)
    writeFileSync(`${DIR}/a.py`, `${readFileSync(`${DIR}/a.py`, 'utf8')}\ndef added_while_off():\n    return 1\n`);
    const third = await serve(DIR, 0, {}, true);
    servers.push(third.server);
    assert.match(await (await fetch(`http://127.0.0.1:${third.port}/graph.json`)).text(), /added_while_off/);
    third.server.close();
    // another project's file, a stale stamp and garbage are all ignored (and never crash a start)
    const other = `${DIR}-other`;
    mkdirSync(other, { recursive: true });
    try {
      saveParseCache(DIR, loadParseCache(DIR));
      await new Promise((r) => setTimeout(r, 200));
      assert.equal(loadParseCache(other).size, 0, 'a project reads only its own file');
      writeFileSync(cacheFile(DIR), 'this is not a cache');
      assert.equal(loadParseCache(DIR).size, 0, 'damaged: ignored');
      const fourth = await serve(DIR, 0, {}, true);
      servers.push(fourth.server);
      assert.match(
        await (await fetch(`http://127.0.0.1:${fourth.port}/graph.json`)).text(),
        /a\.py/,
        'starts fine from a damaged cache',
      );
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  } finally {
    delete process.env.CODEMAP_HOME;
    rmSync(HOME, { recursive: true, force: true });
  }
});

test('what counts as a change: codemap.config.json and real files rebuild the graph; a file .gitignore hides does not', async () => {
  rmSync(DIR, { recursive: true, force: true });
  mkdirSync(DIR, { recursive: true });
  cpSync('test/fixtures/calls', DIR, { recursive: true });
  writeFileSync(`${DIR}/.gitignore`, 'secret_*.py\n');
  const { server, port } = await serve(DIR, 0, {}, true);
  servers.push(server);
  const base = `http://127.0.0.1:${port}`;
  process.env.CODEMAP_FRESH_MS = '0';
  const how = async () => (await fetch(`${base}/graph.json`)).headers.get('x-codemap-graph');
  try {
    await how();
    assert.equal(await how(), 'reused');
    writeFileSync(`${DIR}/secret_notes.py`, 'def hidden():\n    return 1\n');
    assert.equal(await how(), 'reused', 'a file the .gitignore hides is not part of the graph, so it is not a change');
    writeFileSync(`${DIR}/codemap.config.json`, JSON.stringify({ ignore: ['c.py'] }));
    assert.equal(await how(), 'rebuilt', 'changing the project config counts');
    const names = (await (await fetch(`${base}/graph.json`)).json()) as { nodes: { name: string }[] };
    assert.equal(
      names.nodes.some((n) => n.name === 'c.py'),
      false,
      'and the new setting is applied',
    );
    assert.equal(await how(), 'reused');
  } finally {
    delete process.env.CODEMAP_FRESH_MS;
  }
});

test('Sync reports how many files are new, edited and removed (and zero when nothing changed)', async () => {
  const dir = `${DIR}-synced`;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  cpSync('test/fixtures/calls', dir, { recursive: true });
  const { server, port } = await serve(dir, 0, {}, true);
  servers.push(server);
  const base = `http://127.0.0.1:${port}`;
  const sync = async () => {
    const r = await fetch(`${base}/graph.json?refresh=1`);
    await r.arrayBuffer();
    return r.headers.get('x-codemap-synced');
  };
  try {
    await fetch(`${base}/graph.json`).then((r) => r.arrayBuffer()); // the first reading
    assert.equal(await sync(), '0,0,0', 'nothing changed');
    writeFileSync(`${dir}/a.py`, 'def top():\n    return 1\n\n\ndef helper():\n    return 2\n');
    assert.equal(await sync(), '0,0,1', 'one file edited');
    assert.equal(await sync(), '0,0,0', 'and it is not counted again');
    writeFileSync(`${dir}/brand_new.py`, 'def extra():\n    return 1\n');
    writeFileSync(`${dir}/another_new.py`, 'def more():\n    return 2\n');
    rmSync(`${dir}/d.py`);
    assert.equal(await sync(), '2,1,0', 'two new, one removed');
    const plain = await fetch(`${base}/graph.json`);
    await plain.arrayBuffer();
    assert.equal(plain.headers.get('x-codemap-synced'), null, 'a plain page load does not claim a sync');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
