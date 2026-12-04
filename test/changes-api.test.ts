import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import type { Server } from 'node:http';
import { join, resolve } from 'node:path';
import { serve } from '../src/serve.js';

const ROOT = resolve('test/.tmp-changes-api');
const ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@t',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@t',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
};
const servers: Server[] = [];
before(() => {
  rmSync(ROOT, { recursive: true, force: true });
  mkdirSync(join(ROOT, 'home'), { recursive: true });
  process.env.CODEMAP_HOME = join(ROOT, 'home');
});
after(() => {
  servers.forEach((s) => s.close());
  delete process.env.CODEMAP_HOME;
  rmSync(ROOT, { recursive: true, force: true });
});
const up = async (dir: string) => {
  const s = await serve(dir, 0, {}, true);
  servers.push(s.server);
  return `http://127.0.0.1:${s.port}`;
};

test('/changes gives what the change did for the served project; refuses bad revisions and non-repositories with a reason; it only reads', async () => {
  const d = join(ROOT, 'repo');
  mkdirSync(d, { recursive: true });
  const git = (...a: string[]) => execFileSync('git', a, { cwd: d, env: ENV, encoding: 'utf8' });
  writeFileSync(`${d}/a.py`, 'def f():\n    return 1\n');
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-q', '-m', 'x');
  writeFileSync(`${d}/a.py`, 'def f():\n    return 2\n\n\ndef g():\n    return 3\n');
  writeFileSync(`${d}/b.py`, 'def h():\n    return 4\n');
  const before = git('status', '--porcelain');
  const base = await up(d);
  const ok = await fetch(`${base}/changes`);
  const j = (await ok.json()) as any;
  assert.equal(ok.status, 200);
  assert.equal(j.meta.head, 'working tree');
  assert.match(j.meta.baseRef, /uncommitted/);
  assert.deepEqual(j.result.files.added, ['b.py']);
  assert.deepEqual(
    j.result.symbols.changed.map((s: any) => s.name),
    ['f'],
  );
  assert.deepEqual(j.result.symbols.added.map((s: any) => s.name).sort(), ['g', 'h']);
  const again = (await (await fetch(`${base}/changes`)).json()) as any;
  assert.deepEqual(again.result.summary, j.result.summary, 'a second ask is the same answer');
  for (const bad of ['-x', 'a..b', 'x y', 'no-such-branch']) {
    const r = await fetch(`${base}/changes?base=${encodeURIComponent(bad)}`);
    assert.equal(r.status, 400, bad);
    assert.ok(((await r.json()) as any).error.length > 10);
  }
  assert.equal(git('status', '--porcelain'), before, 'your working folder is untouched');
  const plain = mkdtempSync(join(tmpdir(), 'cm-plain-'));
  writeFileSync(`${plain}/a.py`, 'x = 1\n');
  try {
    const r = await fetch(`${await up(plain)}/changes`);
    const e = (await r.json()) as any;
    assert.equal(r.status, 400);
    assert.equal(e.notRepo, true);
    assert.match(e.error, /not inside a git repository/);
  } finally {
    rmSync(plain, { recursive: true, force: true });
  }
});

test('a repository opened by link has no history here: /changes says so instead of looking at the cache folder', async () => {
  process.env.CODEMAP_REPO_INFO = JSON.stringify({
    url: 'https://github.com/o/r',
    display: 'github.com/o/r',
    name: 'r',
    key: 'a'.repeat(20),
    commit: 'b'.repeat(40),
    fetchedAt: new Date().toISOString(),
  });
  try {
    const d = join(ROOT, 'linked');
    mkdirSync(d, { recursive: true });
    writeFileSync(`${d}/a.py`, 'x = 1\n');
    const r = await fetch(`${await up(d)}/changes`);
    const e = (await r.json()) as any;
    assert.equal(r.status, 400);
    assert.equal(e.notRepo, true);
    assert.match(e.error, /no history to compare[\s\S]*git clone/);
  } finally {
    delete process.env.CODEMAP_REPO_INFO;
  }
});
