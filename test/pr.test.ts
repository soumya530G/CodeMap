import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fetchRepo, parseRepoLink, repoKey, type RepoSpec } from '../src/repo.js';
import { compareCommits } from '../src/changes.js';

const ROOT = resolve('test/.tmp-pr');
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
const opts = (n: string) => ({ allowLocal: true, cacheRoot: join(ROOT, `cache-${n}`), timeoutMs: 60_000 });
const put = (dir: string, f: string, text: string) => {
  mkdirSync(join(dir, f, '..'), { recursive: true });
  writeFileSync(join(dir, f), text);
};

/**
 * main:  c1 -- c2 (main moved on: extra.py)
 *          \
 * feat:     p1 (edits a.py, adds b.py)       published as refs/pull/5/head and refs/merge-requests/3/head
 * old:   a commit that main already contains, published as refs/pull/7/head (a merged request)
 */
function makeHost(name: string) {
  const work = join(ROOT, `w-${name}`),
    bare = join(ROOT, `${name}.git`);
  mkdirSync(work, { recursive: true });
  git(work, 'init', '-q', '-b', 'main');
  put(work, 'a.py', 'def keep():\n    return 1\n\ndef old_name():\n    return 2\n');
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'c1');
  const c1 = git(work, 'rev-parse', 'HEAD');
  git(work, 'checkout', '-q', '-b', 'feat');
  put(
    work,
    'a.py',
    'import os\n\ndef keep():\n    return os.system("ls")\n\ndef old_name():\n    return 2\n\ndef added_fn():\n    return 3\n',
  );
  put(work, 'b.py', 'from a import keep\n\ndef new_file_fn():\n    return keep()\n');
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'p1');
  const p1 = git(work, 'rev-parse', 'HEAD');
  git(work, 'checkout', '-q', 'main');
  put(work, 'extra.py', 'def main_only():\n    return 9\n');
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'c2');
  git(ROOT, 'clone', '-q', '--bare', work, bare);
  git(bare, 'update-ref', 'refs/pull/5/head', p1);
  git(bare, 'update-ref', 'refs/merge-requests/3/head', p1);
  git(bare, 'update-ref', 'refs/pull/7/head', c1);
  return { url: `file://${bare}`, c1, p1 };
}
const spec = (link: string): RepoSpec => {
  const s = parseRepoLink(link, { allowLocal: true });
  assert.ok(!('error' in s), JSON.stringify(s));
  return s as RepoSpec;
};

// ───────────────────────────── the links ─────────────────────────────

test('pull and merge request links are recognised (GitHub, Gitea / Forgejo, GitLab) and each request has its own cache key', () => {
  const gh = spec('https://github.com/o/r/pull/12'),
    fg = spec('https://codeberg.org/o/r/pulls/3'),
    gl = spec('https://gitlab.com/g/s/p/-/merge_requests/7');
  assert.deepEqual([gh.url, gh.pr], ['https://github.com/o/r', { kind: 'pull', number: 12 }]);
  assert.deepEqual([fg.url, fg.pr], ['https://codeberg.org/o/r', { kind: 'pull', number: 3 }]);
  assert.deepEqual([gl.url, gl.pr], ['https://gitlab.com/g/s/p', { kind: 'merge', number: 7 }]);
  const repo = spec('https://github.com/o/r');
  assert.equal(
    new Set([
      repo.key,
      gh.key,
      spec('https://github.com/o/r/pull/13').key,
      spec('https://github.com/o/r/pull/12/files').key.length ? gh.key : '',
    ]).size,
    3,
    'the repository and each request are kept apart; the same request has one key',
  );
  assert.equal(
    spec('https://github.com/o/r/pull/12/files').key,
    gh.key,
    "a link into the request's tabs is the same request",
  );
  assert.equal(repoKey(gh.url, undefined, undefined, gh.pr), gh.key);
});

