import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readCaught, reportCaught } from '../src/errors.js';
import { findTraces, lastTrace, stripAnsi } from '../src/shared/errors.js';
import { serve } from '../src/serve.js';

const ROOT = resolve('test/.tmp-errors'),
  HOME = join(ROOT, 'home'),
  CLI = resolve('dist/cli.js');
rmSync(ROOT, { recursive: true, force: true });
mkdirSync(HOME, { recursive: true });
process.env.CODEMAP_HOME = HOME;
after(() => {
  delete process.env.CODEMAP_HOME;
  rmSync(ROOT, { recursive: true, force: true });
});

// ───────────────────────────── finding traces in program output ─────────────────────────────

test('traces are cut out of noisy output: Python, Node (with colour codes), Go and pytest; nothing else is picked up', () => {
  const py =
    'running tests\nTraceback (most recent call last):\n  File "/p/app.py", line 10, in main\n    run()\n  File "/p/lib.py", line 3, in run\n    1/0\nZeroDivisionError: division by zero\n\nnext output';
  assert.deepEqual(findTraces(py), [
    'Traceback (most recent call last):\n  File "/p/app.py", line 10, in main\n    run()\n  File "/p/lib.py", line 3, in run\n    1/0\nZeroDivisionError: division by zero',
  ]);
  const js =
    '\u001b[31mTypeError: x is not a function\u001b[0m\n    at run (/p/a.js:3:5)\n    at Object.<anonymous> (/p/b.js:9:1)\n\nNode.js v22';
  assert.deepEqual(findTraces(js), [
    'TypeError: x is not a function\n    at run (/p/a.js:3:5)\n    at Object.<anonymous> (/p/b.js:9:1)',
  ]);
  const go =
    'panic: boom\n\ngoroutine 1 [running]:\nmain.run()\n\t/p/main.go:12 +0x1d\nmain.main()\n\t/p/main.go:7 +0x14\nexit status 2';
  assert.equal(findTraces(go).length, 1);
  assert.match(findTraces(go)[0], /^panic: boom[\s\S]*main\.go:7/);
  assert.match(
    lastTrace('FAILED\ntests/test_x.py:12: in test_it\n    assert f() == 2\nE   assert 1 == 2')!,
    /test_x\.py:12/,
  );
  for (const quiet of [
    '',
    'all fine\nnothing here',
    'File not found: x.txt\nline 4 of the config is wrong',
    'see page 12, line 3 of the manual',
  ])
    assert.deepEqual(findTraces(quiet), [], JSON.stringify(quiet));
});

test('the LAST trace wins when there are several, and the lines before a trace are not pulled into it', () => {
  const two =
    'Traceback (most recent call last):\n  File "/p/a.py", line 1, in a\n    x()\nKeyError: 1\n\nDuring handling of the above exception, another exception occurred:\n\nTraceback (most recent call last):\n  File "/p/b.py", line 2, in b\n    y()\nValueError: 2\n';
  assert.equal(findTraces(two).length, 2);
  assert.match(lastTrace(two)!, /b\.py[\s\S]*ValueError: 2$/);
  assert.equal(
    lastTrace(
      'starting server on port 8000\nhandling request\nTraceback (most recent call last):\n  File "/p/a.py", line 1, in a\n    x()\nKeyError: 1',
    )!.startsWith('Traceback'),
    true,
  );
  assert.equal(stripAnsi('\u001b[1;31mred\u001b[0m \u001b]8;;http://x\u0007link\u001b]8;;\u0007'), 'red link');
});

test('huge output is handled: only the recent part is scanned and a trace is size-capped', () => {
  const noise = 'log line\n'.repeat(200_000),
    tr = 'Traceback (most recent call last):\n  File "/p/a.py", line 1, in a\n    x()\nKeyError: 1\n';
  const t0 = Date.now();
  assert.equal(lastTrace(noise + tr)!.includes('KeyError'), true);
  assert.ok(Date.now() - t0 < 3000, 'fast on 1.8 MB');
  const giant =
    'Traceback (most recent call last):\n' + '  File "/p/a.py", line 1, in a\n    x()\n'.repeat(3000) + 'KeyError: 1';
  assert.equal(findTraces(giant).length, 0, 'a trace over 20 KB is not offered');
});

// ───────────────────────────── the inbox ─────────────────────────────

test('the inbox keeps the newest error per project with a rising number, strips control characters from the source, and is private to the user', () => {
  const proj = join(ROOT, 'proj');
  mkdirSync(proj, { recursive: true });
  assert.equal(readCaught(proj), undefined);
  const a = reportCaught(proj, 'pytest\u001b[31m -x', 'Traceback…one'),
    b = reportCaught(proj, 'pytest', 'Traceback…two');
  assert.deepEqual([a.seq, b.seq], [1, 2]);
  assert.equal(readCaught(proj)!.text, 'Traceback…two');
  assert.equal(a.source.includes('\u001b'), false);
  assert.equal(readCaught(join(ROOT, 'other')), undefined, 'another project has its own inbox');
  const dir = join(HOME, 'errors');
  if (process.platform !== 'win32') assert.equal(statSync(dir).mode & 0o077, 0, 'the folder is private'); // (Windows has no permission bits)
  assert.equal(reportCaught(proj, 'x', 'y'.repeat(100_000)).text.length, 40_000, 'the text is capped');
});

