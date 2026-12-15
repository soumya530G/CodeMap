import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, execSync, spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:net';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { lastPort, openBrowser, openCommand, rememberPort, runningServer, serveWithFallback } from '../src/launch.js';

const CLI = join(process.cwd(), 'dist/cli.js');
const running: ChildProcess[] = [];
before(() => {
  execSync('npm run build:cli', { stdio: 'ignore' });
});
after(() => {
  running.forEach((p) => p.kill());
  rmSync('test/.tmp-cli', { recursive: true, force: true });
});

/** Run the built CLI; resolves with its output and exit code once it exits. */
const homes: string[] = [];
const freshHome = () => {
  const h = mkdtempSync(join(tmpdir(), 'codemap-home-'));
  homes.push(h);
  return h;
}; // each run gets its own config folder, so runs never see each other's servers
after(() => homes.forEach((h) => rmSync(h, { recursive: true, force: true })));
const run = (args: string[], cwd = process.cwd(), home = freshHome()) =>
  new Promise<{ code: number | null; out: string; err: string }>((ok) => {
    const p = spawn(process.execPath, [CLI, ...args], {
      cwd,
      env: { ...process.env, CODEMAP_HOME: home, CODEMAP_NO_OPEN: '1' },
    });
    let out = '',
      err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('close', (code) => ok({ code, out, err }));
  });
/** Start the server through the CLI and wait for its URL. */
const start = (args: string[], cwd = process.cwd(), home = freshHome()) =>
  new Promise<{ url: string; out: () => string }>((ok, fail) => {
    const p = spawn(process.execPath, [CLI, ...args], {
      cwd,
      env: { ...process.env, CODEMAP_HOME: home, CODEMAP_NO_OPEN: '1' },
    });
    running.push(p);
    let out = '';
    p.stdout.on('data', (d) => {
      out += d;
      const m = /http:\/\/localhost:(\d+)/.exec(out);
      if (m) ok({ url: m[0], out: () => out });
    });
    p.stderr.on('data', (d) => (out += d));
    p.on('close', (code) => fail(new Error(`exited ${code}: ${out}`)));
  });
const rootOf = async (url: string) => ((await (await fetch(`${url}/graph.json`)).json()) as { root: string }).root;
const occupy = (port = 0) =>
  new Promise<{ srv: Server; port: number }>((ok) => {
    const srv = createServer();
    srv.listen(port, '127.0.0.1', () => ok({ srv, port: (srv.address() as { port: number }).port }));
  });

test('`codemap` with no folder reads the current directory', async () => {
  const { url, out } = await start(['--no-open', '-p', '0'], 'test/fixtures/api');
  assert.equal(await rootOf(url), 'api');
  assert.match(out(), /Press Ctrl\+C to stop/);
  assert.match(out(), /reading .*test[\\/]fixtures[\\/]api/);
});

test('`codemap <dir>` and `codemap serve <dir>` both work, from any current directory', async () => {
  assert.equal(await rootOf((await start(['test/fixtures/overview', '--no-open', '-p', '0'])).url), 'overview');
  assert.equal(await rootOf((await start(['serve', 'test/fixtures/many', '--no-open', '-p', '0'])).url), 'many');
});

test('bad input gives a clear message and a non-zero exit', async () => {
  const dir = await run(['/definitely/not/here', '--no-open', '-p', '0']);
  assert.equal(dir.code, 1);
  assert.match(dir.err, /not a directory/);
  const port = await run(['-p', 'abc', '--no-open']);
  assert.equal(port.code, 1);
  assert.match(port.err, /not a valid port/);
  const missing = await run(['-p']);
  assert.equal(missing.code, 1);
  assert.match(missing.err, /needs a value/);
});

