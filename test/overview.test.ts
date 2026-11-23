import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analyzer/analyze.js';
import { index } from '../viewer/src/data.js';
import { summarize } from '../viewer/src/overview.js';

test('overview: counts, languages, entry points (main(), web page, conventional names) and busiest files', async () => {
  const o = summarize(index(await analyze('test/fixtures/overview')));
  assert.equal(o.name, 'overview');
  assert.equal(o.folders, 5);                                       // js, svc, cmd, cmd/tool, docs
  assert.ok(o.files >= 8 && o.codeFiles >= 7 && o.codeFiles < o.files, 'a markdown file is a file but not code');
  assert.equal(o.languages[0].name, 'JavaScript');                  // 4 js files: the biggest language comes first
  assert.deepEqual(o.starts.map(s => s.path), ['cmd/tool/main.go', 'svc/main.py', 'index.html']);   // main() beats a conventional name, which beats a bare web page
  assert.match(o.starts[0].why, /main\(\)/);
  assert.equal(o.hubs[0].path, 'js/util.js');
  assert.equal(o.hubs[0].usedBy, 3);                                // app.js, other.js, third.js
  assert.equal(o.endpoints, 0);
});

test('overview: a project with no code says so instead of inventing things', async () => {
  const o = summarize(index(await analyze('test/fixtures/overview-empty')));
  assert.equal(o.codeFiles, 0); assert.equal(o.starts.length, 0); assert.equal(o.hubs.length, 0); assert.deepEqual(o.languages, []);
});

test('overview: API endpoints are counted, and the busiest-files list is deterministic', async () => {
  const idx = index(await analyze('test/fixtures/api'));
  assert.ok(summarize(idx).endpoints >= 8);
  assert.deepEqual(summarize(idx), summarize(idx));
});

test('overview: nothing looks like an entry point -> suggest the file that uses the most and is used by nothing', async () => {
  const o = summarize(index(await analyze('test/fixtures/overview-fallback')));
  assert.deepEqual(o.starts.map(s => s.path), ['report.py']);        // report.py uses a.py and b.py; nothing uses it
  assert.match(o.starts[0].why, /uses the most/);
  assert.deepEqual(o.hubs.map(h => h.path).sort(), ['pkg/a.py', 'pkg/b.py']);
});