// ───────────────────────────── codemap run / watch ─────────────────────────────

const cli = (args: string[], cwd = ROOT) =>
  new Promise<{ code: number | null; out: string; err: string }>((ok) => {
    const p = spawn(process.execPath, [CLI, ...args], {
      cwd,
      env: { ...process.env, CODEMAP_HOME: HOME, CODEMAP_NO_OPEN: '1' },
    });
    let out = '',
      err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('close', (code) => ok({ code, out, err }));
  });

test("`codemap run -- <command>`: the output and exit code come through unchanged, and a trace in it lands in the project's inbox", async () => {
  const proj = join(ROOT, 'runproj');
  mkdirSync(proj, { recursive: true });
  const script =
    'console.log("hello"); console.error("Traceback (most recent call last):\\n  File \\"/p/a.py\\", line 1, in a\\n    x()\\nKeyError: 1"); process.exit(3)';
  const r = await cli(['run', '--dir', proj, '--', process.execPath, '-e', script]);
  assert.equal(r.code, 3, "the command's own exit code");
  assert.match(r.out, /hello/);
  assert.match(r.err, /KeyError: 1/);
  assert.match(r.err, /CodeMap: caught an error trace \(KeyError: 1\)/);
  const e = readCaught(proj)!;
  assert.match(e.text, /^Traceback[\s\S]*KeyError: 1$/);
  assert.match(e.source, /-e/);
  const clean = await cli(['run', '--dir', proj, '--', process.execPath, '-e', 'console.log("all good")']);
  assert.equal(clean.code, 0);
  assert.equal(readCaught(proj)!.seq, e.seq, 'a clean run reports nothing');
  assert.equal(
    await cli(['run', '--dir', proj, '--', process.execPath, '-e', 'process.exit(0)', '-h']).then((x) => x.code),
    0,
    "flags after -- belong to the command (-h is not CodeMap's help)",
  );
});

test('`codemap run` explains itself: no command, a command that does not exist, and a repository link (nothing from those is ever run)', async () => {
  assert.match((await cli(['run'])).err, /usage: codemap run/);
  const nope = await cli(['run', '--', 'definitely-not-a-command-xyz']);
  assert.equal(nope.code, 127);
  assert.match(nope.err, /could not start/);
  const link = await cli(['run', '--dir', 'https://github.com/o/r', '--', 'ls']);
  assert.equal(link.code, 1);
  assert.match(link.err, /never a repository opened by link/);
  assert.match((await cli(['run', '--dir', join(ROOT, 'no-such-folder'), '--', 'ls'])).err, /does not exist/);
});

test('`codemap watch <logfile>`: a trace written to the file afterwards is caught (what was there before is not)', async () => {
  const proj = join(ROOT, 'watchproj');
  mkdirSync(proj, { recursive: true });
  const log = join(ROOT, 'app.log');
  writeFileSync(
    log,
    'Traceback (most recent call last):\n  File "/p/old.py", line 1, in old\n    x()\nOldError: before we started\n',
  );
  const p = spawn(process.execPath, [CLI, 'watch', log, '--dir', proj], {
    env: { ...process.env, CODEMAP_HOME: HOME },
  });
  try {
    await new Promise((r) => setTimeout(r, 1500));
    appendFileSync(
      log,
      'request ok\nTraceback (most recent call last):\n  File "/p/new.py", line 5, in new\n    y()\nNewError: after\n',
    );
    for (let i = 0; i < 40 && !readCaught(proj); i++) await new Promise((r) => setTimeout(r, 250));
    assert.match(readCaught(proj)?.text ?? '', /new\.py[\s\S]*NewError: after/);
    assert.equal((readCaught(proj)?.text ?? '').includes('OldError'), false);
  } finally {
    p.kill('SIGKILL');
  }
});

// ───────────────────────────── the page's side ─────────────────────────────

test('/errors serves the newest caught error of the project (and {seq:0} when there is none); a project from another folder has its own', async () => {
  const proj = join(ROOT, 'apiproj');
  mkdirSync(proj, { recursive: true });
  writeFileSync(join(proj, 'a.py'), 'x = 1\n');
  const s = await serve(proj, 0, {}, true),
    base = `http://127.0.0.1:${s.port}`;
  try {
    assert.deepEqual(await (await fetch(`${base}/errors`)).json(), { seq: 0 });
    reportCaught(proj, 'pytest', 'Traceback (most recent call last):\n  File "a.py", line 1, in <module>\nKeyError: 1');
    const j = (await (await fetch(`${base}/errors`)).json()) as any;
    assert.equal(j.seq, 1);
    assert.equal(j.source, 'pytest');
    assert.match(j.text, /KeyError/);
  } finally {
    s.server.close();
  }
});