test('--help prints the usage and exits 0', async () => {
  const r = await run(['--help']);
  assert.equal(r.code, 0);
  assert.match(r.out, /codemap \[OPTIONS\] \[DIR\]/);
  assert.match(r.out, /--no-open/);
  assert.doesNotMatch(r.out, /\x1b\[/, 'plain text when not on a terminal');
});

test('--version (and -v) print the installed version from package.json, and exit without starting a server', async () => {
  const want = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')).version;
  for (const flag of ['--version', '-v']) {
    const r = await run([flag]);
    assert.equal(r.code, 0);
    assert.equal(r.out.trim(), want);
    assert.doesNotMatch(r.out, /localhost/, 'it must not start serving');
  }
  assert.match((await run(['--help'])).out, /--version/);
});

test('`codemap analyze` writes the graph file', async () => {
  const r = await run(['analyze', 'test/fixtures/api', '-o', 'test/.tmp-cli/graph.json']);
  assert.equal(r.code, 0);
  assert.ok(existsSync('test/.tmp-cli/graph.json'));
  assert.ok(JSON.parse(readFileSync('test/.tmp-cli/graph.json', 'utf8')).nodes.length > 10);
});

test('the default port moves on to the next free one; an explicit busy port is an error', async () => {
  const { srv, port } = await occupy();
  try {
    const s = await serveWithFallback('test/fixtures/api', port, {}, true);
    try {
      assert.ok(s.port > port && s.port < port + 20, `got ${s.port}`);
    } finally {
      s.server.close();
    }
    await assert.rejects(serveWithFallback('test/fixtures/api', port, {}, true, 1), /no free port/);
    const r = await run(['test/fixtures/api', '-p', String(port), '--no-open']); // explicit: no wandering off to another port
    assert.equal(r.code, 1);
    assert.match(r.err, /already in use/);
  } finally {
    srv.close();
  }
});

test('opening the browser: the right command per OS, and it never throws', () => {
  assert.deepEqual(openCommand('darwin', 'http://localhost:1'), { cmd: 'open', args: ['http://localhost:1'] });
  assert.deepEqual(openCommand('linux', 'http://localhost:1'), { cmd: 'xdg-open', args: ['http://localhost:1'] });
  assert.equal(openCommand('win32', 'http://localhost:1').cmd, 'cmd');
  const calls: string[] = [];
  const fake = ((cmd: string) => {
    calls.push(cmd);
    return { on() {}, unref() {} };
  }) as unknown as typeof spawn;
  openBrowser('http://localhost:1', 'linux', fake, {}); // (an empty environment: your own $BROWSER must not change this test)
  assert.deepEqual(calls, ['xdg-open']);
  const boom = (() => {
    throw new Error('no opener');
  }) as unknown as typeof spawn;
  assert.doesNotThrow(() => openBrowser('http://localhost:1', 'linux', boom, {}));
});

test('$BROWSER is respected: its command, %s for the link (else last), quotes, the first of a list, and a fallback if it will not start', () => {
  const u = 'http://localhost:1';
  assert.deepEqual(openCommand('linux', u, { BROWSER: 'firefox' }), { cmd: 'firefox', args: [u] });
  assert.deepEqual(openCommand('linux', u, { BROWSER: 'firefox --new-window' }), {
    cmd: 'firefox',
    args: ['--new-window', u],
  });
  assert.deepEqual(openCommand('linux', u, { BROWSER: 'chromium --app=%s --incognito' }), {
    cmd: 'chromium',
    args: [`--app=${u}`, '--incognito'],
  });
  assert.deepEqual(openCommand('linux', u, { BROWSER: '"/opt/my browser/run" --x' }), {
    cmd: '/opt/my browser/run',
    args: ['--x', u],
  });
  assert.deepEqual(
    openCommand('linux', u, { BROWSER: 'w3m:firefox' }),
    { cmd: 'w3m', args: [u] },
    'the first of the list',
  );
  assert.deepEqual(openCommand('win32', u, { BROWSER: 'C:\\x\\b.exe;other' }).cmd, 'C:\\x\\b.exe');
  assert.deepEqual(openCommand('linux', u, { BROWSER: '   ' }), { cmd: 'xdg-open', args: [u] }, 'blank means not set');
  // the link is a separate argument, never run through a shell
  assert.deepEqual(openCommand('linux', 'http://x/?a=1;touch /tmp/p', { BROWSER: 'firefox' }).args, [
    'http://x/?a=1;touch /tmp/p',
  ]);
  // a $BROWSER that cannot be started falls back to the default opener
  const started: string[] = [];
  const fake = ((cmd: string) => {
    started.push(cmd);
    return {
      on(ev: string, fn: () => void) {
        if (ev === 'error' && cmd === 'nope-browser') fn();
      },
      unref() {},
    };
  }) as unknown as typeof spawn;
  openBrowser(u, 'linux', fake, { BROWSER: 'nope-browser' });
  assert.deepEqual(started, ['nope-browser', 'xdg-open']);
});

// ───────────────────────── questions from the command line ─────────────────────────
const ask = (args: string[]) => run([...args, '--dir', 'test/fixtures/calls']);

test('`codemap blast` lists what depends on a function, by distance, with endpoints and the files that call them', async () => {
  const r = await ask(['blast', 'leaf']);
  assert.equal(r.code, 0);
  assert.match(r.out, /If you change leaf \(function, c\.py:1\)/);
  assert.match(r.out, /directly \(2\):[\s\S]*mid[\s\S]*K\.run/);
  assert.match(r.out, /2 steps away \(1\):\s+top .* via mid/);
  assert.match(r.out, /endpoints affected: GET \/go/);
  assert.match(r.out, /files that call them: client\.js/);
});

test('`codemap who-uses` and `path`, in words', async () => {
  const w = await ask(['who-uses', 'leaf']);
  assert.match(w.out, /used in 2 places/);
  assert.match(w.out, /K\.run\s+c\.py:7/);
  const p = await ask(['path', 'top', 'leaf']);
  assert.match(p.out, /reaches leaf .* in 2 steps/);
  assert.match(p.out, /top uses mid\s+at a\.py:5/);
  const none = await ask(['path', 'leaf', 'top']);
  assert.equal(none.code, 0);
  assert.match(none.out, /no path from leaf/);
  assert.match(none.out, /goes the other way/);
  assert.match((await ask(['who-uses', 'helper'])).err, /matches 2 things/); // (ambiguity is covered below)
});

test('--json gives the same answers for scripts and AI agents', async () => {
  const b = JSON.parse((await ask(['blast', 'sym:c.py#leaf', '--json'])).out);
  assert.equal(b.target.name, 'leaf');
  assert.deepEqual(
    b.layers.map((l: { name: string }[]) => l.map((x) => x.name).sort()),
    [['K.run', 'mid'], ['top'], ['go_handler']],
  );
  assert.deepEqual(
    b.endpoints.map((e: { name: string }) => e.name),
    ['GET /go'],
  );
  assert.deepEqual(b.clients, ['client.js']);
  const p = JSON.parse((await ask(['path', 'top', 'leaf', '--json'])).out);
  assert.equal(p.found, true);
  assert.equal(p.steps.length, 2);
  const u = JSON.parse((await ask(['who-uses', 'a.py#helper', '--json'])).out);
  assert.deepEqual(u.users, []);
});

test('questions: ambiguity exits 2 with the candidates, unknown names exit 1, bad usage exits 1, --depth limits blast', async () => {
  const amb = await ask(['who-uses', 'helper']);
  assert.equal(amb.code, 2);
  assert.match(amb.err, /a\.py#helper[\s\S]*b\.py#helper/);
  assert.match(amb.err, /for example "a\.py#helper"/);
  const ambJson = JSON.parse((await ask(['blast', 'helper', '--json'])).out);
  assert.equal(ambJson.error, 'ambiguous');
  assert.equal(ambJson.candidates.length, 2);
  const unknown = await ask(['blast', 'doesNotExist']);
  assert.equal(unknown.code, 1);
  assert.match(unknown.err, /nothing matches "doesNotExist"/);
  assert.equal((await ask(['path', 'top'])).code, 1);
  assert.equal((await ask(['blast', 'leaf', '--depth', '0'])).code, 1);
  assert.match((await ask(['blast', 'leaf', '--depth', '1'])).out, /stopped after 1 steps/);
});

test('`codemap missing` lists imports that cannot work and exits 3 (like a linter, so CI can use it); 0 when there are none', async () => {
  const bad = await run(['missing', '--dir', 'test/fixtures/missing']);
  assert.equal(bad.code, 3, bad.err);
  assert.match(bad.out, /app\.py:2\s+imports ghost from lib, but lib\.py never mentions it/);
  assert.match(bad.out, /app\.ts:2\s+imports \.\/nofile/);
  assert.match(bad.out, /shapes\.py:15\s+Circle has no method aera\. Did you mean area\?/);
  assert.match(bad.out, /go\/main\.go:8\s+package util has no Reall\. Did you mean Real\?/);
  const json = JSON.parse((await run(['missing', '--dir', 'test/fixtures/missing', '--json'])).out);
  assert.deepEqual(json.names.map((x: { name: string }) => x.name).sort(), ['ghost', 'ghost', 'nosuch']);
  assert.equal(json.files.length, 2);
  assert.equal(json.methods.length, 3);
  assert.equal(json.members.length, 1);
  const good = await run(['missing', '--dir', 'test/fixtures/calls']);
  assert.equal(good.code, 0, good.out);
  assert.match(good.out, /\(0\)[\s\S]*\(0\)[\s\S]*\(0\)[\s\S]*\(0\)/);
});

test('`codemap context` prints the project map; --write puts it between markers (the rest of the file is untouched, twice is the same as once); --check says if it is stale', async () => {
  const { cpSync, mkdirSync, readFileSync: read, rmSync: rm, writeFileSync: write } = await import('node:fs');
  const dir = 'test/.tmp-cli/context';
  rm(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  cpSync('test/fixtures/calls', dir, { recursive: true });
  const map = await run(['context', '--dir', dir]);
  assert.equal(map.code, 0);
  assert.match(map.out, /^## Project map: context/);
  const small = await run(['context', '--dir', dir, '--budget', '150']);
  assert.ok(small.out.length < map.out.length, 'a smaller budget is smaller');
  assert.equal((await run(['context', '--dir', dir, '--budget', '5'])).code, 1, 'a silly budget is refused');
  write(`${dir}/AGENTS.md`, '# My notes\n\nKeep tests fast.\n');
  const w = await run(['context', '--dir', dir, '--write', 'AGENTS.md']);
  assert.match(w.out, /AGENTS\.md: updated the project map/);
  const after = read(`${dir}/AGENTS.md`, 'utf8');
  assert.ok(
    after.startsWith('# My notes\n\nKeep tests fast.\n') &&
      after.includes('<!-- codemap:start') &&
      after.includes('<!-- codemap:end -->'),
  );
  assert.match((await run(['context', '--dir', dir, '--write', 'AGENTS.md'])).out, /already up to date/);
  assert.equal(read(`${dir}/AGENTS.md`, 'utf8'), after, 'no change the second time');
  assert.equal((await run(['context', '--dir', dir, '--check', 'AGENTS.md'])).code, 0);
  write(`${dir}/brand_new.py`, 'def fresh():\n    return 1\n');
  const stale = await run(['context', '--dir', dir, '--check', 'AGENTS.md']);
  assert.equal(stale.code, 3);
  assert.match(stale.err, /out of date[\s\S]*codemap context --write AGENTS\.md/);
  await run(['context', '--dir', dir, '--write', 'AGENTS.md']);
  const refreshed = read(`${dir}/AGENTS.md`, 'utf8');
  assert.ok(refreshed.includes('Keep tests fast.'), 'your notes stay');
  assert.match(refreshed, /8 code files/, 'the block follows the code (the new file is counted)');
  assert.equal((await run(['context', '--dir', dir, '--check', 'AGENTS.md'])).code, 0);
  assert.equal(
    (await run(['context', '--dir', dir, '--check', 'NOPE.md'])).code,
    3,
    'a file with no map in it counts as stale',
  );
});

test('`codemap <link>`: a repository is downloaded safely and every command takes a link as --dir; unsafe links are refused (exit 1) before git is started; `cache` lists, removes and clears', async () => {
  const { execFileSync: exec } = await import('node:child_process');
  const { mkdirSync, rmSync: rm, symlinkSync, writeFileSync: write } = await import('node:fs');
  const root = resolve('test/.tmp-cli/repo'),
    home = resolve('test/.tmp-cli/repo-home');
  rm(root, { recursive: true, force: true });
  rm(home, { recursive: true, force: true });
  mkdirSync(`${root}/w/api`, { recursive: true });
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: 't',
    GIT_AUTHOR_EMAIL: 't@t',
    GIT_COMMITTER_NAME: 't',
    GIT_COMMITTER_EMAIL: 't@t',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_SYSTEM: '/dev/null',
  };
  const git = (cwd: string, ...a: string[]) => exec('git', a, { cwd, env, encoding: 'utf8' });
  write(`${root}/w/app.py`, 'from api.util import helper, ghost\n\ndef serve():\n    return helper()\n');
  write(`${root}/w/api/util.py`, 'def helper():\n    return 1\n');
  write(`${root}/w/.env`, 'SECRET=1\n');
  symlinkSync('/etc/passwd', `${root}/w/leak.py`);
  git(`${root}/w`, 'init', '-q', '-b', 'main');
  git(`${root}/w`, 'add', '-A');
  git(`${root}/w`, 'commit', '-q', '-m', 'x');
  git(root, 'clone', '-q', '--bare', 'w', 'demo.git');
  const link = `file://${root}/demo.git`;
  const runEnv = (args: string[], local: boolean) =>
    new Promise<{ code: number | null; out: string; err: string }>((ok) => {
      const p = spawn(process.execPath, [CLI, ...args], {
        env: {
          ...process.env,
          CODEMAP_HOME: home,
          CODEMAP_NO_OPEN: '1',
          ...(local ? { CODEMAP_ALLOW_LOCAL_REPOS: '1' } : {}),
        },
      });
      let out = '',
        err = '';
      p.stdout.on('data', (d) => (out += d));
      p.stderr.on('data', (d) => (err += d));
      p.on('close', (code) => ok({ code, out, err }));
    });
  const missing = await runEnv(['missing', '--dir', link], true);
  assert.equal(missing.code, 3, missing.err);
  assert.match(missing.out, /app\.py:1\s+imports ghost from api\.util/);
  assert.match(
    missing.err,
    /downloading with git \(nothing from it is run\)[\s\S]*Done: 2 code files[\s\S]*1 symlinks/,
  );
  const again = await runEnv(['dead', '--dir', link], true);
  assert.match(again.err, /Using the copy fetched a moment ago/, 'a second command reuses the copy');
  const listed = await runEnv(['cache', 'list'], true);
  assert.match(listed.out, /Downloaded repositories[\s\S]*demo[\s\S]*MB/);
  const key = /^\s+([0-9a-f]{20})\s/m.exec(listed.out)![1];
  assert.equal((await runEnv(['cache', 'rm', '../../etc'], true)).code, 1, 'a key that is not ours is refused');
  assert.equal((await runEnv(['cache', 'rm', key], true)).code, 0);
  assert.match((await runEnv(['cache', 'list'], true)).out, /No downloaded repositories/);
  // unsafe links never reach git (no local-files switch here)
  for (const bad of [
    'ext::sh -c "touch /tmp/codemap-pwned"',
    'file:///etc/passwd',
    'http://github.com/o/r',
    'git://github.com/o/r',
    link,
  ]) {
    const r = await runEnv(['dead', '--dir', bad], false);
    assert.equal(r.code, 1, bad);
    assert.match(r.err, /^error: /m);
    assert.equal(/downloading with git/.test(r.err), false, 'git was not started');
  }
  assert.match(
    (await runEnv(['dead', '--dir', 'https://github.com/o/r/pull/9', '--ref', 'main'], false)).err,
    /already says which version/,
  );
  assert.equal((await runEnv(['dead', '--dir', 'https://github.com/o/r', '--ref', '-x'], false)).code, 1);
  assert.equal((await runEnv(['dead', '--dir', 'https://github.com/o/r', '--max-size', 'abc'], false)).code, 1);
});

test('`codemap diff`: what a change did (text, --json, --markdown), --fail-on-broken exits 3 when the change broke something, and it explains itself when it cannot work', async () => {
  const { execFileSync: exec } = await import('node:child_process');
  const { mkdirSync, mkdtempSync, rmSync: rm, writeFileSync: write } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const d = resolve('test/.tmp-cli/diffrepo'),
    home = resolve('test/.tmp-cli/diff-home');
  rm(d, { recursive: true, force: true });
  rm(home, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: 't',
    GIT_AUTHOR_EMAIL: 't@t',
    GIT_COMMITTER_NAME: 't',
    GIT_COMMITTER_EMAIL: 't@t',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_SYSTEM: '/dev/null',
  };
  const git = (...a: string[]) => exec('git', a, { cwd: d, env, encoding: 'utf8' });
  write(`${d}/main.py`, 'from util import helper, gone\n\n\ndef run():\n    helper()\n    gone()\n');
  write(`${d}/util.py`, 'def helper():\n    return 1\n\n\ndef gone():\n    return 2\n');
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  write(`${d}/util.py`, 'def helper():\n    return 2\n\n\ndef added():\n    return 3\n'); // helper edited, gone removed (main.py still imports it), added is new
  const run2 = (args: string[], cwd = process.cwd()) =>
    new Promise<{ code: number | null; out: string; err: string }>((ok) => {
      const p = spawn(process.execPath, [CLI, ...args], {
        cwd,
        env: { ...process.env, CODEMAP_HOME: home, CODEMAP_NO_OPEN: '1' },
      });
      let out = '',
        err = '';
      p.stdout.on('data', (c) => (out += c));
      p.stderr.on('data', (c) => (err += c));
      p.on('close', (code) => ok({ code, out, err }));
    });
  const text = await run2(['diff', 'HEAD', '--dir', d]);
  assert.equal(text.code, 0, text.err);
  assert.match(
    text.out,
    /^Changes: HEAD → working tree\n1 file changed \(0 new, 0 removed, 1 edited\)[\s\S]*1 broken import or call introduced/,
  );
  assert.match(text.out, /\[!!!\] an import of a name that does not exist\s+main\.py:1/);
  assert.match(text.out, /Functions and classes edited[\s\S]*helper\s+util\.py:1\s+used by 1/);
  assert.match(text.out, /Added \(1\):\n\s+added/);
  assert.match(text.out, /Removed \(1\):\n\s+gone/);
  const json = JSON.parse((await run2(['diff', 'HEAD', '--json', '--dir', d])).out);
  assert.equal(json.baseCommit.length, 40);
  assert.equal(json.broken.introduced.length, 1);
  assert.deepEqual(
    json.symbols.changed.map((s: { name: string }) => s.name),
    ['helper'],
  );
  const md = await run2(['diff', 'HEAD', '--markdown', '--dir', d]);
  assert.match(
    md.out,
    /^## 🗺️ CodeMap: what this change did[\s\S]*\| Broken by this change \| 1 \|[\s\S]*<details open>/,
  );
  assert.equal(
    (await run2(['diff', 'HEAD', '--fail-on-broken', '--dir', d])).code,
    3,
    '--fail-on-broken: it broke something',
  );
  git('checkout', '-q', '--', 'util.py');
  assert.equal(
    (await run2(['diff', 'HEAD', '--fail-on-broken', '--dir', d])).code,
    0,
    'nothing changed, nothing broken',
  );
  assert.match((await run2(['diff', '--dir', d])).out, /No change to the structure of the code\./);
  // it explains itself when it cannot work
  const plain = mkdtempSync(join(tmpdir(), 'cm-plain-'));
  write(`${plain}/a.py`, 'x = 1\n');
  try {
    const r = await run2(['diff', '--dir', plain]);
    assert.equal(r.code, 2);
    assert.match(r.err, /not inside a git repository/);
  } finally {
    rm(plain, { recursive: true, force: true });
  }
  const bad = await run2(['diff', 'no-such-branch', '--dir', d]);
  assert.equal(bad.code, 1);
  assert.match(bad.err, /does not know "no-such-branch"/);
  assert.equal((await run2(['diff', 'a..b', '--dir', d])).code, 1, 'a range is not a revision here');
  assert.match((await run2(['diff', '--dir', 'https://github.com/o/r'])).err, /local git repository/);
});

test('ports: the default takes a free one when busy; a project keeps its port; a second codemap on the same project opens the running one; other projects get their own', async () => {
  const home = freshHome();
  const { srv, port: busy } = await occupy();
  try {
    const any = await serveWithFallback('test/fixtures/api', busy, {}, true, 1, true); // the OS picks a free port when the wanted one is taken
    try {
      assert.notEqual(any.port, busy);
      assert.ok(any.port > 0);
    } finally {
      any.server.close();
    }
  } finally {
    srv.close();
  }

  const first = await start(['test/fixtures/api'], process.cwd(), home); // no -p: the default way
  assert.equal(await rootOf(first.url), 'api');
  const again = await run(['test/fixtures/api'], process.cwd(), home);
  assert.equal(again.code, 0, again.err);
  assert.match(again.out, /already running[\s\S]*http:\/\/localhost:\d+/);
  assert.ok(again.out.includes(first.url), 'it points at the running one, no second server');

  const other = await start(['test/fixtures/calls'], process.cwd(), home); // a different project: its own server, on another port
  assert.notEqual(other.url, first.url);
  assert.equal(await rootOf(other.url), 'calls');

  const forced = await run(['test/fixtures/api', '-p', String(Number(new URL(first.url).port))], process.cwd(), home);
  assert.equal(forced.code, 1, 'an explicit busy port is still an error, not a silent reuse');

  const withFlags = await start(['test/fixtures/api', '--ignore', 'zzz-nothing/'], process.cwd(), home); // different options: not the same reading, so a new server
  assert.notEqual(withFlags.url, first.url);
});

test('the remembered port and the running-server check never trust a stale or foreign file', async () => {
  const home = freshHome();
  process.env.CODEMAP_HOME = home;
  try {
    assert.equal(lastPort('/some/project'), undefined);
    rememberPort('/some/project', 4555);
    assert.equal(lastPort('/some/project'), 4555);
    assert.equal(lastPort('/other/project'), undefined);
    assert.equal(
      await runningServer('/some/project', (async () => {
        throw new Error('nobody home');
      }) as unknown as typeof fetch),
      undefined,
      'nothing answering: not running',
    );
    const answers = (id: string) => (async () => ({ json: async () => ({ meta: { id } }) })) as unknown as typeof fetch;
    assert.equal(
      await runningServer('/some/project', answers('somebody-else')),
      undefined,
      'something else is on that port now',
    );
    const { projectId } = await import('../src/state.js');
    assert.equal(await runningServer('/some/project', answers(projectId('/some/project'))), 'http://localhost:4555');
  } finally {
    delete process.env.CODEMAP_HOME;
  }
});

test('help: the overview lists every command, each command has its own help, and every flag the CLI reads is documented', async () => {
  const overview = (await run(['--help'])).out;
  const names = [...overview.slice(overview.indexOf('Commands:')).matchAll(/^ {2}([a-z-]+)\b/gm)].map((m) => m[1]);
  for (const c of [
    'serve',
    'analyze',
    'cache',
    'run',
    'watch',
    'diff',
    'context',
    'mcp',
    'who-uses',
    'blast',
    'path',
    'missing',
    'dead',
  ])
    assert.ok(names.includes(c), `the overview lists ${c}`);
  const all = (await Promise.all(names.filter((n) => n !== 'help').map(async (c) => (await run([c, '--help'])).out)))
    .concat(overview)
    .join('\n');
  for (const flag of [
    '--port',
    '--no-open',
    '--ignore',
    '--no-gitignore',
    '--max-file-kb',
    '--dir',
    '--depth',
    '--budget',
    '--write',
    '--check',
    '--ref',
    '--subdir',
    '--max-size',
    '--head',
    '--refresh',
    '--json',
    '--markdown',
    '--fail-on-broken',
    '--out',
    '-o',
    '-p',
  ])
    assert.ok(all.includes(flag), `${flag} is in the help`);
  const diff = (await run(['diff', '--help'])).out;
  assert.match(diff, /codemap diff/);
  assert.match(diff, /--fail-on-broken/);
  assert.doesNotMatch(diff, /--no-open/, 'a command shows only its own options');
  assert.match((await run(['blast', '-h'])).out, /--depth/);
});

test('help is coloured on a terminal (bold titles, cyan commands and flags) and plain when piped or with NO_COLOR', () => {
  const help = (env: Record<string, string>) => {
    const clean = { ...process.env };
    delete clean.NO_COLOR;
    delete clean.FORCE_COLOR;
    return execFileSync(process.execPath, [CLI, 'diff', '--help'], { env: { ...clean, ...env }, encoding: 'utf8' });
  };
  const coloured = help({ FORCE_COLOR: '1' });
  assert.match(coloured, /\x1b\[1mOptions:/, 'titles are bold');
  assert.match(coloured, /\x1b\[36m--markdown\x1b\[39m/, 'flags are cyan');
  assert.equal(coloured.replace(/\x1b\[[0-9;]*m/g, ''), help({}), 'the same words with or without colour');
  assert.doesNotMatch(help({}), /\x1b\[/, 'piped: plain');
  assert.doesNotMatch(help({ NO_COLOR: '1' }), /\x1b\[/, 'NO_COLOR: plain');
});

test('a mistyped flag is an error that names it and suggests the right one; words after -- belong to `run`, flags and all', async () => {
  const typo = await run(['--prot', '5']);
  assert.equal(typo.code, 1);
  assert.match(typo.err, /unknown option '--prot'/);
  assert.match(typo.err, /Did you mean --port\?/);
  assert.equal(typo.out, '', 'nothing was started');
  const r = await run(['run', '--dir', 'test/fixtures/api', '--', 'echo', 'hi', '-h', '--dir', 'x']);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out.trim(), 'hi -h --dir x', 'the command got every word after the --, untouched');
});

test('shell completion: scripts for each shell, and the suggestions come from the real commands and flags', async () => {
  for (const shell of ['bash', 'zsh', 'fish', 'powershell']) {
    const r = await run(['completion', shell]);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /codemap/, `${shell}: the script is for codemap`);
    assert.ok(r.out.length > 500, `${shell}: a real script`);
  }
  const names = (await run(['complete', '--', ''])).out;
  for (const c of ['serve', 'diff', 'blast', 'who-uses', 'completion'])
    assert.match(names, new RegExp(`^${c}\\t`, 'm'));
  assert.match((await run(['complete', '--', 'bl'])).out, /^blast\t/m, 'a word is completed to the command');
  const flags = (await run(['complete', '--', 'blast', '--de'])).out;
  assert.match(flags, /^--depth\t/m);
  assert.doesNotMatch(flags, /--port/, "another command's flags are not offered");
  assert.match((await run(['complete', '--', 'completion', ''])).out, /^zsh\t[\s\S]*^powershell\t/m, 'the shell names');
});

test('--flag=value works like --flag value (the help shows that form)', async () => {
  const { url } = await start(['test/fixtures/api', '--port=0', '--no-open']);
  assert.equal(await rootOf(url), 'api');
  const r = await run(['analyze', 'test/fixtures/api', '--out=test/.tmp-cli/eq.json']);
  assert.equal(r.code, 0, r.err);
  assert.ok(existsSync('test/.tmp-cli/eq.json'));
});

test('the terminal commands keep and reuse the reading cache too (same answer, saved under the config folder, never in the project)', async () => {
  const home = freshHome();
  const a = await run(['dead', '--dir', 'test/fixtures/api', '--json'], process.cwd(), home);
  assert.equal(a.code, 0, a.err);
  assert.ok(existsSync(join(home, 'parse')), 'the cache was saved');
  const b = await run(['dead', '--dir', 'test/fixtures/api', '--json'], process.cwd(), home);
  assert.equal(b.out, a.out, 'the same answer from the saved readings');
  assert.equal(existsSync('test/fixtures/api/.codemap'), false);
});

test('a leftover port note from a crashed run is ignored: codemap starts normally and remembers the new port', async () => {
  const home = freshHome();
  process.env.CODEMAP_HOME = home;
  try {
    rememberPort(resolve('test/fixtures/api'), 4999); // nothing is listening there
    assert.equal(await runningServer(resolve('test/fixtures/api')), undefined, 'nobody answers: not running');
  } finally {
    delete process.env.CODEMAP_HOME;
  }
  const s = await start(['test/fixtures/api'], process.cwd(), home);
  assert.equal(await rootOf(s.url), 'api');
  process.env.CODEMAP_HOME = home;
  try {
    assert.equal(
      lastPort(resolve('test/fixtures/api')),
      Number(new URL(s.url).port),
      'the note now holds the port really in use',
    );
  } finally {
    delete process.env.CODEMAP_HOME;
  }
});
