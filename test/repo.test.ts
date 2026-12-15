import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  __test,
  cleanRef,
  cleanSubdir,
  clearRepos,
  fetchRepo,
  listRepos,
  looksLikeLink,
  parseRepoLink,
  removeRepo,
  safeRelPath,
  type RepoSpec,
} from '../src/repo.js';
import { stripControl } from '../src/shared/safe.js';

const ROOT = resolve('test/.tmp-repo');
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
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env: ENV, encoding: 'utf8' }).trim();
const spec = (url: string, extra: Partial<RepoSpec> = {}): RepoSpec => ({
  url,
  display: 'local/test',
  host: 'local',
  name: 'test',
  key: `k${Math.random().toString(16).slice(2, 20).padEnd(19, '0')}`.slice(0, 20),
  ...extra,
});
const opts = (name: string) => ({ allowLocal: true, cacheRoot: join(ROOT, `cache-${name}`), timeoutMs: 60_000 });
/** every file under a folder, with how it is stored (so a symlink or a device would show up) */
const walk = (dir: string, out: { path: string; kind: string }[] = []) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else
      out.push({ path: p, kind: lstatSync(p).isSymbolicLink() ? 'symlink' : lstatSync(p).isFile() ? 'file' : 'other' });
  }
  return out;
};

// ───────────────────────────── which links are accepted ─────────────────────────────

test('only https and ssh links are accepted; everything git could be tricked with is refused before git is ever started', () => {
  const refused = [
    'ext::sh -c "touch /tmp/pwned"',
    'ext::sh -c touch% /tmp/pwned',
    'file:///etc/passwd',
    'file:///home/me/repo',
    'git://github.com/o/r',
    'http://github.com/o/r',
    'ftp://x/y',
    '/etc/passwd',
    '../secrets',
    './repo',
    '-oProxyCommand=touch /tmp/pwned',
    '--upload-pack=touch /tmp/pwned',
    'https://github.com/o/r --upload-pack=x',
    'https://github.com/o/r\nhttps://evil/x',
    'https://github.com/o/r\u001b[31m',
    'https://exa mple.com/o/r',
    'https://github.com/o',
    'https://github.com/../r',
    'https://github.com/o/..',
    'javascript:alert(1)',
    'data:text/plain,hi',
    '',
    '   ',
    'ssh://host/../../etc',
    'git@host:../../etc/passwd',
    'x'.repeat(600),
  ];
  for (const bad of refused) assert.ok('error' in parseRepoLink(bad), `refused: ${JSON.stringify(bad).slice(0, 60)}`);
  for (const ok of [
    'https://github.com/owner/repo',
    'https://github.com/owner/repo.git',
    'git@github.com:owner/repo.git',
    'ssh://git@forge.example.com:2222/team/app',
    'https://codeberg.org/o/r',
    'https://gitlab.com/group/sub/proj',
    'https://forge.example.com/team/app/src/branch/main/svc',
  ])
    assert.ok(!('error' in parseRepoLink(ok)), `accepted: ${ok}`);
  assert.ok(
    !('error' in parseRepoLink('file:///tmp/x.git', { allowLocal: true })),
    'file:// only when the tests ask for it',
  );
  assert.ok('error' in parseRepoLink('ext::sh -c x', { allowLocal: true }), 'and ext:: never');
});

