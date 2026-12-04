import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analyzer/analyze.js';
import { index } from '../viewer/src/data.js';
import {
  codeFilesUnder,
  directFiles,
  fileGraph,
  folderStats,
  layoutFolders,
  miniId,
  mostConnected,
  representative,
  subDirs,
  type Expanded,
  type LayoutItem,
} from '../viewer/src/folders.js';

const overlaps = (items: LayoutItem[]) => {
  // a mini or chip sits ON its folder's panel by design; everything else must stay apart
  const flat = items.filter((i) => i.kind !== 'panel'),
    panels = items.filter((i) => i.kind === 'panel');
  const hit = (a: LayoutItem, b: LayoutItem) =>
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const bad: string[] = [];
  flat.forEach((a, i) =>
    flat.slice(i + 1).forEach((b) => {
      if (hit(a, b)) bad.push(`${a.id} x ${b.id}`);
    }),
  );
  panels.forEach((a, i) =>
    panels.slice(i + 1).forEach((b) => {
      if (hit(a, b)) bad.push(`${a.id} x ${b.id}`);
    }),
  );
  return bad;
};

test('folders: file-to-file links in both directions, from imports (and without self-links or packages)', async () => {
  const idx = index(await analyze('test/fixtures/prefix'));
  const g = fileGraph(idx);
  assert.ok(g.deps.get('file:py/main.py')?.has('file:py/routers/items.py'), 'main.py uses items.py');
  assert.ok(g.rdeps.get('file:py/routers/items.py')?.has('file:py/main.py'), 'and items.py is used by main.py');
  for (const [from, to] of g.deps) assert.ok(!to.has(from), `no self-link on ${from}`);
  assert.ok(
    [...g.deps.values()].every((s) => [...s].every((t) => t.startsWith('file:'))),
    'files only: no packages',
  );
  assert.equal(fileGraph(idx), g, 'built once per graph');
});

test('folders: code files per folder (only files with a language), sub-folders, and "used by outside" counts', async () => {
  const deep = index(await analyze('test/fixtures/deep'));
  assert.equal(codeFilesUnder(deep, 'dir:.').length, 29);
  assert.equal(codeFilesUnder(deep, 'dir:a').length, 23);
  assert.equal(directFiles(deep, 'dir:a').length, 3);
  assert.deepEqual(subDirs(deep, 'dir:.'), ['dir:a', 'dir:b', 'dir:c']);
  assert.deepEqual(subDirs(deep, 'dir:a'), ['dir:a/sub']);

  const idx = index(await analyze('test/fixtures/prefix'));
  const py = folderStats(idx, 'dir:py');
  assert.equal(py.files, codeFilesUnder(idx, 'dir:py').length);
  const routers = folderStats(idx, 'dir:py/routers');
  assert.ok(routers.usedByOutside >= 1, 'main.py (outside the routers folder) uses files in it');
  assert.equal(folderStats(idx, 'dir:.').usesOutside, 0, 'the whole project has no outside');
});

test('folders: the most connected files come first when there are too many to show', async () => {
  const idx = index(await analyze('test/fixtures/prefix'));
  const all = codeFilesUnder(idx, 'dir:.');
  const top = mostConnected(idx, all, 2);
  assert.equal(top.length, 2);
  const g = fileGraph(idx),
    w = (f: string) => (g.deps.get(f)?.size ?? 0) + (g.rdeps.get(f)?.size ?? 0);
  assert.ok(
    w(top[0]) >= w(top[1]) && w(top[1]) >= Math.max(...all.filter((f) => !top.includes(f)).map(w)),
    'nothing left out is busier than what was kept',
  );
});

test('folder layout: a closed folder is one chip; opening it gives a panel in the next column; nothing overlaps; always the same answer', async () => {
  const idx = index(await analyze('test/fixtures/deep'));
  const closed = layoutFolders(idx, 'dir:.', new Map());
  assert.deepEqual(closed.map((i) => i.kind).sort(), ['chip', 'chip', 'chip', 'panel']);
  assert.equal(closed.filter((i) => i.kind === 'mini').length, 0, 'the root has no files of its own');

  const open: Expanded = new Map([
    ['dir:.', undefined],
    ['dir:a', undefined],
    ['dir:a/sub', undefined],
  ]);
  const items = layoutFolders(idx, 'dir:.', open);
  assert.equal(items.filter((i) => i.kind === 'mini').length, 3 + 20, 'a/ has 3 files and a/sub has 20');
  assert.deepEqual(
    items
      .filter((i) => i.kind === 'chip')
      .map((i) => i.id)
      .sort(),
    ['dir:b', 'dir:c'],
    'a is open, so it has no chip any more',
  );
  assert.deepEqual(overlaps(items), []);
  const x = (id: string) => items.find((i) => i.id === id)!.x;
  assert.ok(x('dir:a') > x('dir:.') && x('dir:a/sub') > x('dir:a'), 'each level sits one column further right');
  assert.deepEqual(layoutFolders(idx, 'dir:.', open), items, 'deterministic');
  // a folder showing only some of its files
  const some = layoutFolders(
    idx,
    'dir:.',
    new Map([
      ['dir:.', undefined],
      ['dir:a', undefined],
      ['dir:a/sub', ['file:a/sub/s01.py', 'file:a/sub/s02.py']],
    ]),
  );
  assert.equal(some.filter((i) => i.kind === 'mini').length, 5);
});

test('folder layout: open sibling folders stack under each other without touching', async () => {
  const idx = index(await analyze('test/fixtures/deep'));
  const items = layoutFolders(
    idx,
    'dir:.',
    new Map([
      ['dir:.', undefined],
      ['dir:a', undefined],
      ['dir:a/sub', undefined],
      ['dir:b', undefined],
      ['dir:c', undefined],
    ]),
  );
  assert.deepEqual(overlaps(items), []);
  const panel = (id: string) => items.find((i) => i.id === id && i.kind === 'panel')!;
  assert.ok(
    panel('dir:b').y >= panel('dir:a').y + panel('dir:a').h ||
      panel('dir:b').y >= panel('dir:a/sub').y + panel('dir:a/sub').h - 1,
    'b sits below everything a brought along',
  );
  assert.ok(panel('dir:c').y > panel('dir:b').y);
});

test('folder view: a related file stands for itself, else for the closed folder holding it, else for nothing', async () => {
  const idx = index(await analyze('test/fixtures/deep'));
  const visible = new Set([miniId('file:a/x1.py'), 'dir:a/sub', 'dir:.']);
  assert.equal(representative(idx, 'file:a/x1.py', visible), miniId('file:a/x1.py'));
  assert.equal(representative(idx, 'file:a/sub/s05.py', visible), 'dir:a/sub', 'inside a closed folder');
  assert.equal(representative(idx, 'file:b/y1.py', new Set(['dir:a'])), undefined, 'outside this view');
});
