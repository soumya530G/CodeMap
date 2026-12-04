import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analyzer/analyze.js';
import { buildIndex, deadCode } from '../src/shared/query.js';

test("What's dead: an orphan file and unused functions are listed; used code, tests, entry points and methods are not", async () => {
  const d = deadCode(buildIndex(await analyze('test/fixtures/dead')));
  assert.deepEqual(
    d.files.map((f) => f.path),
    ['pkg/orphan.py'],
  );
  assert.deepEqual(
    d.symbols.map((s) => s.name).sort(),
    ['Unused', 'forgotten'],
    'helper is called, _inner is called from helper, main is an entry point, methods are left out',
  );
  assert.equal(d.skipped.tests, 1);
});

test("What's dead: endpoints no client calls are listed, and an endpoint that a client calls is not", async () => {
  const d = deadCode(buildIndex(await analyze('test/fixtures/api')));
  const ix = buildIndex(await analyze('test/fixtures/api'));
  for (const e of d.endpoints) assert.equal((ix.clientsOf.get(e.id) ?? []).length, 0);
  const called = ix.g.nodes.filter((n) => n.kind === 'endpoint' && (ix.clientsOf.get(n.id) ?? []).length);
  for (const e of called) assert.ok(!d.endpoints.some((x) => x.id === e.id));
});

test('search-box questions: "blast X", "path A -> B" and "dead" are understood; ordinary text is left to the normal search', async () => {
  const { index } = await import('../viewer/src/data.js');
  const { parseAsk } = await import('../viewer/src/ask.js');
  const idx = index((await analyze('test/fixtures/calls')) as never);
  assert.equal(parseAsk(idx, 'helper'), undefined);
  assert.equal(parseAsk(idx, 'blastoise'), undefined, 'the word has to stand alone');
  const b = parseAsk(idx, 'blast leaf')!;
  assert.deepEqual(
    b.options.map((o) => o.ask),
    [{ kind: 'blast', target: 'sym:c.py#leaf' }],
  );
  assert.match(b.options[0].label, /What breaks if I change leaf/);
  const p = parseAsk(idx, 'path top leaf')!;
  assert.equal(p.options.length, 1);
  assert.match(JSON.stringify(p.options[0].ask), /"kind":"path","from":"sym:[a-z]\.py#top","to":"sym:c\.py#leaf"/);
  assert.deepEqual(
    parseAsk(idx, 'path top -> leaf')!.options.map((o) => o.ask),
    p.options.map((o) => o.ask),
  );
  assert.match(parseAsk(idx, 'path top')!.hint ?? '', /where from and where to/);
  assert.match(parseAsk(idx, 'blast nosuchthing')!.hint ?? '', /Nothing matches/);
  assert.match(parseAsk(idx, 'blast')!.hint ?? '', /Say what you would change/);
  assert.ok(parseAsk(idx, 'dead')!.hint);
});

test('search box: "missing" lists imports that cannot work, each opening the file that has the import', async () => {
  const { index } = await import('../viewer/src/data.js');
  const { parseAsk } = await import('../viewer/src/ask.js');
  const idx = index((await analyze('test/fixtures/missing')) as never);
  const r = parseAsk(idx, 'missing')!;
  assert.deepEqual(r.options.map((o) => o.label).sort(), [
    './nofile',
    '.missing_mod',
    'Circle.aera',
    'Greeter.gret',
    'Widget.nothing_here',
    'ghost',
    'ghost',
    'nosuch',
    'util.Reall',
  ]);
  assert.ok(r.options.every((o) => o.open?.kind === 'file'));
  assert.match(r.hint ?? '', /9 things used but not there/);
  assert.match(r.options.find((o) => o.label === 'Circle.aera')!.sub, /did you mean area/);
  assert.equal(parseAsk(idx, 'missing something'), undefined, 'only the bare word');
  assert.match(
    parseAsk(index((await analyze('test/fixtures/calls')) as never), 'missing')!.hint ?? '',
    /Nothing used-but-missing/,
  );
});

test('search box: a leading "/" is ignored ("/missing" works), and the first letters of a command suggest it', async () => {
  const { index } = await import('../viewer/src/data.js');
  const { parseAsk, commandHints } = await import('../viewer/src/ask.js');
  const idx = index((await analyze('test/fixtures/missing')) as never);
  assert.equal(parseAsk(idx, '/missing')!.options.length, 9);
  assert.equal(parseAsk(idx, '  / dead')!.options.length >= 0, true);
  assert.equal(parseAsk(idx, '/blast ghost') !== undefined, true);
  assert.deepEqual(
    commandHints('mi').map((c) => c.word),
    ['missing'],
  );
  assert.deepEqual(
    commandHints('/mi').map((c) => c.word),
    ['missing'],
  );
  assert.deepEqual(
    commandHints('de').map((c) => c.word),
    ['dead'],
  );
  assert.deepEqual(
    commandHints('bl').map((c) => c.word),
    ['blast'],
  );
  assert.deepEqual(commandHints('m'), [], 'one letter is too little to guess');
  assert.deepEqual(commandHints('missing'), [], 'the whole word already runs the command');
  assert.deepEqual(commandHints('mi x'), [], 'once there is a space it is an argument');
  assert.deepEqual(commandHints('zz'), []);
});

test('the default search menu: six commands, then ONE example of each ordinary result (a file, a function, an endpoint; never a folder)', async () => {
  const { index } = await import('../viewer/src/data.js');
  const { COMMANDS, exampleRows, parseAsk } = await import('../viewer/src/ask.js');
  assert.deepEqual(
    COMMANDS.map((c) => c.word),
    ['blast', 'dead', 'missing', 'path', 'error', 'ai'],
  );
  const ex = exampleRows(index((await analyze('test/fixtures/calls')) as never));
  assert.deepEqual(
    ex.map((e) => e.kind),
    ['file', 'symbol', 'endpoint'],
    'at most one of each, no folders',
  );
  assert.equal(ex.find((e) => e.kind === 'symbol')!.id, 'sym:c.py#leaf', 'the function most others call');
  assert.equal(
    exampleRows(index((await analyze('test/fixtures/overview-empty')) as never)).length,
    0,
    'nothing to show in an empty project',
  );
  const err = parseAsk(index((await analyze('test/fixtures/calls')) as never), 'error')!;
  assert.equal(err.options[0].ask?.kind, 'trace', 'the error command opens the Error page');
  assert.equal(parseAsk(index((await analyze('test/fixtures/calls')) as never), 'error x'), undefined);
});

test('the ai command opens the AI panel', async () => {
  const { index } = await import('../viewer/src/data.js');
  const { parseAsk } = await import('../viewer/src/ask.js');
  const idx = index((await analyze('test/fixtures/calls')) as never);
  assert.equal(parseAsk(idx, 'ai')!.options[0].ai, true);
  assert.equal(parseAsk(idx, '/ai')!.options[0].ai, true);
  assert.equal(parseAsk(idx, 'ai something'), undefined);
});
