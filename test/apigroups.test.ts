import test from 'node:test';
import assert from 'node:assert/strict';
import { groupEndpoints, shortPaths, subGroups, GROUP_MIN, type EpInfo } from '../viewer/src/apigroups.js';

const ep = (name: string, extra: Partial<EpInfo> = {}): EpInfo => ({
  id: `ep:${name}`,
  name,
  symKind: 'route',
  ...extra,
});
const summary = (eps: EpInfo[]) => groupEndpoints(eps).map((g) => `${g.label}=${g.ids.length}`);

test('api groups: the first path segment is the group; {id} and :id do not matter; the shared /api/v1 start is dropped', () => {
  const eps = [
    ep('GET /api/v1/orders'),
    ep('POST /api/v1/orders'),
    ep('GET /api/v1/orders/{id}'),
    ep('DELETE /api/v1/orders/:id'),
    ep('GET /api/v1/users'),
    ep('GET /api/v1/users/{id}/items'),
  ];
  assert.deepEqual(summary(eps), ['/orders=4', '/users=2']);
  const g = groupEndpoints(eps).find((x) => x.label === '/orders')!;
  assert.deepEqual(g.methods, [
    ['GET', 2],
    ['DELETE', 1],
    ['POST', 1],
  ]);
});

test('api groups: calls to other services and calls with no matching route get their own groups, at the end', () => {
  const eps = [
    ep('GET /orders'),
    ep('GET /users'),
    ep('GET https://pay.example.com/charge', { symKind: 'external-api' }),
    ep('POST /legacy', { symKind: 'unmatched' }),
  ];
  assert.deepEqual(summary(eps), ['/orders=1', '/users=1', 'Other services=1', 'No matching route=1']);
});

test('api groups: many one-endpoint groups are gathered into one, not listed one by one', () => {
  const names = 'a b c d e f g h i j'.split(' ');
  const eps = [...names.map((n) => ep(`GET /${n}`)), ep('GET /big'), ep('POST /big')];
  assert.deepEqual(summary(eps), ['/big=2', 'Other endpoints=10']);
});

test('api groups: one big group stays one group (its tab gets a header per resource, see subGroups)', () => {
  const eps = [
    ...Array.from({ length: 10 }, (_, i) => ep(`GET /shop/orders/${i}x`)),
    ...Array.from({ length: 10 }, (_, i) => ep(`GET /shop/users/${i}y`)),
    ep('GET /health'),
    ep('GET /metrics'),
  ];
  assert.deepEqual(summary(eps), ['/health=1', '/metrics=1', '/shop=20']);
});

test('api groups: when the paths give no split (every path starts with a {parameter}), the handler file does', () => {
  const eps = Array.from({ length: 20 }, (_, i) => ep(`GET /{org}/r${i}`, { file: i < 12 ? 'svc/a.py' : 'svc/b.py' }));
  assert.deepEqual(summary(eps), ['svc/a.py=12', 'svc/b.py=8']);
  // without a known file there is nothing better: one group
  assert.deepEqual(summary(eps.map((e) => ({ ...e, file: undefined }))), ['/ (root)=20']);
});

test('api groups: an endpoint at the root, and a project of one prefix, still make sense', () => {
  assert.deepEqual(summary([ep('GET /'), ep('GET /ping')]), ['/ (root)=1', '/ping=1']);
  assert.deepEqual(summary([ep('GET /only')]), ['/only=1']);
});

test('api groups: every endpoint is in exactly one group', () => {
  const eps = [
    ...Array.from({ length: 40 }, (_, i) => ep(`${['GET', 'POST'][i % 2]} /r${i % 7}/${i}`)),
    ep('GET https://x.dev/y', { symKind: 'external-api' }),
  ];
  const ids = groupEndpoints(eps).flatMap((g) => g.ids);
  assert.equal(ids.length, eps.length);
  assert.equal(new Set(ids).size, eps.length);
  assert.ok(GROUP_MIN >= 10, 'small projects stay flat');
});

test('api groups: shortPaths drops the start every route shares, keeps the rest, and leaves a single route whole', () => {
  const eps = [ep('GET /api/v1/orders'), ep('POST /api/v1/orders/{id}/items'), ep('GET /api/v1/users')];
  assert.deepEqual([...shortPaths(eps).values()], ['/orders', '/orders/{id}/items', '/users']);
  // nothing in common: nothing dropped
  assert.deepEqual([...shortPaths([ep('GET /a/x'), ep('GET /b/y')]).values()], ['/a/x', '/b/y']);
  // one route alone is never shortened to nothing
  assert.deepEqual([...shortPaths([ep('GET /api/orders')]).values()], ['/api/orders']);
  // calls to other services are not routes: they are not in the map
  assert.equal(shortPaths([ep('GET https://x.dev/y', { symKind: 'external-api' })]).size, 0);
});

test('api groups: a path-start group says so (its start can be left out inside it); other groups do not', () => {
  const g = groupEndpoints([
    ep('GET /api/orders'),
    ep('GET /api/orders/{id}'),
    ep('GET /api/users'),
    ep('GET /api/users/{id}'),
  ]);
  assert.deepEqual(
    g.map((x) => [x.label, x.prefix]),
    [
      ['/orders', true],
      ['/users', true],
    ],
  );
  const calls = groupEndpoints([ep('GET /a'), ep('GET https://x.dev/y', { symKind: 'external-api' })]);
  assert.deepEqual(
    calls.map((x) => [x.label, x.prefix]),
    [
      ['/a', true],
      ['Other services', false],
    ],
  );
  // handler-file groups are files, not path starts
  const byFile = groupEndpoints(
    Array.from({ length: 20 }, (_, i) => ep(`GET /{org}/r${i}`, { file: i < 12 ? 'svc/a.py' : 'svc/b.py' })),
  );
  assert.deepEqual(
    byFile.map((x) => x.prefix),
    [false, false],
  );
});

test('api groups: a big tab gets a header per resource; one-offs are gathered; a small or flat tab gets none', () => {
  const rels = [
    '/roles',
    '/roles',
    '/roles/{}',
    '/roles/{}',
    '/roles/assign',
    '/permissions',
    '/permissions',
    '/me',
    '/me',
    '/login',
    '/logout',
    '/register',
    '/refresh',
  ].map((rel, i) => ({ id: `e${i}`, rel }));
  const sg = subGroups(rels)!;
  assert.deepEqual(
    sg.map((x) => [x.label, x.ids.length]),
    [
      ['/me', 2],
      ['/permissions', 2],
      ['/roles', 5],
      ['Other endpoints', 4],
    ],
  );
  assert.equal(sg.flatMap((x) => x.ids).length, rels.length, 'every endpoint is under exactly one header');
  assert.equal(subGroups(rels.slice(0, 9)), undefined, 'a small tab needs no headers');
  assert.equal(
    subGroups(Array.from({ length: 14 }, (_, i) => ({ id: `x${i}`, rel: `/r${i}` }))),
    undefined,
    'nothing clusters: no headers',
  );
});
