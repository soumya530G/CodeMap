import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analyzer/analyze.js';
import type { Graph } from '../src/analyzer/types.js';

const has = (g: Graph, kind: string, from: string, to: string) =>
  g.edges.some((e) => e.kind === kind && e.from === from && e.to === to);

test('python: from-import resolves to defining symbol, submodule import, externals', async () => {
  const g = await analyze('test/fixtures/py');
  assert.ok(has(g, 'uses', 'file:main.py', 'sym:app/helpers.py#greet'));
  assert.ok(has(g, 'imports', 'file:main.py', 'file:app/models.py'));
  assert.ok(has(g, 'imports', 'file:main.py', 'ext:requests'));
  assert.equal(g.nodes.find((n) => n.id === 'ext:os')?.symKind, 'stdlib');
});

test('go: pkg.Func usage resolves through go.mod module path', async () => {
  const g = await analyze('test/fixtures/go');
  assert.ok(has(g, 'uses', 'file:main.go', 'sym:util/math.go#Add'));
  assert.ok(has(g, 'uses', 'file:main.go', 'sym:util/math.go#Thing')); // qualified_type
  assert.equal(g.nodes.find((n) => n.id === 'ext:fmt')?.symKind, 'stdlib');
});

test('web: html -> js/css, css @import, js import/uses', async () => {
  const g = await analyze('test/fixtures/web');
  assert.ok(has(g, 'imports', 'file:index.html', 'file:js/app.js'));
  assert.ok(has(g, 'imports', 'file:index.html', 'file:css/site.css'));
  assert.ok(has(g, 'imports', 'file:css/site.css', 'file:css/base.css'));
  assert.ok(has(g, 'uses', 'file:js/app.js', 'sym:js/util.js#fmt'));
});

test('output is deterministic', async () => {
  const a = JSON.stringify(await analyze('test/fixtures/web'));
  const b = JSON.stringify(await analyze('test/fixtures/web'));
  assert.equal(a, b);
});

test('python: relative import with dots and ancestor search terminate', async () => {
  const g = await analyze('test/fixtures/py');
  assert.ok(has(g, 'uses', 'file:app/helpers.py', 'sym:app/models.py#User')); // nested file: ancestor loop must terminate
});

const apiG = () => analyze('test/fixtures/api');
const edge = (g: Graph, kind: string, from: string, to: string) =>
  g.edges.find((e) => e.kind === kind && e.from === from && e.to === to);

test('api/js: express routes + fetch/axios calls match by method and normalized path', async () => {
  const g = await apiG();
  assert.ok(has(g, 'handles', 'api:GET /api/users', 'sym:svc/server.js#listUsers'));
  assert.ok(has(g, 'handles', 'api:GET /api/users/{}', 'sym:svc/server.js#getUser'));
  assert.ok(has(g, 'handles', 'api:POST /api/login', 'file:svc/server.js')); // inline arrow -> file
  assert.equal(edge(g, 'calls', 'file:web/client.ts', 'api:GET /api/users')?.confidence, 'exact');
  assert.ok(has(g, 'calls', 'file:web/client.ts', 'api:GET /api/users/{}')); // template literal
  assert.ok(has(g, 'calls', 'file:web/client.ts', 'api:POST /api/login')); // method from options
  assert.ok(has(g, 'calls', 'file:web/client.ts', 'api:DELETE /api/users/{}')); // 'str' + id
});

test('api: unmatched and external calls become their own endpoints; Map.get is not a call', async () => {
  const g = await apiG();
  assert.equal(g.nodes.find((n) => n.id === 'api:GET /api/missing')?.symKind, 'unmatched');
  assert.equal(g.nodes.find((n) => n.id === 'api:GET api.github.com/repos/x/y')?.symKind, 'external-api');
  assert.ok(!g.nodes.some((n) => n.name.includes('key')));
});

test('api/python: flask+fastapi decorators, requests calls, test files ignored', async () => {
  const g = await apiG();
  assert.ok(has(g, 'handles', 'api:GET /py/items/{}', 'sym:svc/app.py#item'));
  assert.ok(has(g, 'handles', 'api:PUT /py/items/{}', 'sym:svc/app.py#item'));
  assert.ok(has(g, 'handles', 'api:POST /py/items', 'sym:svc/app.py#create_item'));
  assert.ok(has(g, 'calls', 'file:web/client.py', 'api:GET /py/items/{}')); // f-string + localhost origin stripped
  assert.ok(has(g, 'calls', 'file:web/client.py', 'api:POST /py/items'));
  assert.ok(!g.nodes.some((n) => n.name.includes('never-counted')));
});

