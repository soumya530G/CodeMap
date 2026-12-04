import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analyzer/analyze.js';
import { buildIndex, missingThings } from '../src/shared/query.js';

test('missing things: a name imported from a project file that does not have it, and an import of a file that does not exist', async () => {
  const m = missingThings(buildIndex(await analyze('test/fixtures/missing')));
  assert.deepEqual(
    m.names.map((x) => `${x.path}:${x.line} ${x.name} <- ${x.target ?? '?'}`),
    ['app.py:2 ghost <- lib.py', 'app.py:3 nosuch <- pkg/__init__.py', 'app.ts:1 ghost <- lib.ts'],
  );
  assert.deepEqual(
    m.names.map((x) => `${x.name}:${x.suggest ?? '-'}`),
    ['ghost:-', 'nosuch:-', 'ghost:-'].map((s) => s),
    'no close name to suggest for these',
  );
  assert.deepEqual(
    m.methods.map((x) => `${x.path}:${x.line} ${x.owner}.${x.name} (${x.suggest ?? '-'})`),
    ['cls.ts:5 Greeter.gret (greet)', 'shapes.py:15 Circle.aera (area)', 'widget.py:7 Widget.nothing_here (-)'],
  );
  assert.deepEqual(
    m.members.map((x) => `${x.path}:${x.line} ${x.owner}.${x.name} (${x.suggest ?? '-'})`),
    ['go/main.go:8 util.Reall (Real)'],
  );
  assert.deepEqual(
    m.files.map((x) => `${x.path}:${x.line} ${x.spec}`),
    ['app.py:5 .missing_mod', 'app.ts:2 ./nofile'],
  );
});

test('missing things: nothing that is really there is flagged (tuple assignments, a module imported next to a name from the package __init__, submodules, star imports, packages, css/json imports)', async () => {
  const m = missingThings(buildIndex(await analyze('test/fixtures/missing')));
  const flagged = new Set(m.names.map((x) => x.name));
  for (const ok of ['real', 'a', 'sub', 'whatever', 'CONST'])
    assert.equal(flagged.has(ok), false, `${ok} must not be flagged`);
  assert.equal(
    m.files.some((x) => /style\.css|data\.json/.test(x.spec)),
    false,
    'assets are not code files',
  );
  assert.equal(
    m.names.some((x) => x.name === 'requests') || m.files.some((x) => x.spec === 'requests'),
    false,
    'a package from outside is not our business',
  );
});

test('missing things: on code that really works there are none (the source of this repo)', async () => {
  const m = missingThings(buildIndex(await analyze('src')));
  assert.deepEqual([m.names, m.files], [[], []]);
});

test('missing methods: nothing that can really be there is flagged (inherited, assigned in __init__ or a base, dynamic classes, library bases, plain reads)', async () => {
  const m = missingThings(buildIndex(await analyze('test/fixtures/missing')));
  const flagged = new Set(m.methods.map((x) => `${x.owner}.${x.name}`));
  for (const ok of [
    'Circle.describe',
    'Circle.callback',
    'Circle.cb2',
    'Widget.helper',
    'Child.hook',
    'Holder.hook',
    'Dyn.anything',
    'Ext.mystery',
    'Ext.whatever',
  ])
    assert.equal(flagged.has(ok), false, `${ok} must not be flagged`);
});

test('did you mean: close names (a typo, a swapped pair, another case style) are suggested; unrelated or very short ones are not', async () => {
  const { similarName } = await import('../src/shared/similar.js');
  assert.equal(similarName('aera', ['area', 'perimeter']), 'area');
  assert.equal(similarName('parseDate', ['parse_date', 'format']), 'parse_date');
  assert.equal(similarName('gret', ['greet']), 'greet');
  assert.equal(similarName('Reall', ['Real', 'Limit']), 'Real');
  assert.equal(similarName('save', ['load', 'sav']), undefined, 'very short names are too easy to confuse');
  assert.equal(similarName('ghost', ['real', 'other']), undefined);
});

test('missing files: an import that climbs out of the analysed folder is not judged (the file may exist outside what CodeMap can see)', async () => {
  const m = missingThings(buildIndex(await analyze('viewer/src')));
  assert.deepEqual(m.files, []);
});

test('missing: imports inside try/if, hook methods a subclass provides, decorated classes, metaclasses and compiled modules are not flagged', async () => {
  const m = missingThings(buildIndex(await analyze('test/fixtures/missing')));
  const all = [...m.names, ...m.files, ...m.methods].map((x) => `${x.path}:${x.name ?? x.spec}`);
  for (const ok of ['guarded.py', 'hooks.py'])
    assert.equal(
      all.some((x) => x.startsWith(ok)),
      false,
      `${ok} has nothing the check can prove missing`,
    );
});