test('pull request numbers are plain numbers only: nothing else can reach a git refspec', () => {
  for (const bad of [
    'https://github.com/o/r/pull/0',
    'https://github.com/o/r/pull/05',
    'https://github.com/o/r/pull/5x',
    'https://github.com/o/r/pull/-1',
    'https://github.com/o/r/pull/5:refs/heads/x',
    'https://github.com/o/r/pull/5%3Arefs',
    'https://github.com/o/r/pull/99999999999',
    'https://github.com/o/r/pull/%20',
    'https://gitlab.com/g/p/-/merge_requests/1e3',
    'https://github.com/o/r/pull/5/../../x',
  ]) {
    const r = parseRepoLink(bad);
    assert.ok('error' in r || !r.pr || /^[1-9]\d{0,8}$/.test(String(r.pr.number)), `refused or plain: ${bad}`);
    if (!('error' in r)) assert.ok(!r.pr || (r.pr.number >= 1 && r.pr.number < 1e9));
  }
  assert.ok('error' in parseRepoLink('https://github.com/o/r/pull/5:refs/heads/x'));
  assert.ok('error' in parseRepoLink('https://github.com/o/r/pull/0'));
  assert.match((parseRepoLink('https://bitbucket.org/o/r/pull-requests/4') as { error: string }).error, /Bitbucket/);
});

// ───────────────────────────── fetching and comparing ─────────────────────────────

test("a pull request is fetched with its head and where it branched off the default branch: the code is the request's, main's own later commits are not credited to it", async () => {
  const h = makeHost('one');
  const r = await fetchRepo(spec(`${h.url}#pull/5`), opts('one'));
  assert.equal(r.meta.pr?.headCommit, h.p1);
  assert.equal(r.meta.pr?.baseCommit, h.c1, 'the merge-base, not the tip of main');
  assert.equal(r.meta.pr?.baseBranch, 'main');
  assert.equal(r.meta.commit, h.p1);
  assert.ok(
    existsSync(join(r.dir, 'b.py')) && !existsSync(join(r.dir, 'extra.py')),
    "the folder holds the request's code (b.py is new, extra.py only exists on main)",
  );
  const { result, meta } = await compareCommits({
    gitDir: join(opts('one').cacheRoot, r.meta.pr ? spec(`${h.url}#pull/5`).key : '', 'git'),
    baseCommit: r.meta.pr!.baseCommit,
    headCommit: r.meta.pr!.headCommit,
    project: r.dir,
    baseLabel: 'main (where PR #5 started)',
    headLabel: 'PR #5',
    cacheRoot: join(ROOT, 'diff-one'),
  });
  assert.deepEqual(result.files.added, ['b.py']);
  assert.equal(JSON.stringify(result.files).includes('extra.py'), false, "main's commit c2 is not part of the request");
  assert.ok(
    result.symbols.added.some((s) => /added_fn/.test(JSON.stringify(s))) &&
      result.symbols.added.some((s) => /new_file_fn/.test(JSON.stringify(s))),
  );
  assert.ok(result.symbols.changed.some((s) => /keep/.test(JSON.stringify(s))));
  assert.ok(
    result.surprises.some((s) => s.kind === 'shell'),
    'the new os.system call is flagged',
  );
  assert.equal(meta.baseRef, 'main (where PR #5 started)');
});

test('a GitLab merge request (refs/merge-requests/N/head) works the same way', async () => {
  const h = makeHost('two');
  const r = await fetchRepo(spec(`${h.url}#merge/3`), opts('two'));
  assert.equal(r.meta.pr?.kind, 'merge');
  assert.equal(r.meta.pr?.headCommit, h.p1);
  assert.equal(r.meta.pr?.baseCommit, h.c1);
});

test('plain refusals: a request the host does not publish, a request already merged, and a repository that is not there', async () => {
  const h = makeHost('three');
  await assert.rejects(
    fetchRepo(spec(`${h.url}#pull/99`), opts('three')),
    /has no pull request #99 \(git found the repository but not that request\)/,
  );
  await assert.rejects(fetchRepo(spec(`${h.url}#pull/7`), opts('three2')), /already part of the default branch/);
  await assert.rejects(fetchRepo(spec(`file://${ROOT}/nope.git#pull/5`), opts('three3')), /./);
  assert.equal(
    existsSync(join(opts('three').cacheRoot, spec(`${h.url}#pull/99`).key)),
    false,
    'a failed first fetch leaves nothing behind',
  );
});

