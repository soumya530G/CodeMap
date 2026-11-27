import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { serve } from '../src/serve.js';

const DIR = 'test/.tmp-graphcache';
const servers: Server[] = [];
after(() => { servers.forEach(s => s.close()); rmSync(DIR, { recursive: true, force: true }); });
const names = async (base: string, q = '') => ((await (await fetch(`${base}/graph.json${q}`)).json()) as { nodes: { name: string; kind: string }[] }).nodes.filter(n => n.kind === 'file').map(n => n.name);

test('a page load reads the project again (a reload shows your edits), unless a reading was made in the last few seconds', async () => {
  rmSync(DIR, { recursive: true, force: true }); mkdirSync(DIR, { recursive: true }); cpSync('test/fixtures/calls', DIR, { recursive: true });
  const { server, port } = await serve(DIR, 0, {}, true); servers.push(server);
  const base = `http://127.0.0.1:${port}`;
  process.env.CODEMAP_FRESH_MS = '60000';
  try {
    assert.ok((await names(base)).includes('a.py'));
    writeFileSync(`${DIR}/brand_new.py`, 'def fresh():\n    return 1\n');
    assert.equal((await names(base)).includes('brand_new.py'), false, 'a reading made moments ago is reused (this is what the startup reading is for)');
    assert.equal((await names(base, '?refresh=1')).includes('brand_new.py'), true, 'Sync always reads again');
    writeFileSync(`${DIR}/another.py`, 'def more():\n    return 2\n');
    process.env.CODEMAP_FRESH_MS = '0';
    assert.equal((await names(base)).includes('another.py'), true, 'once the reading is old, a plain load reads again: a reload shows your edits');
  } finally { delete process.env.CODEMAP_FRESH_MS; }
});

test('requests that arrive together share one analysis, and /source does not start another', async () => {
  rmSync(DIR, { recursive: true, force: true }); mkdirSync(DIR, { recursive: true }); cpSync('test/fixtures/calls', DIR, { recursive: true });
  const { server, port } = await serve(DIR, 0, {}, true); servers.push(server);
  const base = `http://127.0.0.1:${port}`;
  const bodies = await Promise.all([fetch(`${base}/graph.json`), fetch(`${base}/graph.json`), fetch(`${base}/graph.json?refresh=1`), fetch(`${base}/source?path=a.py&from=1&to=3`)].map(async p => (await p).text()));
  assert.equal(bodies[0], bodies[1]);
  assert.equal(bodies[0], bodies[2], 'a refresh that arrives during a reading joins it instead of starting a second one');
  assert.match(bodies[3], /from b import mid/);
});