test('api/go: net/http patterns, gin verbs, http.Get / NewRequest / Sprintf', async () => {
  const g = await apiG();
  assert.ok(has(g, 'handles', 'api:ANY /health', 'sym:gosvc/main.go#health'));
  assert.ok(has(g, 'handles', 'api:GET /orders/{}', 'sym:gosvc/main.go#getOrder'));
  assert.ok(has(g, 'handles', 'api:POST /orders', 'file:gosvc/main.go'));
  assert.ok(has(g, 'calls', 'file:gosvc/main.go', 'api:ANY /health'));
  assert.ok(has(g, 'calls', 'file:gosvc/main.go', 'api:GET /orders/{}'));
  assert.ok(has(g, 'calls', 'file:gosvc/main.go', 'api:POST /orders'));
});

test('api/js: local fetch wrapper api(url, body) is followed (heuristic)', async () => {
  const g = await apiG();
  assert.equal(edge(g, 'calls', 'file:web/wrapper.js', 'api:GET /api/users')?.confidence, 'heuristic');
  assert.ok(has(g, 'calls', 'file:web/wrapper.js', 'api:POST /api/login'));
});

test('api prefixes: express mounts, nested mounts and same-file routers', async () => {
  const g = await analyze('test/fixtures/prefix');
  const names = g.nodes.filter((n) => n.kind === 'endpoint').map((n) => n.name);
  assert.ok(names.includes('GET /api/ping'), names.join()); // app.use('/api', require-d router)
  assert.ok(names.includes('GET /api/users/{}'), names.join()); // router.use('/users', ...) nested inside /api
  assert.ok(names.includes('GET /admin/stats'), names.join()); // router defined in the same file
  assert.ok(!names.includes('GET /ping') && !names.includes('GET /stats'));
});

test('api prefixes: FastAPI include_router + APIRouter(prefix), Flask Blueprint(url_prefix)', async () => {
  const g = await analyze('test/fixtures/prefix');
  const names = g.nodes.filter((n) => n.kind === 'endpoint').map((n) => n.name);
  assert.ok(names.includes('GET /v1/items/{}'), names.join());
  assert.ok(names.includes('GET /bp/hi'), names.join());
});

test('api prefixes: gin Group chains and chi Route scopes', async () => {
  const g = await analyze('test/fixtures/prefix');
  const names = g.nodes.filter((n) => n.kind === 'endpoint').map((n) => n.name);
  assert.ok(names.includes('GET /v1/users/{}'), names.join());
  assert.ok(names.includes('GET /admin/stats'), names.join());
  assert.ok(names.includes('GET /plain'), names.join()); // outer r is NOT affected by the chi scope
});

test('debug info: unresolved relative imports are flagged, routes keep what was written', async () => {
  const py = await analyze('test/fixtures/py');
  const main = py.nodes.find((n) => n.id === 'file:main.py')!;
  assert.ok(
    main.raw!.imports.find((i) => i.spec === '.' && i.unresolved),
    'from . import nothing_here is unresolved',
  );
  assert.deepEqual(main.raw!.imports.find((i) => i.spec === 'os')?.stdlib, true);
  const pre = await analyze('test/fixtures/prefix');
  const r = pre.nodes.find((n) => n.id === 'file:py/routers/items.py')!.raw!.routes[0];
  assert.equal(r.path, '/v1/items/{}');
  assert.equal(r.written, '/{}'); // before the /v1 + /items prefixes (params already normalized)
});

test('web: HTML class/id usages link to CSS rules (through @import and inside @media)', async () => {
  const g = await analyze('test/fixtures/web');
  assert.ok(has(g, 'uses', 'file:index.html', 'sym:css/site.css#.btn'));
  assert.ok(has(g, 'uses', 'file:index.html', 'sym:css/site.css#.big')); // defined inside @media
  assert.ok(has(g, 'uses', 'file:index.html', 'sym:css/site.css##top')); // id="top" -> #top (symbol name keeps its #)
  assert.ok(!g.edges.some((e) => e.to.endsWith('.unstyled-thing')));
});

/**
 * These tests need files that the fixture's own .gitignore files ignore (generated/, *.log, sub/secret.py). Git ignores them too,
 * so a fresh clone does not contain them: create them here, so the tests work everywhere (they stay untracked).
 */
