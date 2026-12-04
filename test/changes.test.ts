import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { compareProject, NotARepoError } from '../src/changes.js';
import { renderMarkdown, renderText } from '../src/shared/diff.js';

const ROOT = resolve('test/.tmp-changes'),
  CACHE = join(ROOT, 'cache');
after(() => rmSync(ROOT, { recursive: true, force: true }));
rmSync(ROOT, { recursive: true, force: true });
mkdirSync(ROOT, { recursive: true });
const ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@t',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@t',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
};
const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, env: ENV, encoding: 'utf8' }).trim();
const put = (dir: string, rel: string, text: string) => {
  mkdirSync(join(dir, rel, '..'), { recursive: true });
  writeFileSync(join(dir, rel), text);
};
const opts = (project: string, extra: object = {}) => ({ project, cacheRoot: CACHE, ...extra });

/** main: a small app. feature: a realistic change (edit, add, remove, rename, new endpoint, new package, a shell call, a new folder link), part committed, part not. */
function makeRepo(name = 'repo'): string {
  const d = join(ROOT, name);
  mkdirSync(d, { recursive: true });
  git(d, 'init', '-q', '-b', 'main');
  put(
    d,
    'app/main.py',
    'from lib.util import helper, gone_fn, soon_unused\n\n\ndef run():\n    helper()\n    gone_fn()\n    soon_unused()\n',
  );
  put(
    d,
    'lib/util.py',
    'def helper():\n    return 1\n\n\ndef gone_fn():\n    return 2\n\n\ndef soon_unused():\n    return 3\n',
  );
  put(d, 'lib/old_name.py', 'def moved():\n    return 1\n');
  put(d, 'tests/test_main.py', 'from app.main import run\n\n\ndef test_run():\n    run()\n');
  put(d, 'notes.txt', 'not code\n');
  git(d, 'add', '-A');
  git(d, 'commit', '-q', '-m', 'base');
  git(d, 'checkout', '-q', '-b', 'feature');
  put(
    d,
    'lib/util.py',
    'def helper():\n    return 10\n\n\ndef new_fn():\n    return 4\n\n\ndef soon_unused():\n    return 3\n',
  ); // helper edited, gone_fn removed, new_fn added
  put(
    d,
    'app/main.py',
    'from lib.util import helper, gone_fn\nfrom web.api import handler\n\n\ndef run():\n    helper()\n    gone_fn()\n    handler()\n',
  ); // no longer calls soon_unused; still imports the removed gone_fn; new link app -> web
  git(d, 'mv', 'lib/old_name.py', 'lib/renamed.py');
  put(d, 'lib/renamed.py', 'def moved():\n    return 2\n'); // renamed and edited
  put(
    d,
    'web/api.py',
    'import subprocess\nimport requests\nfrom fastapi import FastAPI\n\napp = FastAPI()\n\n\n@app.get("/new")\ndef handler():\n    subprocess.run(["ls"])\n    return requests.get("http://example.com").text\n',
  );
  git(d, 'add', '-A');
  git(d, 'commit', '-q', '-m', 'feature work');
  put(d, 'lib/extra.py', 'def extra():\n    return 5\n'); // a new file nobody has committed or even added
  return d;
}