test('a password or token in a link is dropped, never stored or shown; branches, folders and PR links are understood', () => {
  const t = parseRepoLink('https://me:ghp_SECRETTOKEN123@github.com/owner/repo.git') as RepoSpec;
  assert.equal(t.url, 'https://github.com/owner/repo');
  assert.equal(t.display, 'github.com/owner/repo');
  assert.equal(JSON.stringify(t).includes('SECRET'), false);
  const s = parseRepoLink('git@github.com:owner/repo.git') as RepoSpec;
  assert.deepEqual([s.host, s.name, s.display], ['github.com', 'repo', 'github.com/owner/repo']);
  const tree = parseRepoLink('https://github.com/owner/repo/tree/v2.1/services/api') as RepoSpec;
  assert.deepEqual([tree.url, tree.ref, tree.subdir], ['https://github.com/owner/repo', 'v2.1', 'services/api']);
  const gitea = parseRepoLink('https://forge.example.com/team/app/src/branch/main/svc') as RepoSpec;
  assert.deepEqual([gitea.ref, gitea.subdir], ['main', 'svc']);
  const pr = parseRepoLink('https://github.com/owner/repo/pull/123') as RepoSpec;
  assert.deepEqual([pr.url, pr.pr], ['https://github.com/owner/repo', { kind: 'pull', number: 123 }]);
  const mr = parseRepoLink('https://gitlab.com/group/sub/proj/-/merge_requests/7') as RepoSpec;
  assert.deepEqual([mr.url, mr.pr], ['https://gitlab.com/group/sub/proj', { kind: 'merge', number: 7 }]);
  assert.notEqual(
    (parseRepoLink('https://github.com/o/r') as RepoSpec).key,
    (parseRepoLink('https://github.com/o/r/tree/dev') as RepoSpec).key,
    'each branch has its own cache',
  );
  assert.equal(looksLikeLink('https://x/y'), true);
  assert.equal(looksLikeLink('git@h:o/r'), true);
  assert.equal(looksLikeLink('ext::sh'), true);
  assert.equal(looksLikeLink('src'), false);
  assert.equal(looksLikeLink('./a/b'), false);
  assert.equal(cleanRef('main'), 'main');
  assert.ok(
    typeof cleanRef('-x') === 'object' && typeof cleanRef('a..b') === 'object' && typeof cleanRef('a b') === 'object',
  );
  assert.equal(cleanSubdir('/a/b/'), 'a/b');
  assert.ok(typeof cleanSubdir('../x') === 'object');
});

test('paths from a repository are only written when they are plain and inside the folder: no .., no absolute, no .git, no control characters', () => {
  for (const ok of ['a.py', 'src/app/main.go', 'dir/.hidden/x.py', 'a b.py', 'ünï.py'])
    assert.equal(safeRelPath(ok), true, ok);
  for (const bad of [
    '',
    '../x.py',
    'a/../../x.py',
    '/etc/x.py',
    '.git/config',
    'a/.git/hooks/x.py',
    '.GIT/x.py',
    'a/.Git/x',
    'git~1/x.py',
    '.git /x.py',
    '.git./x.py',
    'a\\b.py',
    'a\nb.py',
    'a\u001bb.py',
    'a\u0000b.py',
    'a//b.py',
    './a.py',
    'a/./b.py',
    'x'.repeat(300) + '.py',
  ])
    assert.equal(safeRelPath(bad), false, JSON.stringify(bad));
  const esc = String.fromCharCode(0x1b),
    rtl = String.fromCharCode(0x202e),
    bad = String.fromCharCode(0xfffd);
  assert.equal(
    stripControl(`ok ${esc}[31mred${esc}[0m\ttab\nline${rtl}end`),
    `ok ${bad}[31mred${bad}[0m\ttab\nline${bad}end`,
    'escape codes and direction tricks are replaced; tabs and newlines stay',
  );
});

// ───────────────────────────── a hostile repository ─────────────────────────────

