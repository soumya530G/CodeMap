import { test as nodeTest, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, execSync } from 'node:child_process';
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { join, resolve } from 'node:path';
import { serve } from '../src/serve.js';

const ROOT = resolve('test/.tmp-repos-api'),
  HOME = join(ROOT, 'home');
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
// these tests build local file:// repositories with symlinks, which is Linux-shaped; real links (https, ssh) work the same everywhere
const skip = process.platform === 'win32' && 'uses file:// repositories and symlinks';
const test = (name: string, fn: () => Promise<void> | void) => nodeTest(name, { skip }, fn);
let server: Server,
  base = '';
before(async () => {
  rmSync(ROOT, { recursive: true, force: true });
  mkdirSync(HOME, { recursive: true });
  process.env.CODEMAP_HOME = HOME;
  process.env.CODEMAP_ALLOW_LOCAL_REPOS = '1';
  execSync('npm run build:cli', { stdio: 'ignore' });
  const s = await serve('test/fixtures/calls', 0, {}, true);
  server = s.server;
  base = `http://127.0.0.1:${s.port}`;
});
after(() => {
  server?.close();
  delete process.env.CODEMAP_HOME;
  delete process.env.CODEMAP_ALLOW_LOCAL_REPOS;
  rmSync(ROOT, { recursive: true, force: true });
});

/** A small repository with a symlink and a secret in it, as a bare repo you can fetch over file://. */
function makeRepo(name: string, file: string): string {
  const work = join(ROOT, `w-${name}`),
    bare = join(ROOT, `${name}.git`);
  mkdirSync(work, { recursive: true });
  git(work, 'init', '-q', '-b', 'main');
  writeFileSync(join(work, file), `def ${name}_fn():\n    return 1\n`);
  writeFileSync(join(work, '.env'), 'SECRET=1\n');
  symlinkSync('/etc/passwd', join(work, 'leak.py'));
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'x');
  git(ROOT, 'clone', '-q', '--bare', work, bare);
  return `file://${bare}`;
}
const info = async () =>
  (await (await fetch(`${base}/repo`)).json()) as { repo: unknown; token: string; canOpen: boolean };
const post = (path: string, body: unknown, token: string | undefined, headers: Record<string, string> = {}) =>
  fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { 'x-codemap-token': token } : {}), ...headers },
    body: JSON.stringify(body),
  });