test('what a change did: files, functions, endpoints, dependencies, what it broke, and what to look at, from a real git repository', async () => {
  const d = makeRepo();
  const { result: r, meta } = await compareProject(opts(d, { base: 'main' }));
  assert.equal(meta.head, 'working tree');
  assert.equal(meta.baseRef, 'main');
  // files: new (committed and not-yet-committed), removed, renamed (and edited), edited
  assert.deepEqual(r.files.added, ['lib/extra.py', 'web/api.py'], 'a file git has never seen counts as new too');
  assert.deepEqual(
    r.files.renamed,
    [{ from: 'lib/old_name.py', to: 'lib/renamed.py', changed: true }],
    'git\'s rename detection: not "removed and added"',
  );
  assert.deepEqual(r.files.removed, []);
  assert.deepEqual(r.files.changed, ['app/main.py', 'lib/util.py']);
  // functions
  assert.deepEqual(r.symbols.added.map((s) => s.name).sort(), ['extra', 'handler', 'new_fn']);
  assert.deepEqual(
    r.symbols.removed.map((s) => [s.name, s.users]),
    [['gone_fn', 1]],
    'gone_fn was removed; it had a user (main.run)',
  );
  assert.deepEqual(r.symbols.changed.map((s) => s.name).sort(), ['helper', 'moved', 'run']);
  const helper = r.symbols.changed.find((s) => s.name === 'helper')!;
  assert.ok(helper.users >= 1 && helper.files >= 1, 'what the edit could reach is worked out');
  assert.deepEqual(
    r.symbols.becameUnused.map((s) => s.name),
    ['soon_unused'],
    'it lost its last caller',
  );
  // endpoints and dependencies
  assert.deepEqual(r.endpoints.added, [{ name: 'GET /new', handler: 'web/api.py:9', called: false }]);
  assert.deepEqual(r.deps.packagesAdded, ['fastapi', 'requests']);
  assert.deepEqual(
    r.deps.folders.map((f) => `${f.from}>${f.to}`),
    ['app>web'],
  );
  assert.ok(r.deps.added.some((x) => x.from === 'app/main.py' && x.to === 'web/api.py'));
  // what it broke: main.py still imports gone_fn, which the change removed
  assert.deepEqual(
    r.broken.introduced.map((b) => `${b.kind} ${b.path}:${b.line}`),
    ['name app/main.py:1'],
  );
  assert.match(r.broken.introduced[0].text, /imports gone_fn from lib\.util, but lib\/util\.py never mentions it/);
  // things to look at, most serious first: the broken import, the shell call; then network and the new package
  const kinds = r.surprises.map((s) => s.kind);
  assert.deepEqual(kinds.slice(0, 2), ['broken', 'shell'], kinds.join());
  for (const k of ['network', 'package', 'folder-dep', 'endpoint', 'tests'])
    assert.ok(kinds.includes(k), `${k} is noticed`);
  assert.equal(r.surprises.find((s) => s.kind === 'shell')!.where, 'web/api.py:10');
  assert.match(r.surprises.find((s) => s.kind === 'tests')!.title, /code files changed and no test file did/);
  assert.equal(r.tests.codeChanged, 5);
  assert.match(r.summary.headline, /5 files changed \(2 new, 0 removed, 3 edited, 1 renamed\)[\s\S]*1 broken import/);
});

test('the same change is found without naming a base (where the branch left main), and "just my uncommitted work" works on main', async () => {
  const d = makeRepo('repo2');
  const viaDefault = await compareProject(opts(d));
  assert.match(viaDefault.meta.baseRef, /^main \(where this branch started\)$/);
  assert.deepEqual(viaDefault.result.files.added, ['lib/extra.py', 'web/api.py']);
  git(d, 'checkout', '-q', 'main');
  put(
    d,
    'lib/util.py',
    'def helper():\n    return 99\n\n\ndef gone_fn():\n    return 2\n\n\ndef soon_unused():\n    return 3\n',
  );
  const onMain = await compareProject(opts(d));
  assert.match(onMain.meta.baseRef, /uncommitted/);
  assert.deepEqual(
    onMain.result.symbols.changed.map((s) => s.name),
    ['helper'],
  );
  assert.deepEqual(onMain.result.files.added, ['lib/extra.py'], 'on main the untracked file is the only new one');
});

test('--head compares two committed versions only (not your working folder)', async () => {
  const d = makeRepo('repo3');
  const { result: r, meta } = await compareProject(opts(d, { base: 'main', head: 'feature' }));
  assert.equal(meta.head, 'feature');
  assert.deepEqual(r.files.added, ['web/api.py'], 'the uncommitted lib/extra.py is not part of the committed branch');
});

test('your working folder is never touched: no checkout, no new files, git status unchanged', async () => {
  const d = makeRepo('repo4');
  const before = git(d, 'status', '--porcelain'),
    list = (p: string) => JSON.stringify(readdirSync(p).sort());
  const top = list(d);
  await compareProject(opts(d, { base: 'main' }));
  assert.equal(git(d, 'status', '--porcelain'), before);
  assert.equal(list(d), top);
  assert.equal(git(d, 'rev-parse', '--abbrev-ref', 'HEAD'), 'feature');
  assert.ok(readdirSync(CACHE).length >= 1, 'the old version was read into the cache folder instead');
});