let hostile: string | undefined;
function hostileRepo(): string {
  if (hostile) return hostile;
  const work = join(ROOT, 'work-hostile'),
    bare = join(ROOT, 'hostile.git');
  mkdirSync(work, { recursive: true });
  git(work, 'init', '-q', '-b', 'main');
  writeFileSync(join(work, 'ok.py'), 'def hello():\n    return 1\n');
  mkdirSync(join(work, 'pkg'));
  writeFileSync(join(work, 'pkg', 'util.py'), 'def util():\n    return 2\n');
  writeFileSync(join(work, 'run.sh'), '#!/bin/sh\ntouch /tmp/codemap-pwned\n'); // a script: never run, and not code we read
  writeFileSync(join(work, '.env'), 'SECRET=hunter2\n'); // a secret file: not a code file, never written
  writeFileSync(join(work, 'notes.txt'), 'hello\n');
  writeFileSync(join(work, 'big.py'), 'x = 1\n'.repeat(30_000)); // 180 KB: over the limit set in the test
  if (process.platform !== 'win32') {
    // (Windows cannot hold file names like these, and symlinks need special rights there)
    writeFileSync(join(work, 'evil\u001b[31mname.py'), 'def sneaky():\n    pass\n'); // terminal escape code in the name
    writeFileSync(join(work, 'line\nbreak.py'), 'def sneaky2():\n    pass\n'); // newline in the name
    symlinkSync('/etc/passwd', join(work, 'link.py')); // a symlink at a secret
    symlinkSync('../../../../etc', join(work, 'pkg', 'etc.py'));
  }
  git(work, 'add', '-A');
  git(work, 'update-index', '--add', '--cacheinfo', `160000,${'a'.repeat(40)},submod`); // a submodule entry
  git(work, 'commit', '-q', '-m', 'hostile');
  git(ROOT, 'clone', '-q', '--bare', work, bare);
  return (hostile = bare);
}

test(
  'a hostile repository: only plain code files are written, as plain files, inside our folder; symlinks, submodules, secrets, scripts and odd names are not',
  { skip: process.platform === 'win32' && 'needs symlinks and file names Windows does not allow' },
  async () => {
    const bare = hostileRepo();
    const canary = '/tmp/codemap-pwned';
    rmSync(canary, { force: true });
    const r = await fetchRepo(spec(pathToFileURL(bare).href), { ...opts('hostile'), maxFileKB: 100 });
    const files = walk(join(r.dir))
      .map((f) => ({ rel: f.path.slice(r.dir.length + 1), kind: f.kind }))
      .sort((a, b) => (a.rel < b.rel ? -1 : 1));
    assert.deepEqual(
      files,
      [
        { rel: 'ok.py', kind: 'file' },
        { rel: 'pkg/util.py', kind: 'file' },
      ],
      'two plain code files and nothing else',
    );
    assert.ok(
      files.every((f) => f.kind === 'file'),
      'no symlink or special file was created',
    );
    assert.equal(existsSync(canary), false, 'nothing from the repository was run');
    assert.deepEqual(
      r.meta.skipped,
      { symlinks: 2, submodules: 1, unsafe: 2, notCode: 3, tooBig: 1 },
      'each kind refused is counted: symlinks, submodule, bad names, .env / .sh / .txt, the big file',
    );
    assert.equal(readFileSync(join(r.dir, 'ok.py'), 'utf8'), 'def hello():\n    return 1\n');
    assert.equal(
      JSON.stringify(readdirSync(join(ROOT, 'cache-hostile', readdirSync(join(ROOT, 'cache-hostile'))[0]))),
      JSON.stringify(['git', 'meta.json', 'tree']),
    );
    assert.equal(statSync(join(ROOT, 'cache-hostile')).mode & 0o077, 0, 'the cache folder is private (owner only)');
  },
);