const waitJob = async (id: string) => {
  for (let i = 0; i < 200; i++) {
    const j = (await (await fetch(`${base}/repos/job/${id}`)).json()) as any;
    if (j.status !== 'running') return j;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('job did not finish');
};

test('changing things needs our own page: the session token, same origin, JSON; and bad links are refused with a reason', async () => {
  const { token, repo } = await info();
  assert.equal(repo, null, 'a plain project is not a downloaded repository');
  assert.match(token, /^[0-9a-f]{32}$/);
  const url = 'https://github.com/owner/repo';
  assert.equal((await post('/repos/open', { url }, undefined)).status, 403, 'no token');
  assert.equal((await post('/repos/open', { url }, 'wrong')).status, 403, 'wrong token');
  assert.equal(
    (await post('/repos/open', { url }, token, { origin: 'https://evil.example.com' })).status,
    403,
    'another website',
  );
  assert.equal(
    (await post('/repos/open', { url }, token, { 'sec-fetch-site': 'cross-site' })).status,
    403,
    'a cross-site browser request',
  );
  assert.equal(
    (
      await fetch(`${base}/repos/open`, {
        method: 'POST',
        headers: { 'content-type': 'text/plain', 'x-codemap-token': token },
        body: url,
      })
    ).status,
    415,
  );
  for (const bad of [
    'ext::sh -c "touch /tmp/x"',
    'http://github.com/o/r',
    '/etc/passwd',
    'git://github.com/o/r',
    '-oProxyCommand=x',
    '',
  ]) {
    const r = await post('/repos/open', { url: bad }, token);
    assert.equal(r.status, 400, bad);
    assert.ok(((await r.json()) as any).error.length > 10);
  }
  const pr = await post('/repos/open', { url: 'https://github.com/o/r/pull/5', ref: 'main' }, token);
  assert.equal(pr.status, 400);
  assert.match(((await pr.json()) as any).error, /already says which version/);
  const badPr = await post('/repos/open', { url: 'https://github.com/o/r/pull/5:refs/heads/x' }, token);
  assert.equal(badPr.status, 400);
  assert.equal((await post('/repos/open', { url, ref: '-x' }, token)).status, 400);
  assert.equal((await post('/repos/open', { url, subdir: '../x' }, token)).status, 400);
  assert.equal((await fetch(`${base}/repos/job/nope`)).status, 404);
  assert.equal(
    (await fetch(`${base}/repos/aaaaaaaaaaaaaaaaaaaa`, { method: 'DELETE' })).status,
    403,
    'delete needs the token too',
  );
});

test('opening a repository: it is downloaded safely, served by its own codemap process (at most two), reused when asked again, listed, removed, and stopped with the server', async () => {
  const { token } = await info();
  const one = makeRepo('alpha', 'alpha.py'),
    two = makeRepo('beta', 'beta.py'),
    three = makeRepo('gamma', 'gamma.py');
  const a = await waitJob(((await (await post('/repos/open', { url: one }, token)).json()) as any).id);
  assert.equal(a.status, 'ready', a.message);
  assert.match(a.url, /^http:\/\/localhost:\d+\/$/);
  // the child is a normal CodeMap for the downloaded copy: only the plain code file, no symlink target, no secret
  const g = (await (await fetch(`${a.url}graph.json`)).json()) as any;
  assert.deepEqual(
    g.nodes.filter((n: any) => n.kind === 'file').map((n: any) => n.path),
    ['alpha.py'],
  );
  assert.equal((await fetch(`${a.url}source?path=.env`)).status, 404);
  assert.equal((await fetch(`${a.url}source?path=leak.py`)).status, 404);
  const badge = (await (await fetch(`${a.url}repo`)).json()) as any;
  assert.deepEqual([badge.repo.name, badge.repo.display], ['alpha', 'alpha']);
  assert.match(badge.repo.commit, /^[0-9a-f]{40}$/);
  // asking for the same repository again reuses the process (same port)
  const again = await waitJob(((await (await post('/repos/open', { url: one }, token)).json()) as any).id);
  assert.equal(again.url, a.url, 'the same repository is the same viewer');
  const b = await waitJob(((await (await post('/repos/open', { url: two }, token)).json()) as any).id);
  assert.equal(b.status, 'ready', b.message);
  assert.notEqual(b.url, a.url);
  const c = await waitJob(((await (await post('/repos/open', { url: three }, token)).json()) as any).id);
  assert.equal(c.status, 'error');
  assert.match(c.message, /Two repositories are already open/);
  // the list, and removal (needs the token)
  const list = (await (await fetch(`${base}/repos`)).json()) as any;
  assert.equal(list.repos.length, 3, 'all three were downloaded; two are being viewed');
  assert.ok(list.totalBytes > 0);
  const key = list.repos.find((r: any) => r.name === 'gamma').key;
  assert.equal(
    (await fetch(`${base}/repos/${key}`, { method: 'DELETE', headers: { 'x-codemap-token': token } })).status,
    200,
  );
  assert.equal(((await (await fetch(`${base}/repos`)).json()) as any).repos.length, 2);
  assert.equal(((await (await post('/repos/clear', {}, token)).json()) as any).removed, 2);
  // stopping the server stops the viewers it started
  server.close();
  await new Promise((r) => setTimeout(r, 1500));
  await assert.rejects(fetch(`${a.url}graph.json`), 'the repository viewer stopped with the server');
  await assert.rejects(fetch(`${b.url}graph.json`));
});

test("opening a pull request: its own viewer holds the request's code, is named after it, and /changes compares it with where it branched off; asking again reuses the viewer", async () => {
  const s2 = await serve('test/fixtures/calls', 0, {}, true);
  const base2 = `http://127.0.0.1:${s2.port}`; // (the earlier test stopped the first server)
  const { token } = (await (await fetch(`${base2}/repo`)).json()) as any;
  const post2 = (path: string, body: unknown) =>
    fetch(`${base2}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-codemap-token': token },
      body: JSON.stringify(body),
    });
  const wait2 = async (id: string) => {
    for (let i = 0; i < 200; i++) {
      const j = (await (await fetch(`${base2}/repos/job/${id}`)).json()) as any;
      if (j.status !== 'running') return j;
      await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error('job did not finish');
  };
  const work = join(ROOT, 'w-prx'),
    bare = join(ROOT, 'prx.git');
  mkdirSync(work, { recursive: true });
  git(work, 'init', '-q', '-b', 'main');
  writeFileSync(join(work, 'a.py'), 'def keep():\n    return 1\n');
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'c1');
  git(work, 'checkout', '-q', '-b', 'feat');
  writeFileSync(join(work, 'b.py'), 'from a import keep\n\ndef brand_new():\n    return keep()\n');
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'p1');
  const p1 = git(work, 'rev-parse', 'HEAD');
  git(work, 'checkout', '-q', 'main');
  writeFileSync(join(work, 'later.py'), 'z = 1\n');
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'c2');
  git(ROOT, 'clone', '-q', '--bare', work, bare);
  git(bare, 'update-ref', 'refs/pull/5/head', p1);
  const j = await wait2(((await (await post2('/repos/open', { url: `file://${bare}#pull/5` })).json()) as any).id);
  assert.equal(j.status, 'ready', j.message);
  const g = (await (await fetch(`${j.url}graph.json`)).json()) as any;
  assert.equal(g.root, 'prx PR #5', 'named after the request, not the cache folder');
  assert.deepEqual(
    g.nodes
      .filter((n: any) => n.kind === 'file')
      .map((n: any) => n.path)
      .sort(),
    ['a.py', 'b.py'],
  );
  const repo = ((await (await fetch(`${j.url}repo`)).json()) as any).repo;
  assert.equal(repo.pr.number, 5);
  assert.equal(repo.display, 'prx · PR #5');
  const ch = (await (await fetch(`${j.url}changes`)).json()) as any;
  assert.match(ch.meta.baseRef, /^main \(where PR #5 started\)$/);
  assert.equal(ch.meta.head, 'PR #5');
  assert.deepEqual(
    ch.result.files.added.map((f: any) => f.path ?? f),
    ['b.py'],
  );
  assert.equal(JSON.stringify(ch.result).includes('later.py'), false, "main's later commit is not part of the request");
  const again = await wait2(((await (await post2('/repos/open', { url: `file://${bare}#pull/5` })).json()) as any).id);
  assert.equal(again.url, j.url, 'the same request reuses its viewer');
  s2.server.close();
  await new Promise((r) => setTimeout(r, 1200));
});