test('a project that is a folder of a bigger repository is compared with paths relative to that folder', async () => {
  const d = join(ROOT, 'mono');
  mkdirSync(d, { recursive: true });
  git(d, 'init', '-q', '-b', 'main');
  put(d, 'svc/a.py', 'def one():\n    return 1\n');
  put(d, 'other/b.py', 'def two():\n    return 2\n');
  git(d, 'add', '-A');
  git(d, 'commit', '-q', '-m', 'base');
  put(d, 'svc/a.py', 'def one():\n    return 11\n');
  put(d, 'other/b.py', 'def two():\n    return 22\n');
  const { result: r, meta } = await compareProject(opts(join(d, 'svc'), { base: 'HEAD' }));
  assert.equal(meta.prefix, 'svc/');
  assert.deepEqual(r.files.changed, ['a.py'], 'only this folder, paths relative to it');
  assert.deepEqual(
    r.symbols.changed.map((s) => s.name),
    ['one'],
  );
});

test('refusals: not a git repository, unknown or unsafe revisions, an empty repository', async () => {
  const plain = mkdtempSync(join(tmpdir(), 'cm-plain-'));
  put(plain, 'a.py', 'x = 1\n'); // (outside any repository: the test folder itself sits inside one)
  try {
    await assert.rejects(compareProject(opts(plain)), NotARepoError);
  } finally {
    rmSync(plain, { recursive: true, force: true });
  }
  const d = makeRepo('repo5');
  for (const bad of ['-x', 'a..b', '--upload-pack=x', 'x y', ':/foo', ''])
    await assert.rejects(
      compareProject(opts(d, { base: bad || ' ' })),
      /not a valid branch|does not know/,
      JSON.stringify(bad),
    );
  await assert.rejects(compareProject(opts(d, { base: 'no-such-branch' })), /does not know "no-such-branch"/);
  const empty = join(ROOT, 'empty');
  mkdirSync(empty, { recursive: true });
  git(empty, 'init', '-q', '-b', 'main');
  put(empty, 'a.py', 'x = 1\n');
  await assert.rejects(compareProject(opts(empty)), /no commits yet/);
});

test('no change gives a calm answer; the text and markdown versions carry the headline, the first table and the folded lists', async () => {
  const d = join(ROOT, 'calm');
  mkdirSync(d, { recursive: true });
  git(d, 'init', '-q', '-b', 'main');
  put(d, 'a.py', 'def f():\n    return 1\n');
  git(d, 'add', '-A');
  git(d, 'commit', '-q', '-m', 'x');
  const calm = await compareProject(opts(d));
  assert.equal(calm.result.summary.headline, 'No change to the structure of the code.');
  const d2 = makeRepo('repo6');
  const { result, meta } = await compareProject(opts(d2, { base: 'main' }));
  const m = { base: meta.baseRef, head: meta.head };
  const text = renderText(result, m);
  assert.match(text, /^Changes: main → working tree\n5 files changed/);
  assert.match(
    text,
    /Things to look at \(\d+\):\n\s+\[!!!\] an import of a name that does not exist\s+app\/main\.py:1/,
  );
  assert.match(text, /Removed \(1\):\n\s+gone_fn\s+function\s+lib\/util\.py:5\s+had 1 user/);
  assert.match(text, /renamed\s+lib\/old_name\.py → lib\/renamed\.py \(and edited\)/);
  const md = renderMarkdown(result, m);
  assert.match(md, /^## 🗺️ CodeMap: what this change did/);
  assert.match(md, /\| Files \| 2 new · 0 removed · 3 edited \|[\s\S]*\| Broken by this change \| 1 \|/);
  assert.match(md, /<details open><summary>⚠️ Things to look at/);
  assert.match(md, /<details><summary>➖ Removed \(1\)<\/summary>/);
  assert.match(md, /Generated by CodeMap from the code itself \(no AI\)/);
});