async function ensureIgnoredFixtureFiles() {
  const { mkdirSync, writeFileSync } = await import('node:fs');
  const dir = 'test/fixtures/ignore';
  mkdirSync(`${dir}/generated`, { recursive: true });
  mkdirSync(`${dir}/sub`, { recursive: true });
  writeFileSync(`${dir}/generated/x.py`, 'def g(): pass\n');
  writeFileSync(`${dir}/debug.log`, 'hi\n');
  writeFileSync(`${dir}/sub/secret.py`, 'x=1\n');
}

test('ignore: root + nested .gitignore, negation, config patterns, minified files', async () => {
  await ensureIgnoredFixtureFiles();
  const g = await analyze('test/fixtures/ignore');
  const ids = new Set(g.nodes.map((n) => n.id));
  assert.ok(ids.has('file:a.py') && ids.has('file:sub/ok.py'));
  assert.ok(!ids.has('file:generated/x.py'), 'dir ignored by root .gitignore');
  assert.ok(!ids.has('dir:generated'));
  assert.ok(!ids.has('file:sub/secret.py'), 'ignored by nested .gitignore');
  assert.ok(!ids.has('file:debug.log') && ids.has('file:keep.log'), '*.log ignored but !keep.log re-included');
  assert.ok(!ids.has('file:skipme/z.py'), 'ignored by codemap.config.json');
  assert.equal(
    g.nodes.find((n) => n.id === 'file:bundle.min.js')?.loc,
    undefined,
    'minified file is listed but not parsed',
  );
  assert.equal(g.nodes.find((n) => n.id === 'file:blob.js')?.loc, undefined, 'very long lines => treated as bundled');
  assert.ok(g.stats!.skippedByGitignore >= 3 && g.stats!.skippedByPatterns >= 1);
});

test('ignore: respectGitignore=false includes ignored files', async () => {
  await ensureIgnoredFixtureFiles();
  const g = await analyze('test/fixtures/ignore', { respectGitignore: false });
  assert.ok(g.nodes.some((n) => n.id === 'file:generated/x.py'));
  assert.ok(!g.nodes.some((n) => n.id === 'file:skipme/z.py'), 'config patterns still apply');
});

