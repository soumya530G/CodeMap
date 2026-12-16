import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tidyLayout, type LBox } from '../viewer/src/layout.js';

const opts = { colWidth: 390, gapX: 130, gapY: 40 };
const box = (id: string, height = 200): LBox => ({ id, height });
const overlaps = (boxes: LBox[], pos: ReturnType<typeof tidyLayout>) =>
  boxes.some((a, i) =>
    boxes.slice(i + 1).some((b) => {
      const pa = pos.get(a.id)!,
        pb = pos.get(b.id)!;
      return pa.x === pb.x && pa.y < pb.y + b.height && pb.y < pa.y + a.height;
    }),
  );

test('tidy: a chain runs left to right, one column per step', () => {
  const pos = tidyLayout(
    [box('a'), box('b'), box('c')],
    [
      { source: 'a', target: 'b' },
      { source: 'b', target: 'c' },
    ],
    opts,
  );
  assert.deepEqual([pos.get('a')!.x, pos.get('b')!.x, pos.get('c')!.x], [0, 520, 1040]);
});

test('tidy: boxes in one column never overlap, even with different heights', () => {
  const boxes = [box('root', 150), box('x', 500), box('y', 90), box('z', 300)];
  const pos = tidyLayout(
    boxes,
    ['x', 'y', 'z'].map((t) => ({ source: 'root', target: t })),
    opts,
  );
  assert.equal(overlaps(boxes, pos), false);
  const col = ['x', 'y', 'z'].map((id) => pos.get(id)!);
  assert.ok(col.every((p) => p.x === 520));
  assert.ok(
    [...col].sort((a, b) => a.y - b.y).every((p, i, arr) => i === 0 || p.y >= arr[i - 1].y + 90 + 40),
    'at least the gap apart',
  );
});

test('tidy: importers (edges pointing INTO a box) end up to its left', () => {
  const pos = tidyLayout([box('target'), box('importer')], [{ source: 'importer', target: 'target' }], opts);
  assert.ok(pos.get('importer')!.x < pos.get('target')!.x);
});

test('tidy: cycles and self-loops terminate and still give every box a place', () => {
  const boxes = [box('a'), box('b'), box('c')];
  const pos = tidyLayout(
    boxes,
    [
      { source: 'a', target: 'b' },
      { source: 'b', target: 'c' },
      { source: 'c', target: 'a' },
      { source: 'a', target: 'a' },
    ],
    opts,
  );
  assert.equal(pos.size, 3);
  assert.equal(overlaps(boxes, pos), false);
  assert.ok(pos.get('a')!.x < pos.get('b')!.x && pos.get('b')!.x < pos.get('c')!.x);
});

test('tidy: unconnected boxes stack in the first column; unknown ids in edges are ignored; empty input works', () => {
  const boxes = [box('a'), box('b')];
  const pos = tidyLayout(boxes, [{ source: 'a', target: 'ghost' }], opts);
  assert.equal(pos.get('a')!.x, 0);
  assert.equal(pos.get('b')!.x, 0);
  assert.equal(overlaps(boxes, pos), false);
  assert.equal(tidyLayout([], [], opts).size, 0);
});

test('tidy: a child sits level with its parent, and results are deterministic', () => {
  const boxes = [box('p', 300), box('c', 100)];
  const edges = [{ source: 'p', target: 'c' }];
  const pos = tidyLayout(boxes, edges, opts);
  assert.equal(pos.get('c')!.y + 50, pos.get('p')!.y + 150, 'centres line up');
  assert.deepEqual([...tidyLayout(boxes, edges, opts)], [...pos]);
});

