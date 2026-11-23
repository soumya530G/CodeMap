import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analyzer/analyze.js';
import { index } from '../viewer/src/data.js';
import { buildProgress, dirProgress, exploredCount, newlyCompleted } from '../viewer/src/progress.js';

const load = async () => buildProgress(index(await analyze('test/fixtures/overview')));
// overview fixture: index.html, js/{app,other,third,util}.js, svc/main.py, cmd/tool/main.go ; docs/readme.md is not code

test('progress: only code files count, and every folder above a file counts it', async () => {
  const p = await load();
  assert.equal(p.total, 7);                                                   // md is not code
  assert.deepEqual(p.filesUnder.get('dir:js')!.sort(), ['file:js/app.js', 'file:js/other.js', 'file:js/third.js', 'file:js/util.js']);
  assert.equal(p.filesUnder.get('dir:.')!.length, 7);
  assert.equal(p.filesUnder.get('dir:cmd')!.length, 1);
  assert.equal(p.filesUnder.get('dir:cmd/tool')!.length, 1);
  assert.equal(p.filesUnder.get('dir:docs'), undefined);
});

test('progress: done/total per folder; opening a non-code file or an unknown id changes nothing', async () => {
  const p = await load();
  const ex = new Set(['file:js/app.js', 'file:js/util.js', 'file:docs/readme.md', 'file:ghost.js']);
  assert.deepEqual(dirProgress(p, ex, 'dir:js'), { done: 2, total: 4 });
  assert.deepEqual(dirProgress(p, ex, 'dir:svc'), { done: 0, total: 1 });
  assert.equal(exploredCount(p, ex), 2);
  assert.deepEqual(dirProgress(p, new Set(), 'dir:nope'), { done: 0, total: 0 });
});

test('progress: a folder is celebrated once, when its last file is opened, and single-file folders never are', async () => {
  const p = await load();
  const js = ['file:js/app.js', 'file:js/other.js', 'file:js/third.js'];
  assert.deepEqual(newlyCompleted(p, new Set(js), new Set()), []);                       // 3 of 4
  const all = new Set([...js, 'file:js/util.js']);
  assert.deepEqual(newlyCompleted(p, all, new Set()), ['dir:js']);
  assert.deepEqual(newlyCompleted(p, all, new Set(['dir:js'])), [], 'already celebrated');
  assert.deepEqual(newlyCompleted(p, new Set(['file:svc/main.py', 'file:cmd/tool/main.go']), new Set()), [], 'svc and cmd/tool hold one file each');
});

test('progress: finishing everything celebrates the folders deepest first, then the project', async () => {
  const p = await load();
  const everything = new Set(p.filesUnder.get('dir:.')!);
  assert.deepEqual(newlyCompleted(p, everything, new Set()), ['dir:js', 'dir:.']);
  assert.deepEqual(newlyCompleted(p, everything, new Set(['dir:js'])), ['dir:.']);
});
