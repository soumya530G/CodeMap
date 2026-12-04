import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analyzer/analyze.js';
import { blastRadius, buildIndex, find, pathBetween, whoUses } from '../src/shared/query.js';

// fixture: test/fixtures/calls
//   a.py   top() -> mid()          b.py  mid() -> leaf(), run() -> other(), helper()      c.py  leaf(), K.run() -> leaf()
//   routes.py  GET /go handler go_handler() -> top()     client.js  load() -> fetch('/go')    d.py  ping() <-> pong()
//   a.py and b.py both define helper() (ambiguous name);  go/main.go  gocaller() -> gohelper()
const load = async () => buildIndex(await analyze('test/fixtures/calls'));
const names = (xs: { name: string }[]) => xs.map((x) => x.name).sort();

test('finding things: exact symbol names, files, methods by short name; ambiguity is reported, not guessed', async () => {
  const ix = await load();
  assert.deepEqual(
    find(ix, 'leaf').map((n) => n.id),
    ['sym:c.py#leaf'],
  );
  assert.deepEqual(
    find(ix, 'c.py').map((n) => n.id),
    ['file:c.py'],
  );
  assert.deepEqual(
    find(ix, 'sym:c.py#K.run').map((n) => n.id),
    ['sym:c.py#K.run'],
  );
  assert.deepEqual(
    find(ix, 'c.py#K.run').map((n) => n.id),
    ['sym:c.py#K.run'],
    'path#name',
  );
  assert.deepEqual(
    find(ix, 'run').map((n) => n.id),
    ['sym:b.py#run'],
    'an exact name wins over method short names',
  );
  assert.deepEqual(
    find(ix, 'helper').map((n) => n.id),
    ['sym:a.py#helper', 'sym:b.py#helper'],
    'two candidates, in a stable order',
  );
  assert.deepEqual(
    find(ix, 'GET /go').map((n) => n.id),
    ['api:GET /go'],
  );
  assert.deepEqual(find(ix, 'nope'), []);
});

test('who uses X: functions are attributed to the function around each use, even in the same file', async () => {
  const ix = await load();
  const users = whoUses(ix, 'sym:c.py#leaf');
  assert.deepEqual(names(users), ['K.run', 'mid']); // K.run is in c.py itself (a same-file call)
  assert.equal(users.find((u) => u.name === 'mid')!.line, 5);
  assert.deepEqual(names(whoUses(ix, 'sym:b.py#mid')), ['top']); // across files: a.py's top() calls b.py's mid()
  assert.deepEqual(names(whoUses(ix, 'sym:a.py#top')), ['go_handler']);
  assert.deepEqual(names(whoUses(ix, 'sym:b.py#other')), ['run']); // same-file
  assert.deepEqual(names(whoUses(ix, 'sym:go/main.go#gohelper')), ['gocaller']); // Go, same file
  assert.deepEqual(whoUses(ix, 'sym:b.py#helper'), [], 'defined but never used');
});

test('who uses a file: functions that use its symbols, plus the files that import it', async () => {
  const ix = await load();
  const users = whoUses(ix, 'file:c.py');
  assert.deepEqual(names(users), ['b.py', 'mid']); // b.py imports it; mid() calls leaf(); K.run is inside c.py: not a user of c.py
  assert.ok(users.some((u) => u.kind === 'imports'));
});

test('blast radius: transitive callers by distance, with the files, endpoints and clients that are affected', async () => {
  const ix = await load();
  const b = blastRadius(ix, 'sym:c.py#leaf');
  assert.deepEqual(
    b.layers.map((l) => names(l)),
    [['K.run', 'mid'], ['top'], ['go_handler']],
  );
  assert.deepEqual(b.layers[1][0].via, 'mid');
  assert.deepEqual(b.files, ['a.py', 'b.py', 'c.py', 'routes.py']);
  assert.deepEqual(
    b.endpoints.map((e) => e.name),
    ['GET /go'],
  );
  assert.deepEqual(b.clients, ['client.js']);
  assert.equal(b.truncated, false);
  assert.ok(b.layers.flat().every((a) => a.confidence === 'exact'));
});

test('blast radius: depth limit is honoured and reported; cycles terminate; unused things have no radius', async () => {
  const ix = await load();
  const shallow = blastRadius(ix, 'sym:c.py#leaf', 1);
  assert.equal(shallow.layers.length, 1);
  assert.equal(shallow.truncated, true);
  const ping = blastRadius(ix, 'sym:d.py#ping'); // ping <-> pong
  assert.deepEqual(
    ping.layers.map((l) => names(l)),
    [['pong']],
  );
  assert.equal(ping.truncated, false);
  assert.deepEqual(blastRadius(ix, 'sym:b.py#helper').layers, []);
  assert.deepEqual(blastRadius(ix, 'sym:b.py#helper').endpoints, []);
});

test('blast radius of a file includes importers; module-level use ends the branch at that file', async () => {
  const ix = await load();
  const b = blastRadius(ix, 'file:c.py');
  assert.ok(names(b.layers[0]).includes('b.py') && names(b.layers[0]).includes('mid'));
  const load2 = blastRadius(ix, 'sym:client.js#load');
  assert.deepEqual(
    names(load2.layers.flat()),
    ['client.js'],
    'called at module level: the file itself is affected, nothing further is guessed',
  );
});

test('path between: shortest chain, with lines; says so when there is none, and shows the reverse direction', async () => {
  const ix = await load();
  const p = pathBetween(ix, 'sym:a.py#top', 'sym:c.py#leaf');
  assert.equal(p.found, true);
  assert.deepEqual(
    p.steps.map((s) => `${s.from.split('#')[1]}->${s.to.split('#')[1]}`),
    ['top->mid', 'mid->leaf'],
  );
  assert.deepEqual(
    p.steps.map((s) => s.line),
    [5, 5],
    'each step says on which line of the caller it happens',
  ); // top() calls mid() on line 5 of a.py; mid() calls leaf() on line 5 of b.py
  assert.ok(p.steps.every((s) => s.line && s.kind === 'calls'));
  const none = pathBetween(ix, 'sym:c.py#leaf', 'sym:a.py#top');
  assert.equal(none.found, false);
  assert.deepEqual(
    none.reverse!.map((s) => s.to.split('#')[1]),
    ['mid', 'leaf'],
    'but top does reach leaf',
  );
  assert.equal(
    pathBetween(ix, 'sym:b.py#helper', 'sym:a.py#top').reverse,
    undefined,
    'unrelated things: no path either way',
  );
});

test('path between files and across layers: a handler reaches the leaf through other files', async () => {
  const ix = await load();
  const p = pathBetween(ix, 'file:routes.py', 'file:c.py');
  assert.equal(p.found, true);
  assert.ok(p.steps.length >= 2 && p.steps.at(-1)!.to.includes('c.py'));
  assert.equal(pathBetween(ix, 'sym:routes.py#go_handler', 'sym:c.py#leaf').steps.length, 3); // go_handler -> top -> mid -> leaf
});

test('queries are deterministic', async () => {
  const a = await load(),
    b = await load();
  assert.deepEqual(blastRadius(a, 'sym:c.py#leaf'), blastRadius(b, 'sym:c.py#leaf'));
  assert.deepEqual(pathBetween(a, 'sym:a.py#top', 'sym:c.py#leaf'), pathBetween(b, 'sym:a.py#top', 'sym:c.py#leaf'));
});