test('cache: warm run is identical, and only edited files are re-parsed', async () => {
  const { mkdirSync, writeFileSync, rmSync, utimesSync } = await import('node:fs');
  const dir = 'test/.tmp-cache';
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/a.py`, 'def one(): pass\n');
  writeFileSync(`${dir}/b.py`, 'from a import one\n');
  const cache = new Map();
  const cold = await analyze(dir, { cache });
  assert.equal(cache.size, 2);
  const warm = await analyze(dir, { cache });
  assert.deepEqual(warm, cold, 'cache must not change the result');

  writeFileSync(`${dir}/a.py`, 'def one(): pass\ndef two(): pass\n'); // edit one file
  const t = new Date(Date.now() + 5000);
  utimesSync(`${dir}/a.py`, t, t); // make sure mtime differs
  const after = await analyze(dir, { cache });
  assert.ok(
    after.nodes.some((n) => n.id === 'sym:a.py#two'),
    'edited file was re-parsed',
  );
  assert.ok(
    after.edges.some((e) => e.kind === 'uses' && e.from === 'file:b.py' && e.to === 'sym:a.py#one'),
    'untouched file still linked',
  );
  rmSync(dir, { recursive: true, force: true });
});

test('usage sites: JS/TS and Python record where each imported name is referenced', async () => {
  const g = await analyze('test/fixtures/usage');
  const e = (from: string, to: string) => g.edges.find((x) => x.kind === 'uses' && x.from === from && x.to === to);
  assert.deepEqual(e('file:main.ts', 'sym:lib.ts#helper')!.lines, [3, 6], 'obj.helper is a property, not a use');
  assert.deepEqual(
    e('file:main.ts', 'sym:lib.ts#Widget')!.lines,
    [4],
    'alias W used (twice on one line) as type + constructor',
  );
  assert.deepEqual(e('file:main.ts', 'sym:lib.ts#LIMIT')!.lines, [6]);
  assert.deepEqual(e('file:use.py', 'sym:mod.py#calc')!.lines, [4, 5], 'foo.calc and f(calc=1) are not uses');
  assert.deepEqual(e('file:use.py', 'sym:mod.py#other')!.lines, [5], 'alias o');
  const raw = g.nodes.find((n) => n.id === 'file:main.ts')!.raw!.imports[0];
  assert.deepEqual(raw.usage!.helper, [3, 6]);
});

test('methods: class methods are symbols; module/class member access is exact; typed-variable calls are heuristic', async () => {
  const g = await analyze('test/fixtures/methods');
  const e = (from: string, to: string) => g.edges.find((x) => x.kind === 'uses' && x.from === from && x.to === to);
  // TypeScript
  assert.equal(
    e('file:ts/main.ts', 'sym:ts/lib.ts#helper')?.confidence,
    'exact',
    'lib.helper() through a namespace import',
  );
  assert.deepEqual(e('file:ts/main.ts', 'sym:ts/lib.ts#helper')!.lines, [4], 'line of lib.helper()');
  assert.equal(e('file:ts/main.ts', 'sym:ts/lib.ts#Widget.make')?.confidence, 'exact', 'Widget.make() static');
  assert.equal(
    e('file:ts/main.ts', 'sym:ts/lib.ts#Widget.run')?.confidence,
    'heuristic',
    'w.run() with w = new Widget()',
  );
  assert.deepEqual(e('file:ts/main.ts', 'sym:ts/lib.ts#Widget.run')!.lines, [7, 8], 'w.run() and typed param x.run()');
  assert.ok(!g.nodes.some((n) => n.id.includes('#Widget.constructor') || n.id.includes('secret')));
  // Python
  assert.equal(e('file:py/app.py', 'sym:py/pkg/svc.py#helper')?.confidence, 'exact');
  assert.deepEqual(e('file:py/app.py', 'sym:py/pkg/svc.py#helper')!.lines, [5, 6], 'svc.helper() and ps.helper()');
  assert.equal(e('file:py/app.py', 'sym:py/pkg/svc.py#Service.build')?.confidence, 'exact');
  assert.equal(e('file:py/app.py', 'sym:py/pkg/svc.py#Service.start')?.confidence, 'heuristic');
  assert.deepEqual(
    e('file:py/app.py', 'sym:py/pkg/svc.py#Service.start')!.lines,
    [9],
    'unknown.start() is not resolved',
  );
  assert.ok(!g.nodes.some((n) => n.name.includes('__init__')));
  // Go
  assert.equal(
    e('file:go/main.go', 'sym:go/util/thing.go#Thing.Run')?.confidence,
    'heuristic',
    't := util.Thing{}; t.Run()',
  );
  assert.ok(e('file:go/main.go', 'sym:go/util/thing.go#Thing.Name'), 'typed parameter c *util.Thing');
  assert.ok(e('file:go/main.go', 'sym:go/other.go#Local.Do'), 'same package, different file');
});

test('go: same-package references across files (no import), with shadowing and false-positive guards', async () => {
  const g = await analyze('test/fixtures/gopkg');
  const e = (to: string) => g.edges.find((x) => x.kind === 'uses' && x.from === 'file:a.go' && x.to === to);
  assert.equal(e('sym:b.go#helper')?.confidence, 'exact');
  assert.deepEqual(e('sym:b.go#helper')!.lines, [12]); // the comment (line 3) and the string (line 4) don't count
  assert.equal(e('sym:b.go#Config')?.confidence, 'exact');
  assert.equal(e('sym:b.go#maxRetries')?.confidence, 'exact');
  assert.equal(e('sym:b.go#shadow')?.confidence, 'exact');
  assert.equal(e('sym:b.go#other')?.confidence, 'heuristic', '`other := ...` is also declared locally in a.go');
  assert.equal(e('sym:b.go#Name'), undefined, 'struct-literal key and selector field are not references to func Name');
  assert.equal(e('sym:b.go#Unused'), undefined);
  assert.equal(e('sym:sub/s.go#helper'), undefined, 'different package directory');
  assert.ok(!g.edges.some((x) => x.from === 'file:a_test.go' && x.kind === 'uses'), 'test files are not scanned');
  const imp = g.edges.find((x) => x.kind === 'imports' && x.from === 'file:a.go' && x.to === 'file:b.go');
  assert.ok(imp?.samePkg, 'file-level edge is flagged samePkg so the viewer can filter it');
  assert.ok(g.edges.find((x) => x.kind === 'uses' && x.to === 'sym:b.go#helper')?.samePkg);
});

test('definitions know where they end (functions, classes, methods, types, selectors)', async () => {
  const g = await analyze('test/fixtures/methods');
  const range = (gr: Graph, id: string) => {
    const n = gr.nodes.find((x) => x.id === id);
    assert.ok(n, id);
    return [n.line, n.endLine];
  };
  assert.deepEqual(range(g, 'sym:ts/lib.ts#helper'), [1, 1]);
  assert.deepEqual(range(g, 'sym:ts/lib.ts#Widget'), [2, 7], 'a class spans its whole body');
  assert.deepEqual(range(g, 'sym:ts/lib.ts#Widget.make'), [4, 4]);
  assert.deepEqual(range(g, 'sym:py/pkg/svc.py#Service'), [3, 7]);
  assert.deepEqual(range(g, 'sym:py/pkg/svc.py#Service.start'), [5, 5]);
  assert.deepEqual(range(g, 'sym:go/util/thing.go#Thing.Run'), [5, 5]);
  const web = await analyze('test/fixtures/web');
  const [from, to] = range(web, 'sym:css/site.css#.big');
  assert.ok(to! >= from!, 'a rule inside @media still has a sane range');
});

test('kinds: Go types are told apart (struct / interface / other), and the rest keep their kind', async () => {
  const g = await analyze('test/fixtures/methods');
  const kind = (id: string) => g.nodes.find((n) => n.id === id)?.symKind;
  assert.equal(kind('sym:go/util/thing.go#Thing'), 'struct');
  assert.equal(kind('sym:go/util/thing.go#Namer'), 'interface');
  assert.equal(kind('sym:go/util/thing.go#ID'), 'type');
  assert.equal(kind('sym:go/util/thing.go#Alias'), 'type');
  assert.equal(kind('sym:go/util/thing.go#Thing.Run'), 'method');
  assert.equal(kind('sym:go/util/thing.go#NewThing'), 'function');
  assert.equal(kind('sym:ts/lib.ts#Widget'), 'class');
  assert.equal(kind('sym:py/pkg/svc.py#Service.start'), 'method');
});

test('a variable whose type is written in an annotation is a sure link inside that function only; the same name elsewhere stays a guess', async () => {
  const g = await analyze('test/fixtures/typedparam');
  const e = (from: string, to: string) => g.edges.find((x) => x.kind === 'uses' && x.from === from && x.to === to);
  // Python: `def add(store: NoteStore)` -> store.create() is sure; `def read(store, key)` has no annotation -> store.get() is a guess
  assert.equal(e('file:routes.py', 'sym:store.py#NoteStore.create')?.confidence, 'exact', 'store: NoteStore, in add()');
  assert.deepEqual(e('file:routes.py', 'sym:store.py#NoteStore.create')!.lines, [5]);
  assert.equal(
    e('file:routes.py', 'sym:store.py#NoteStore.get')?.confidence,
    'heuristic',
    'an untyped `store` in read()',
  );
  // TypeScript: `show(w: Widget)` is sure, `other(w)` is a guess
  assert.equal(e('file:ui.ts', 'sym:widget.ts#Widget.render')?.confidence, 'exact', 'w: Widget, in show()');
  assert.equal(e('file:ui.ts', 'sym:widget.ts#Widget.dispose')?.confidence, 'heuristic', 'an untyped `w` in other()');
});

test('api: a call through a client with any name is a call, not a route handled by the client file', async () => {
  const g = await analyze('test/fixtures/clientcalls');
  const ep = (name: string) => g.nodes.find((n) => n.kind === 'endpoint' && n.name === name);
  const handlersOf = (name: string) =>
    g.edges.filter((e) => e.kind === 'handles' && e.from === ep(name)?.id).map((e) => e.to);
  const callersOf = (name: string) =>
    g.edges.filter((e) => e.kind === 'calls' && e.to === ep(name)?.id).map((e) => e.from);
  // the real route is handled by the server, and only by the server
  assert.deepEqual(handlersOf('POST /auth/login'), ['sym:server/app.js#login']);
  assert.deepEqual(callersOf('POST /auth/login'), ['file:web/api-client.ts'], 'authApi.post(url, payload) is a caller');
  // calls with no route behind them: callers only, never handled by the client file
  for (const name of ['PUT /auth/profile', 'POST /auth/note', 'POST /auth/literal']) {
    assert.ok(ep(name), `${name} is found`);
    assert.deepEqual(handlersOf(name), [], `${name} is not handled by the client`);
    assert.deepEqual(callersOf(name), ['file:web/api-client.ts'], `${name} is called by the client`);
    assert.equal(ep(name)!.symKind, 'unmatched');
  }
  // server code written the Express way is still a route (a router with "api" in its name too)
  assert.deepEqual(handlersOf('GET /api/items'), ['sym:server/app.js#listItems']);
  assert.ok(ep('GET /api/inline'), 'an inline handler is a route');
  assert.equal(ep('GET /api/inline')!.symKind, 'route');
});