test('tidy: a hub with many children wraps into extra lanes instead of one very tall column', () => {
  const kids = Array.from({ length: 6 }, (_, i) => box(`k${i}`, 400));
  const boxes = [box('hub', 300), ...kids];
  const edges = kids.map((k) => ({ source: 'hub', target: k.id }));
  const tall = tidyLayout(boxes, edges, opts); // no limit: all in one column
  assert.equal(new Set(kids.map((k) => tall.get(k.id)!.x)).size, 1);
  const wrapped = tidyLayout(boxes, edges, { ...opts, maxColHeight: 1100 });
  const xs = [...new Set(kids.map((k) => wrapped.get(k.id)!.x))].sort((a, b) => a - b);
  assert.ok(xs.length >= 2, `expected several lanes, got ${xs}`);
  assert.equal(overlaps(boxes, wrapped), false);
  const bottom = Math.max(...kids.map((k) => wrapped.get(k.id)!.y + 400));
  assert.ok(bottom <= 1100 + 400, `lanes stay roughly within the limit (${bottom})`);
  assert.ok(wrapped.get('hub')!.x < xs[0], 'the hub stays left of its children');
});

test('tidy: boxes in a later column are pushed right of every lane of the column before', () => {
  const kids = Array.from({ length: 5 }, (_, i) => box(`k${i}`, 450));
  const boxes = [box('hub', 200), ...kids, box('leaf', 200)];
  const edges = [...kids.map((k) => ({ source: 'hub', target: k.id })), { source: 'k0', target: 'leaf' }];
  const pos = tidyLayout(boxes, edges, { ...opts, maxColHeight: 1000 });
  const maxKidX = Math.max(...kids.map((k) => pos.get(k.id)!.x));
  assert.ok(pos.get('leaf')!.x > maxKidX, 'leaf is to the right of all child lanes');
  assert.equal(overlaps(boxes, pos), false);
});

/** Does the straight line source -> target (right edge to left edge, at mid height) run behind some other box? */
const linesBehindBoxes = (
  boxes: LBox[],
  edges: { source: string; target: string }[],
  pos: ReturnType<typeof tidyLayout>,
) => {
  const h = new Map(boxes.map((b) => [b.id, b.height]));
  const bad: string[] = [];
  for (const e of edges) {
    const s = pos.get(e.source)!,
      t = pos.get(e.target)!;
    const x1 = s.x + opts.colWidth,
      x2 = t.x;
    if (x2 - x1 < 1) continue;
    const y1 = s.y + h.get(e.source)! / 2,
      y2 = t.y + h.get(e.target)! / 2;
    const yAt = (x: number) => y1 + ((y2 - y1) * (x - x1)) / (x2 - x1);
    for (const b of boxes) {
      if (b.id === e.source || b.id === e.target) continue;
      const p = pos.get(b.id)!;
      if (p.x < x1 - 1 || p.x + opts.colWidth > x2 + 1) continue;
      const lo = Math.min(yAt(p.x), yAt(p.x + opts.colWidth)),
        hi = Math.max(yAt(p.x), yAt(p.x + opts.colWidth));
      if (hi >= p.y && lo <= p.y + b.height) bad.push(`${e.source}>${e.target} behind ${b.id}`);
    }
  }
  return bad;
};

test('tidy: a line never runs behind a box that is not one of its ends (the "notenest" shape)', () => {
  // main -> notes -> {config, deps, storage}; deps -> storage; storage -> models; notes -> models:  notes -> storage skips the deps column
  const boxes = [
    box('main', 220),
    box('notes', 330),
    box('config', 260),
    box('deps', 220),
    box('storage', 440),
    box('models', 300),
  ];
  const edges = [
    { source: 'main', target: 'notes' },
    { source: 'main', target: 'config' },
    { source: 'notes', target: 'deps' },
    { source: 'notes', target: 'storage' },
    { source: 'deps', target: 'storage' },
    { source: 'notes', target: 'models' },
    { source: 'storage', target: 'models' },
  ];
  const pos = tidyLayout(boxes, edges, opts);
  assert.deepEqual(linesBehindBoxes(boxes, edges, pos), []);
  assert.equal(overlaps(boxes, pos), false, 'and no two boxes overlap');
  assert.ok(Math.min(...[...pos.values()].map((p) => p.y)) === 0, 'still starts at the top');
  // deterministic: same input, same output
  assert.deepEqual([...tidyLayout(boxes, edges, opts)], [...pos]);
});
