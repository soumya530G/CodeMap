import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analyzer/analyze.js';
import { buildItems, search } from '../viewer/src/search.js';

const items = async () => buildItems(await analyze('test/fixtures/api'));
const ids = (hs: { id: string }[]) => hs.map((h) => h.id);

test('search: exact name beats prefix beats substring', async () => {
  const hits = search(await items(), 'getUser');
  assert.equal(hits[0].id, 'sym:svc/server.js#getUser');
  const p = search(await items(), 'get');
  assert.ok(p[0].label.toLowerCase().startsWith('get'));
});

test('search: finds files, folders, symbols and endpoints', async () => {
  const it = await items();
  assert.ok(ids(search(it, 'client.ts')).includes('file:web/client.ts'));
  assert.ok(ids(search(it, 'gosvc')).includes('dir:gosvc'));
  assert.ok(ids(search(it, '/orders')).includes('api:GET /orders/{}'));
  assert.ok(ids(search(it, 'create_item')).includes('sym:svc/app.py#create_item'));
});

test('search: multi-word queries match name + path, fuzzy fallback, empty -> nothing', async () => {
  const it = await items();
  assert.ok(ids(search(it, 'getuser server')).includes('sym:svc/server.js#getUser'));
  assert.ok(ids(search(it, 'crtitm')).includes('sym:svc/app.py#create_item'));
  assert.deepEqual(search(it, '   '), []);
  assert.deepEqual(search(it, 'zzzzqqq'), []);
});

test('search: deterministic', async () => {
  const it = await items();
  assert.deepEqual(search(it, 'a'), search(it, 'a'));
});

test('search: an exact folder/file path outranks things inside it', async () => {
  const it = await items();
  assert.equal(search(it, 'svc')[0].id, 'dir:svc');
  assert.equal(search(it, 'web/client.ts')[0].id, 'file:web/client.ts');
  assert.equal(search(it, 'gosvc')[0].id, 'dir:gosvc');
});

test('search: fuzzy matching ignores very long names (noise in big projects)', () => {
  const mk = (label: string) => ({
    id: label,
    kind: 'symbol' as const,
    label,
    sub: 'x.go',
    key: `${label} x.go`.toLowerCase(),
    nameLower: label.toLowerCase(),
  });
  const hits = search([mk('ServeHTTP'), mk('TestPDFServiceCheck_NotSetUpWarnsTheOperatorAboutTHeProxy')], 'servehttp');
  assert.deepEqual(
    hits.map((h) => h.id),
    ['ServeHTTP'],
  );
  assert.deepEqual(
    search([mk('create_item')], 'crtitm').map((h) => h.id),
    ['create_item'],
  ); // short fuzzy still works
});
