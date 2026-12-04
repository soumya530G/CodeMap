import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analyzer/analyze.js';
import { buildIndex } from '../src/shared/query.js';
import { looksLikeTrace, parseTrace, resolveTrace } from '../src/shared/trace.js';

const PY = `Traceback (most recent call last):
  File "/home/me/work/calls/a.py", line 5, in top
    mid()
  File "/home/me/work/calls/b.py", line 5, in mid
    leaf()
  File "/home/me/work/calls/c.py", line 2, in leaf
    raise ValueError("boom")
  File "/usr/lib/python3.12/site-packages/lib.py", line 9, in deep
ValueError: boom`;
const NODE = `Error: boom
    at leaf (/srv/app/c.py:2:9)
    at mid (/srv/app/b.py:5:3)
    at top (/srv/app/a.py:5:3)
    at Module._compile (node:internal/modules/cjs/loader:1256:14)`;
const GO = `panic: boom

goroutine 1 [running]:
main.leaf(...)
\t/work/calls/c.go:12
main.mid()
\t/work/calls/b.go:30 +0x1d
main.main()
\t/work/calls/a.go:8 +0x1d`;

test('parseTrace reads Python, Node, Firefox and Go traces, always oldest call first', () => {
  assert.deepEqual(
    parseTrace(PY).map((f) => `${f.path.split('/').pop()}:${f.line}:${f.fn}`),
    ['a.py:5:top', 'b.py:5:mid', 'c.py:2:leaf', 'lib.py:9:deep'],
  );
  const node = parseTrace(NODE).filter((f) => /\.py$/.test(f.path));
  assert.deepEqual(
    node.map((f) => f.fn),
    ['top', 'mid', 'leaf'],
    'Node lists the newest first; we flip it',
  );
  assert.deepEqual(
    parseTrace(
      'foo@http://localhost:4173/assets/index.js:9:64364\nbar@http://localhost:4173/assets/index.js:8:51530',
    ).map((f) => f.fn),
    ['bar', 'foo'],
  );
  assert.deepEqual(
    parseTrace(GO).map((f) => `${f.path.split('/').pop()}:${f.line}:${f.fn}`),
    ['a.go:8:main', 'b.go:30:mid', 'c.go:12:leaf'],
  );
  assert.deepEqual(parseTrace('just some text\nwith no frames'), []);
});

test('looksLikeTrace needs several lines and at least one frame', () => {
  assert.equal(looksLikeTrace(PY), true);
  assert.equal(looksLikeTrace('File "a.py", line 3'), false, 'one line is a search, not a paste');
  assert.equal(looksLikeTrace('hello\nworld'), false);
});

test('resolveTrace matches frames to project files (absolute or relative paths) and to the function around the line; library frames are counted and skipped', async () => {
  const ix = buildIndex(await analyze('test/fixtures/calls'));
  const t = resolveTrace(ix, parseTrace(PY));
  assert.deepEqual(
    t.frames.map((f) => f.symbolId),
    ['sym:a.py#top', 'sym:b.py#mid', 'sym:c.py#leaf'],
  );
  assert.equal(t.skipped, 1, 'the site-packages frame');
  assert.equal(t.total, 4);
  assert.equal(t.suspect?.symbolId, 'sym:c.py#leaf');
  assert.equal(t.suspect?.line, 2);
  const rel = resolveTrace(ix, parseTrace('File "c.py", line 7, in run\nFile "a.py", line 5, in top'));
  assert.deepEqual(
    rel.frames.map((f) => f.symbolId),
    ['sym:c.py#K.run', 'sym:a.py#top'],
    'relative paths, and a method found by its line',
  );
});

test('resolveTrace: a function calling itself is one frame with the newest line; module-level code is the file', async () => {
  const ix = buildIndex(await analyze('test/fixtures/calls'));
  const t = resolveTrace(
    ix,
    parseTrace('File "d.py", line 3, in ping\nFile "d.py", line 3, in ping\nFile "d.py", line 99, in <module>'),
  );
  assert.equal(t.frames.length, 2);
  assert.equal(t.frames[0].symbolId, 'sym:d.py#ping');
  assert.equal(t.frames[1].symbolId, undefined, 'line 99 is beyond every function: module-level code of the file');
  assert.equal(t.frames[1].fileId, 'file:d.py');
  assert.equal(resolveTrace(ix, parseTrace('File "/nowhere/zzz.py", line 1, in x')).frames.length, 0);
});

test('layoutTrace: one row in call order, the last box is the red "it failed here" one, links say which line calls the next', async () => {
  const { layoutTrace } = await import('../viewer/src/impact.js');
  const ix = buildIndex(await analyze('test/fixtures/calls'));
  const t = resolveTrace(ix, parseTrace(PY));
  const l = layoutTrace(ix, t.frames, t.skipped);
  assert.deepEqual(
    l.nodes.map((n) => n.label),
    ['top', 'mid', 'leaf'],
  );
  assert.deepEqual(
    l.nodes.map((n) => n.kind),
    ['step', 'step', 'target'],
  );
  assert.deepEqual(
    l.nodes.map((n) => n.x),
    [...l.nodes.map((n) => n.x)].sort((a, b) => a - b),
    'left to right in call order',
  );
  assert.deepEqual(
    l.edges.map((e) => e.label),
    ['calls · line 5', 'calls · line 5'],
  );
  assert.equal(l.nodes[2].line, 2);
  assert.match(l.headline, /3 steps in your code, ending in leaf/);
  assert.match(l.detail, /line 2.*1 library frame skipped/);
});

test('exampleTrace: a made-up trace from a real chain of calls, which resolves back to the same chain', async () => {
  const { exampleTrace } = await import('../src/shared/trace.js');
  const ix = buildIndex(await analyze('test/fixtures/calls'));
  const text = exampleTrace(ix)!;
  assert.ok(text, 'the project has calls to follow');
  assert.ok(looksLikeTrace(text));
  const t = resolveTrace(ix, parseTrace(text));
  assert.deepEqual(
    t.frames.map((f) => f.symbolId),
    ['sym:routes.py#go_handler', 'sym:a.py#top', 'sym:b.py#mid', 'sym:c.py#leaf'],
    'the longest chain: go_handler calls top calls mid calls leaf',
  );
  assert.equal(t.skipped, 0);
  assert.equal(
    exampleTrace(buildIndex(await analyze('test/fixtures/overview-empty'))),
    undefined,
    'nothing to follow: no example',
  );
});
