import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analyzer/analyze.js';
import { blastRadius, buildIndex } from '../src/shared/query.js';
import type { Graph } from '../src/analyzer/types.js';

let g: Graph;
const graph = async () => (g ??= await analyze('test/fixtures/selfcalls'));
/** "who calls <symbol>": the names of the functions that reference it, with how sure we are */
const callers = async (id: string) => {
  const ix = buildIndex(await graph());
  return (ix.callersOf.get(id) ?? [])
    .map((r) => `${ix.byId.get(r.caller)?.name ?? r.caller}:${r.line}:${r.confidence}`)
    .sort();
};

test('Python: self.m() inside a class links the caller method to the method (exact), and the first parameter can be called anything', async () => {
  assert.deepEqual(await callers('sym:shapes.py#Circle.radius'), [
    'Circle.area:15:exact',
    'Circle.twin:31:exact',
    'top:35:exact',
  ]); // top: the named class Circle.radius(None)
  assert.deepEqual(await callers('sym:shapes.py#Circle.area'), []);
});

test('Python: a method found on a base class of the same file is a best guess; super().m() goes to the base; Cls.m() works for inherited statics', async () => {
  assert.deepEqual(
    await callers('sym:shapes.py#Base.describe'),
    ['Circle.report:24:heuristic'],
    'self.describe() in Circle is inherited from Base',
  );
  assert.deepEqual(
    await callers('sym:shapes.py#Base.name'),
    ['Base.describe:3:exact', 'Circle.name:21:heuristic'],
    'self.name() inside Base; super().name() from Circle',
  );
  assert.deepEqual(
    await callers('sym:shapes.py#Base.make'),
    ['Circle.report:25:heuristic'],
    'Circle.make() is Base.make through inheritance',
  );
});

test('Python: a base class that is IMPORTED from another file is followed too (best guess)', async () => {
  assert.deepEqual(await callers('sym:base.py#Engine.start'), ['Car.drive:6:heuristic']);
});

test('Python: plain attributes (not methods) make no link', async () => {
  const ix = buildIndex(await graph());
  assert.equal(
    [...ix.callersOf.keys()].some((k) => k.endsWith('title')),
    false,
  );
});

test('TypeScript: this.m(), super.m() and Cls.m()', async () => {
  assert.deepEqual(
    await callers('sym:widget.ts#Widget.step'),
    ['Sub.go:7:heuristic', 'Widget.run:2:exact'],
    'this.step() in Widget, and this.step() in Sub (inherited)',
  );
  assert.deepEqual(await callers('sym:widget.ts#Widget.run'), ['Sub.go:7:heuristic'], 'super.run()');
  assert.deepEqual(
    await callers('sym:widget.ts#Widget.helper'),
    ['Widget.step:3:exact'],
    'Widget.helper() inside the class',
  );
  const ix = buildIndex(await graph());
  assert.equal(
    [...ix.callersOf.keys()].some((k) => k.endsWith('missing')),
    false,
    'a method nobody defines is not invented',
  );
});

test('Go: calls on the method receiver, even when several types use the same receiver name, and across files of the package', async () => {
  assert.deepEqual(
    await callers('sym:go/server.go#Server.init'),
    ['Server.Start:7:exact', 'Server.other:3:exact'],
    'the second one is in another file of the package',
  );
  assert.deepEqual(
    await callers('sym:go/server.go#Client.dial'),
    ['Client.Do:14:exact'],
    'both types call their receiver `s`: they must not be mixed up',
  );
  assert.deepEqual(await callers('sym:go/more.go#Server.other'), ['Server.Start:8:exact']);
});

test('what breaks: changing a method now reaches its callers inside the same class (blast radius)', async () => {
  const ix = buildIndex(await graph());
  const b = blastRadius(ix, 'sym:shapes.py#Circle.radius');
  const names = b.layers
    .flat()
    .map((a) => a.name)
    .sort();
  assert.deepEqual(names, ['Circle.area', 'Circle.twin', 'top']);
  const b2 = blastRadius(ix, 'sym:go/server.go#Server.init');
  assert.deepEqual(b2.layers[0].map((a) => a.name).sort(), ['Server.Start', 'Server.other']);
  assert.ok(b2.layers.flat().some((a) => a.name === 'Server.Start') && b2.layers.length >= 1);
});

test('the same-file links stay out of the boxes (they are for questions, not for the file rows)', async () => {
  const gg = await graph();
  const e = gg.edges.find((x) => x.from === 'file:shapes.py' && x.to === 'sym:shapes.py#Circle.radius');
  assert.ok(e && e.sameFile === true && e.confidence === 'exact');
  const cross = gg.edges.find((x) => x.from === 'file:car.py' && x.to === 'sym:base.py#Engine.start');
  assert.ok(
    cross && !cross.sameFile && cross.confidence === 'heuristic',
    'a base class in another file is a normal (best guess) link',
  );
});