/** A repository whose tree has entries named "..", ".git" and ".GIT" (made with raw objects, since git itself refuses to add them). */
function trickyTreeRepo(): string {
  const bare = join(ROOT, 'tricky.git');
  mkdirSync(bare, { recursive: true });
  git(bare, 'init', '-q', '--bare', '-b', 'main');
  const put = (type: string, body: Buffer) =>
    execFileSync('git', ['hash-object', '-w', '--literally', '-t', type, '--stdin'], {
      cwd: bare,
      env: ENV,
      input: body,
      encoding: 'utf8',
    }).trim();
  const blob = put('blob', Buffer.from('def escaped():\n    return 1\n'));
  const entry = (mode: string, name: string, oid: string) =>
    Buffer.concat([Buffer.from(`${mode} ${name}\0`), Buffer.from(oid, 'hex')]);
  const inner = put('tree', entry('100644', 'escape.py', blob));
  const root = put(
    'tree',
    Buffer.concat(
      [
        entry('100644', 'fine.py', blob),
        entry('40000', '..', inner),
        entry('40000', '.git', inner),
        entry('40000', '.GIT', inner),
      ].sort(),
    ),
  );
  const commit = put(
    'commit',
    Buffer.from(`tree ${root}\nauthor t <t@t> 1 +0000\ncommitter t <t@t> 1 +0000\n\ntricky\n`),
  );
  git(bare, 'update-ref', 'refs/heads/main', commit);
  git(bare, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  return bare;
}

test('a repository with ".." and ".git" entries cannot write outside the folder or into a .git: it is refused, or those entries are skipped', async () => {
  const bare = trickyTreeRepo();
  const o = opts('tricky');
  let result: Awaited<ReturnType<typeof fetchRepo>> | undefined,
    refused = '';
  try {
    result = await fetchRepo(spec(pathToFileURL(bare).href), o);
  } catch (e) {
    refused = (e as Error).message;
  }
  // whichever way it ended (git's own checks may refuse the tree, or we skip the entries), nothing escaped and nothing was written into a ".git"
  const everything = walk(o.cacheRoot).map((f) => f.path);
  assert.equal(
    everything.some(
      (p) => /(^|\/)\.git(\/|$)/i.test(p.slice(o.cacheRoot.length)) && !/\/git\//.test(p.slice(o.cacheRoot.length)),
    ),
    false,
    'no .git folder inside the extracted tree',
  );
  assert.equal(
    existsSync(join(ROOT, 'escape.py')) ||
      existsSync(join(o.cacheRoot, 'escape.py')) ||
      existsSync(join(o.cacheRoot, '..', 'escape.py')),
    false,
    'no file landed outside the tree',
  );
  if (result) {
    const rels = walk(result.dir).map((f) => f.path.slice(result!.dir.length + 1));
    assert.deepEqual(rels, ['fine.py'], 'only the plain file was written');
  } else assert.ok(refused.length > 5, 'and the refusal says why');
});

test('the download is stopped and removed when the repository is bigger than the limit; a limit on file count is respected', async () => {
  const bare = hostileRepo();
  await assert.rejects(
    fetchRepo(spec(pathToFileURL(bare).href), { ...opts('size'), maxBytes: 20_000 }),
    /bigger than the limit/,
  );
  assert.deepEqual(readdirSync(join(ROOT, 'cache-size')), [], 'nothing is left behind');
  const few = await fetchRepo(spec(pathToFileURL(bare).href), { ...opts('few'), maxFiles: 1 });
  assert.equal(few.meta.files, 1);
});

test("links git must never follow are refused even if a caller got past the check: ext:: cannot run a command, file:// needs the tests' switch", async () => {
  const canary = join(ROOT, 'canary-ext');
  rmSync(canary, { force: true });
  await assert.rejects(fetchRepo(spec(`ext::sh -c "touch ${canary}"`), opts('ext')), /Only https and ssh/);
  await assert.rejects(
    fetchRepo(spec('file:///etc'), { cacheRoot: join(ROOT, 'cache-file'), timeoutMs: 20_000 }),
    /Only https and ssh/,
  );
  // and git itself, with the flags we give it, refuses ext:: and file:// outright
  const ext = await __test.runGit(['ls-remote', '--', `ext::sh -c "touch ${canary}"`], {
    allowLocal: false,
    timeoutMs: 20_000,
  });
  assert.notEqual(ext.code, 0);
  assert.match(ext.err, /not allowed|protocol/i);
  assert.equal(existsSync(canary), false, 'the command in the link was not run');
  const bare = hostileRepo();
  const file = await __test.runGit(['ls-remote', '--', pathToFileURL(bare).href], {
    allowLocal: false,
    timeoutMs: 20_000,
  });
  assert.notEqual(file.code, 0);
  assert.match(file.err, /not allowed|protocol/i);
});

test('git is told never to prompt, run hooks, follow submodules or foreign redirects, and to verify what it receives', () => {
  const flags = __test.gitFlags(false).join(' '),
    env = __test.gitEnv(false);
  for (const f of [
    'protocol.allow=never',
    'protocol.https.allow=always',
    'protocol.ssh.allow=always',
    'core.hooksPath=/dev/null',
    'submodule.recurse=false',
    'transfer.fsckObjects=true',
    'http.followRedirects=initial',
    'core.symlinks=false',
  ])
    assert.ok(flags.includes(f), f);
  assert.equal(flags.includes('protocol.file.allow'), false, 'no local files unless a test asks');
  assert.equal(env.GIT_TERMINAL_PROMPT, '0');
  assert.match(String(env.GIT_SSH_COMMAND), /BatchMode=yes/);
  assert.equal(env.GIT_ALLOW_PROTOCOL, 'https:ssh');
});

// ───────────────────────────── the cache and its management ─────────────────────────────

test('a repository is cached (a second fetch of the same commit is quick and reused), a folder of it can be opened, and the cache can be listed, removed and cleared', async () => {
  const bare = hostileRepo();
  const o = opts('cache'),
    s = spec(pathToFileURL(bare).href, { key: 'a'.repeat(20) });
  const first = await fetchRepo(s, o);
  assert.equal(first.reused, false);
  const second = await fetchRepo(s, o);
  assert.equal(second.reused, true, 'same commit: nothing is written again');
  assert.equal(JSON.stringify(readFileSync(join(o.cacheRoot, s.key, 'meta.json'), 'utf8')).includes('SECRET'), false);
  const sub = await fetchRepo(spec(pathToFileURL(bare).href, { key: 'b'.repeat(20), subdir: 'pkg' }), o);
  assert.deepEqual(
    walk(sub.dir).map((f) => f.path.slice(sub.dir.length + 1)),
    ['util.py'],
    'a folder of the repository: only its files',
  );
  const list = listRepos(o.cacheRoot);
  assert.deepEqual(list.map((x) => x.key).sort(), ['a'.repeat(20), 'b'.repeat(20)]);
  assert.ok(list.every((x) => x.sizeBytes > 0 && x.commit.length >= 40));
  assert.equal(removeRepo('../../etc', o.cacheRoot), false, 'a key that is not ours is refused');
  assert.equal(removeRepo('a'.repeat(20), o.cacheRoot), true);
  assert.equal(listRepos(o.cacheRoot).length, 1);
  assert.equal(clearRepos(o.cacheRoot), 1);
  assert.equal(listRepos(o.cacheRoot).length, 0);
});

test('git saying "no" is turned into something a person can act on (no sign-in, not found, unknown host, bad branch)', async () => {
  const { explainGitFailure } = await import('../src/repo.js');
  assert.match(
    explainGitFailure(
      "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
      'github.com/o/r',
    ),
    /could not sign in[\s\S]*never asks for passwords/,
  );
  assert.match(
    explainGitFailure('git@github.com: Permission denied (publickey).', 'github.com/o/r'),
    /could not sign in/,
  );
  assert.match(explainGitFailure('Host key verification failed.', 'forge.example.com/t/a'), /connect to it once/i);
  assert.match(explainGitFailure("fatal: repository 'https://x/o/r/' not found", 'x/o/r'), /could not find x\/o\/r/);
  assert.match(
    explainGitFailure("fatal: couldn't find remote ref nope", 'x/o/r'),
    /branch, tag or commit was not found/,
  );
  assert.match(explainGitFailure('Could not resolve host: x', 'x/o/r'), /Could not reach the server/);
});
