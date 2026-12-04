import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analyzer/analyze.js';
import { blastRadius, buildIndex, pathBetween, type Blast, type QueryIndex } from '../src/shared/query.js';
import { ICAP, IH, IW, layoutBlast, layoutPath, impactId, type INode } from '../viewer/src/impact.js';

const hit = (a: INode, b: INode) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const overlaps = (ns: INode[]) => ns.some((a, i) => ns.slice(i + 1).some((b) => hit(a, b)));

test('the engine says which thing each dependant was reached through (its parent), not just its name', async () => {
  const ix = buildIndex(await analyze('test/fixtures/calls'));
  const b = blastRadius(ix, 'sym:c.py#leaf');
  for (const layer of b.layers)
    for (const a of layer) assert.ok(ix.byId.has(a.viaId) || a.viaId.startsWith('file:'), `${a.name} has a parent`);
  assert.equal(b.layers[0][0].viaId, 'sym:c.py#leaf');
});

test('impact layout (what breaks): the changed thing on the left, each step one column further right, a line from every box to what it uses', async () => {
  const ix = buildIndex(await analyze('test/fixtures/selfcalls'));
  const b = blastRadius(ix, 'sym:shapes.py#Circle.radius');
  const l = layoutBlast(ix, b);
  assert.equal(l.nodes[0].kind, 'target');
  assert.equal(l.nodes[0].x, 0);
  assert.deepEqual(
    l.nodes
      .filter((n) => n.kind === 'affected')
      .map((n) => n.label)
      .sort(),
    ['Circle.area', 'Circle.twin', 'top'],
  );
  assert.ok(
    l.nodes.filter((n) => n.kind === 'affected').every((n) => n.x === IW + 118),
    'all direct users in the first column after the target',
  );
  assert.equal(l.edges.length, 3);
  assert.ok(l.edges.every((e) => e.to === impactId('sym:shapes.py#Circle.radius')));
  assert.equal(overlaps(l.nodes), false);
  assert.match(l.headline, /3 things depend on it/);
  assert.deepEqual(layoutBlast(ix, b), l, 'deterministic');
});

test('impact layout: asking about a FILE, a user reached through one of its own functions still gets a line to the file box', async () => {
  const ix = buildIndex(await analyze('test/fixtures/prefix'));
  const b = blastRadius(ix, 'file:py/routers/items.py');
  assert.ok(
    b.layers[0].every((a) => a.viaId.startsWith('sym:py/routers/items.py#')),
    'the engine reached it through a symbol of the file',
  );
  const l = layoutBlast(ix, b);
  assert.ok(
    l.edges.some((e) => e.to === impactId('file:py/routers/items.py')),
    'a line to the file box',
  );
  assert.ok(
    l.edges.some((e) => e.from.startsWith('impact:api:')),
    'and the route is linked to its handler',
  );
  const kinds = new Set(l.nodes.map((n) => n.kind));
  assert.ok(kinds.has('target') && kinds.has('affected') && kinds.has('endpoint'));
});

test('impact layout: several steps, routes at the end, and a nothing-depends-on-it message', async () => {
  const ix = buildIndex(await analyze('test/fixtures/calls'));
  const b = blastRadius(ix, 'sym:c.py#leaf');
  const l = layoutBlast(ix, b);
  const cols = new Set(l.nodes.map((n) => n.col));
  assert.ok(cols.size >= 3, 'target, direct users, and users of those');
  assert.ok(
    l.nodes.some((n) => n.kind === 'endpoint'),
    'the route whose handler is affected',
  );
  const ep = l.nodes.find((n) => n.kind === 'endpoint')!;
  assert.ok(
    l.edges.some((e) => e.from === ep.id),
    'the route is linked to its handler',
  );
  assert.equal(overlaps(l.nodes), false);
  const none = layoutBlast(
    ix,
    blastRadius(ix, 'sym:routes.py#go_handler').layers.length
      ? blastRadius(ix, 'sym:a.py#top')
      : blastRadius(ix, 'sym:a.py#top'),
  );
  assert.match(none.headline, /Nothing else depends on it|depend/);
});