test("a request whose history never meets the default branch is refused plainly (no guessing with main's tip)", async () => {
  const work = join(ROOT, 'w-orphan'),
    bare = join(ROOT, 'orphan.git');
  mkdirSync(work, { recursive: true });
  git(work, 'init', '-q', '-b', 'main');
  put(work, 'a.py', 'x = 1\n');
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'm');
  git(work, 'checkout', '-q', '--orphan', 'other');
  put(work, 'z.py', 'y = 2\n');
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'o');
  const o = git(work, 'rev-parse', 'HEAD');
  git(work, 'checkout', '-q', 'main');
  git(ROOT, 'clone', '-q', '--bare', work, bare);
  git(bare, 'update-ref', 'refs/pull/1/head', o);
  await assert.rejects(
    fetchRepo(spec(`file://${bare}#pull/1`), opts('orphan')),
    /Could not find where pull request #1 started/,
  );
});

test('a request is fetched again when asked: new commits on the request are picked up', async () => {
  const h = makeHost('four');
  const first = await fetchRepo(spec(`${h.url}#pull/5`), opts('four'));
  const work = join(ROOT, 'w-four');
  git(work, 'checkout', '-q', 'feat');
  put(work, 'c.py', 'def third():\n    return 3\n');
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'p2');
  const p2 = git(work, 'rev-parse', 'HEAD');
  git(work, 'push', '-q', join(ROOT, 'four.git'), 'feat');
  git(join(ROOT, 'four.git'), 'update-ref', 'refs/pull/5/head', p2);
  const again = await fetchRepo(spec(`${h.url}#pull/5`), opts('four'));
  assert.notEqual(again.meta.commit, first.meta.commit);
  assert.equal(again.meta.commit, p2);
  assert.ok(existsSync(join(again.dir, 'c.py')));
  assert.equal(
    JSON.parse(readFileSync(join(opts('four').cacheRoot, spec(`${h.url}#pull/5`).key, 'meta.json'), 'utf8')).pr
      .headCommit,
    p2,
  );
});

test('`codemap diff --dir <pull request link>` prints what the request changes (text, --markdown, --json) from a safe download', async () => {
  const { spawn } = await import('node:child_process');
  const h = makeHost('cli');
  const run = (args: string[]) =>
    new Promise<{ code: number | null; out: string; err: string }>((ok) => {
      const p = spawn(process.execPath, [resolve('dist/cli.js'), ...args], {
        env: { ...process.env, CODEMAP_HOME: join(ROOT, 'home'), CODEMAP_ALLOW_LOCAL_REPOS: '1', CODEMAP_NO_OPEN: '1' },
      });
      let out = '',
        err = '';
      p.stdout.on('data', (d) => (out += d));
      p.stderr.on('data', (d) => (err += d));
      p.on('close', (code) => ok({ code, out, err }));
    });
  const text = await run(['diff', '--dir', `${h.url}#pull/5`]);
  assert.equal(text.code, 0, text.err);
  assert.match(text.err, /downloading with git \(nothing from it is run\)/);
  assert.match(text.out, /b\.py/);
  assert.equal(text.out.includes('extra.py'), false);
  assert.match(text.out, /PR #5/);
  const json = JSON.parse((await run(['diff', '--json', '--dir', `${h.url}#pull/5`])).out);
  assert.equal(json.head, 'PR #5');
  assert.deepEqual(
    json.files.added.map((f: any) => f.path ?? f),
    ['b.py'],
  );
  assert.match((await run(['diff', '--markdown', '--dir', `${h.url}#pull/5`])).out, /CodeMap: what this change did/);
  const repoOnly = await run(['diff', '--dir', h.url]);
  assert.equal(repoOnly.code, 1);
  assert.match(repoOnly.err, /pull \/ merge request/);
});