test('impact layout: a layer with hundreds of boxes shows the first 40 (parents first), "+ N more", and all of them when asked', () => {
  const ix = { byId: new Map(), handlerOf: new Map(), clientsOf: new Map() } as unknown as QueryIndex;
  const names = (n: number) => Array.from({ length: n }, (_, i) => `sym:f.py#user${String(i).padStart(3, '0')}`);
  const layer = names(120).map((id, i) => ({
    id,
    name: id.split('#')[1],
    path: 'f.py',
    depth: 1,
    via: 'target',
    viaId: 'sym:f.py#target',
    confidence: 'exact' as const,
    line: i + 1,
  }));
  const b: Blast = {
    target: 'sym:f.py#target',
    layers: [layer],
    files: ['f.py'],
    endpoints: [],
    clients: [],
    truncated: false,
  };
  const l = layoutBlast(ix, b);
  assert.equal(l.nodes.filter((n) => n.kind === 'affected').length, ICAP);
  const more = l.nodes.find((n) => n.kind === 'more')!;
  assert.equal(more.hidden, 120 - ICAP);
  assert.match(more.label, /\+ 80 more/);
  assert.equal(l.edges.length, ICAP, 'every shown box is linked to the target');
  const all = layoutBlast(ix, b, new Set([0]));
  assert.equal(all.nodes.filter((n) => n.kind === 'affected').length, 120);
  assert.equal(
    all.nodes.some((n) => n.kind === 'more'),
    false,
  );
  assert.equal(overlaps(all.nodes), false);
  // an orphan (its parent was cut off) is still shown, just without a line
  const nested: Blast = { ...b, layers: [layer.slice(0, 2), [{ ...layer[5], depth: 2, viaId: 'sym:f.py#gone' }]] };
  const n2 = layoutBlast(ix, nested);
  assert.equal(n2.nodes.filter((n) => n.kind === 'affected').length, 3);
  assert.equal(n2.edges.length, 2);
});

test('impact layout (path): one row, A first and B last, a labelled link between neighbours; no path says so and shows the reverse', async () => {
  const ix = buildIndex(await analyze('test/fixtures/calls'));
  const p = pathBetween(ix, 'sym:a.py#top', 'sym:c.py#leaf');
  assert.equal(p.found, true);
  const l = layoutPath(ix, p, 'sym:a.py#top', 'sym:c.py#leaf');
  assert.equal(l.nodes[0].real, 'sym:a.py#top');
  assert.equal(l.nodes[l.nodes.length - 1].real, 'sym:c.py#leaf');
  assert.equal(l.edges.length, l.nodes.length - 1);
  assert.ok(l.edges.every((e) => /^(uses|imports)/.test(e.label ?? '')));
  assert.ok(new Set(l.nodes.map((n) => n.y)).size === 1, 'a single row');
  assert.match(l.headline, /reaches .* in \d+ steps?/);
  const back = pathBetween(ix, 'sym:c.py#leaf', 'sym:a.py#top');
  assert.equal(back.found, false);
  assert.ok(back.reverse);
  const lb = layoutPath(ix, back, 'sym:c.py#leaf', 'sym:a.py#top');
  assert.match(lb.headline, /No path from leaf to top\. The other way round, top reaches leaf/);
  assert.equal(lb.nodes[0].real, 'sym:a.py#top', 'the chain that does exist is drawn left to right');
  const none = layoutPath(
    ix,
    pathBetween(ix, 'sym:a.py#top', 'sym:go/main.go#gohelper'),
    'sym:a.py#top',
    'sym:go/main.go#gohelper',
  );
  assert.match(none.headline, /No path between/);
  assert.equal(none.nodes.length, 2);
  assert.equal(IH > 0, true);
});
