// End-to-end UI tests: real server + real (headless) Chromium. Skipped automatically if no Chromium is installed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, execSync } from 'node:child_process';
import type { Server } from 'node:http';
import { cpSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { serve } from '../src/serve.js';
import { reportCaught } from '../src/errors.js';
import { Browser, findChromium } from './helpers/browser.js';

const chromium = findChromium();
const skip = chromium ? false : 'no Chromium found';
let b: Browser;
let calls = '';
let deep = '';
let fan = '';
let api = '';
let prefix = '';
let gopkg = '';
let methods = '';
let ov = '';
let many = '';
let chain = '';
let dead = '';
let docs = '';
let morerows = '';
let manyapi = '';
let subres = '';
const servers: Server[] = [];

const HOME = resolve('test/.tmp-home-ui'); // where the servers keep saved state during these tests (never your real one)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
before(async () => {
  if (skip) return;
  process.env.CODEMAP_HOME = HOME;
  rmSync(HOME, { recursive: true, force: true });
  execSync('npx vite build viewer', { stdio: 'ignore' }); // the server serves viewer/dist
  for (const [dir, set] of [
    ['test/fixtures/api', (u: string) => (api = u)],
    ['test/fixtures/prefix', (u: string) => (prefix = u)],
    ['test/fixtures/gopkg', (u: string) => (gopkg = u)],
    ['test/fixtures/methods', (u: string) => (methods = u)],
    ['test/fixtures/overview', (u: string) => (ov = u)],
    ['test/fixtures/many', (u: string) => (many = u)],
    ['test/fixtures/fan', (u: string) => (fan = u)],
    ['test/fixtures/deep', (u: string) => (deep = u)],
    ['test/fixtures/calls', (u: string) => (calls = u)],
    ['test/fixtures/chain', (u: string) => (chain = u)],
    ['test/fixtures/dead', (u: string) => (dead = u)],
    ['test/fixtures/docs', (u: string) => (docs = u)],
    ['test/fixtures/morerows', (u: string) => (morerows = u)],
    ['test/fixtures/manyapi', (u: string) => (manyapi = u)],
    ['test/fixtures/subres', (u: string) => (subres = u)],
  ] as const) {
    const { server, port } = await serve(dir, 0, {}, true);
    servers.push(server);
    set(`http://127.0.0.1:${port}`);
  }
  b = await Browser.launch(chromium!);
});
after(async () => {
  rmSync('test/.tmp-cap', { recursive: true, force: true });
  await b?.close();
  servers.forEach((s) => s.close());
  delete process.env.CODEMAP_HOME;
  rmSync(HOME, { recursive: true, force: true });
  rmSync('test/.tmp-state-ui', { recursive: true, force: true });
});

/**
 * Load a page with nothing remembered: browser storage and the server's saved state are wiped first. We visit a blank 404 page of
 * the same site (not the app), so nothing can save state in the gap between wiping and loading.
 */
async function fresh(url: string, ready?: string) {
  await b.goto(new URL('/__blank', url).href, 'document.body');
  await b.send('Page.resetNavigationHistory'); // the tab's history is capped at 50 entries; a full one makes Chrome drop our first step (a long test run fills it)
  await b.eval('localStorage.clear()');
  rmSync(HOME, { recursive: true, force: true });
  await b.goto(url, ready);
  await b.waitFor(`document.readyState === 'complete'`); // (Chrome turns a history step made before the load event ends into a replace: wait, like a person would)
}
/** The browser's own Back button (goes to the previous history entry, like a real click; a script's history.back() can be skipped by Chrome). */
const browserBack = async () => {
  const h = await b.send('Page.getNavigationHistory');
  await b.send('Page.navigateToHistoryEntry', { entryId: h.result.entries[h.result.currentIndex - 1].id });
};
const activeTab = () =>
  b.eval<string>(
    `((document.querySelector('nav button.on')?.getAttribute('aria-label') ?? '') + ' ' + (document.querySelector('nav button.on')?.textContent ?? ''))`,
  );
const search = async (q: string) => {
  await b.type('.search input', q);
  await b.waitFor(`document.querySelector('.results .hit')`);
  await b.key('Enter');
};

test('opens on the Tree tab and shows the project (regression: blank page without ?tab=)', { skip }, async () => {
  await fresh(`${api}/`);
  assert.match(await activeTab(), /Tree/);
  assert.ok((await b.eval<number>(`document.querySelectorAll('.tnode').length`)) > 3);
  assert.ok(await b.eval<string>(`document.body.innerText`).then((t) => t.includes('svc')));
});

test('search: a function opens its file in Relations with the row highlighted', { skip }, async () => {
  await fresh(`${api}/`);
  await search('listUsers');
  await b.waitFor(`document.querySelector('.row.flash')`);
  assert.match(await activeTab(), /Relations/);
  assert.match(await b.eval<string>(`document.querySelector('.row.flash').textContent`), /listUsers/);
});

test('search: a folder is revealed and highlighted in the Tree', { skip }, async () => {
  await fresh(`${api}/`);
  await search('gosvc');
  await b.waitFor(`document.querySelector('.tnode.hl')`);
  assert.match(await activeTab(), /Tree/);
  assert.match(await b.eval<string>(`document.querySelector('.tnode.hl').textContent`), /gosvc/);
});

test('search: an endpoint opens the API tab and dims unrelated nodes', { skip }, async () => {
  await fresh(`${api}/`);
  await search('POST /orders');
  await b.waitFor(`document.querySelector('.apinode')`);
  assert.match(await activeTab(), /API/);
  const dimmed = await b.eval<number>(
    `[...document.querySelectorAll('.react-flow__node')].filter(n => n.style.opacity === '0.18').length`,
  );
  assert.ok(dimmed > 5, `expected most nodes dimmed, got ${dimmed}`);
});

test('tree filter: hiding a language removes its files', { skip }, async () => {
  await fresh(`${api}/`);
  const hasPy = `[...document.querySelectorAll('.fname')].some(t => t.textContent.endsWith('.py'))`;
  assert.equal(await b.eval(hasPy), true);
  await b.click('.filters > button');
  await b.click('.chip', 'Python');
  await b.waitFor(`!(${hasPy})`);
  assert.match(await b.eval<string>(`document.querySelector('.filters > button').textContent`), /\(1\)/); // badge shows 1 active filter
});

test('api filter: hiding GET removes GET endpoints', { skip }, async () => {
  await fresh(`${api}/?tab=api`, `document.querySelector('.apinode')`);
  const getBadges = `[...document.querySelectorAll('.apinode .badge')].filter(x => x.textContent === 'GET').length`;
  assert.ok((await b.eval<number>(getBadges)) > 0);
  await b.click('.filters > button');
  await b.click('.chip', 'GET');
  await b.waitFor(`${getBadges} === 0`);
  assert.ok((await b.eval<number>(`document.querySelectorAll('.apinode .badge').length`)) > 0, 'other methods remain');
});

test('relations: debug panel explains the file; third-party filter hides package imports', { skip }, async () => {
  await fresh(`${api}/?file=file:web/client.ts`, `document.querySelector('.card')`);
  assert.equal(
    await b.eval(`[...document.querySelectorAll('.card .open-all')].some(x => x.textContent === 'ⓘ')`),
    false,
    'the ⓘ button is hidden by default',
  );
  await b.click('.filters > button');
  await b.click('.opt', 'Details for debugging');
  await b.click('.filters > button');
  await b.click('.open-all', 'ⓘ');
  await b.waitFor(`document.querySelector('.dbg')`);
  assert.match(await b.eval<string>(`document.querySelector('.dbg').innerText`), /axios/);
  const axiosRow = `[...document.querySelectorAll('.card .pkgs .row .name')].some(x => x.textContent === 'axios')`; // packages live in their own folded list
  assert.equal(
    await b.eval(`document.querySelector('.card .pkgs') === null`),
    true,
    'no Packages list until it is selected in Filters',
  );
  await b.click('.filters > button');
  await b.click('.opt', 'Packages');
  await b.waitFor(`document.querySelector('.card .pkgs .grp-head')`);
  await b.click('.card .pkgs .grp-head');
  await b.waitFor(axiosRow);
  await b.click('.opt', 'Packages');
  await b.waitFor(`!(${axiosRow}) && !document.querySelector('.card .pkgs')`); // the whole list goes away
});

test('relations: "imported by" opens the importing file with an arrow into this box', { skip }, async () => {
  await fresh(`${prefix}/?file=file:py/routers/items.py`, `document.querySelector('.card')`);
  await b.click('.filters > button');
  await b.click('.toggle', 'Used by'); // on by default
  await b.click('.row.user');
  await b.waitFor(
    `document.querySelectorAll('.react-flow__node').length === 2 && document.querySelectorAll('.react-flow__edge').length === 1`,
  );
});

test('PNG export triggers a download named after the project and view', { skip }, async () => {
  await fresh(`${api}/`);
  await b.eval(`HTMLAnchorElement.prototype.click = function () { window.__dl = this.download; }`);
  await b.click('nav button', '📷');
  await b.waitFor(`window.__dl`, 15000);
  assert.match(await b.eval<string>(`window.__dl`), /^codemap-.+-tree\.png$/);
});

test('go same-package references show as rows and can be hidden with the same-package filter', { skip }, async () => {
  await fresh(`${gopkg}/?file=file:a.go`, `document.querySelector('.card')`);
  const hasHelper = `[...document.querySelectorAll('.card .row .name')].some(x => x.textContent.startsWith('helper'))`;
  await b.waitFor(hasHelper); // a.go calls helper() defined in b.go
  assert.match(
    await b.eval<string>(
      `[...document.querySelectorAll('.card .row')].find(r => r.textContent.includes('helper')).title`,
    ),
    /same Go package/,
  );
  await b.click('.filters > button');
  await b.click('.chip', 'same-package');
  await b.waitFor(`!(${hasHelper})`);
});

test(
  'boxes by default: "Used by" is on, "Defined here" is off until you tick it; "Used by" can be switched off',
  { skip },
  async () => {
    await fresh(`${prefix}/?file=file:py/routers/items.py`, `document.querySelector('.card')`);
    const count = (w: string) =>
      `[...document.querySelectorAll('.card .toggle')].filter(t => /${w}/.test(t.textContent)).length`;
    assert.equal(await b.eval(count('Used by')), 1, 'Used by is on from the start');
    assert.equal(await b.eval(count('Defined here')), 0, 'Defined here is off');
    await b.click('.filters > button');
    await b.click('.opt', 'Defined here');
    await b.waitFor(`${count('Defined here')} === 1`);
    await b.click('.opt', 'Used by');
    await b.waitFor(`${count('Used by')} === 0`);
  },
);

test('Defined here lists things in the order they are written in the file (not alphabetically)', { skip }, async () => {
  await fresh(`${methods}/?file=file:ts/lib.ts`, `document.querySelector('.card')`);
  await b.click('.filters > button');
  await b.click('.opt', 'Defined here');
  await b.click('.toggle', 'Defined here');
  await b.waitFor(`document.querySelector('.card .row.def')`);
  // lib.ts: helper (line 1), Widget (2), Widget.make (4), Widget.run (5). Alphabetical would start with "Widget".
  assert.deepEqual(
    await b.eval<string[]>(`[...document.querySelectorAll('.card .row.def .name')].map(x => x.textContent)`),
    ['helper', 'Widget', 'Widget.make', 'Widget.run'],
  );
});

test(
  'boxes list what a file uses as one flat list in file order; "Group by source file" regroups them',
  { skip },
  async () => {
    await fresh(`${gopkg}/?file=file:a.go`, `document.querySelector('.card .row.flatrow')`);
    assert.equal(await b.eval<number>(`document.querySelectorAll('.card .grp-head').length`), 0, 'flat by default');
    const names = await b.eval<string[]>(
      `[...document.querySelectorAll('.card .row.flatrow .name')].map(x => x.textContent.replace('inferred', ''))`,
    );
    assert.deepEqual(names.slice(0, 3), ['helper', 'Config', 'maxRetries'], `file order, got ${names}`); // a.go uses them on lines 12, 13, 14
    assert.match(
      await b.eval<string>(`document.querySelector('.card .sect').textContent`),
      /^Uses \d+ things? from 1 file$/,
    ); // the summary line
    await b.click('.filters > button');
    await b.click('.opt', 'Group by source file');
    await b.waitFor(
      `document.querySelectorAll('.card .grp-head').length >= 1 && !document.querySelector('.card .row.flatrow')`,
    );
  },
);

test(
  'rows stay short: no file name on clickable rows (it is in the tooltip), unless you tick "Which file each one comes from"',
  { skip },
  async () => {
    await fresh(`${gopkg}/?file=file:a.go`, `document.querySelector('.card .row.flatrow')`);
    const first = `document.querySelector('.card .row.flatrow')`;
    assert.equal(await b.eval<string>(`${first}.querySelector('.from').textContent`), ''); // calm by default: no line numbers
    assert.match(await b.eval<string>(`${first}.title`), /^From b\.go/); // where it leads, on hover
    await b.click('.filters > button');
    await b.click('.opt', 'Line numbers');
    await b.waitFor(`/^line \\d+$/.test(${first}.querySelector('.from').textContent)`); // just where it is in this file
    await b.click('.opt', 'Which file each one comes from');
    await b.waitFor(`/b\\.go · line \\d+/.test(${first}.querySelector('.from').textContent)`);
  },
);

test(
  'Line numbers are optional: hidden by default (rows and the "N lines" on top of a box), shown when ticked; the ×N count stays',
  { skip },
  async () => {
    await fresh(`${many}/?file=file:a.py`, `document.querySelector('.card .row.flatrow')`);
    const text = () => b.eval<string>(`document.querySelector('.card').innerText`);
    const before = await text();
    assert.doesNotMatch(before, /\bline \d+/);
    assert.doesNotMatch(before, /\d+ lines/);
    await b.click('.filters > button');
    await b.click('.opt', 'Line numbers');
    await b.waitFor(
      `/\\bline \\d+/.test(document.querySelector('.card').innerText) && /\\d+ lines/.test(document.querySelector('.card').innerText)`,
    );
    await b.click('.opt', 'Line numbers');
    await b.waitFor(
      `!/\\bline \\d+/.test(document.querySelector('.card').innerText) && !/\\d+ lines/.test(document.querySelector('.card').innerText)`,
    );
  },
);

test('Filters saved before Packages became optional (it used to be on) start with it off', { skip }, async () => {
  await fresh(`${fan}/?file=file:pk.py`, `document.querySelector('.card')`);
  await b.eval(
    `fetch('/state', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project: { filters: { showExternal: true } } }) }).then(r => r.status)`,
  );
  await b.goto(`${fan}/?file=file:pk.py`, `document.querySelector('.card')`);
  await b.eval(`new Promise(r => setTimeout(r, 400))`);
  assert.equal(
    await b.eval(`document.querySelector('.card .pkgs') === null`),
    true,
    'the old "on" is not carried over',
  );
  await b.click('.filters > button');
  await b.click('.opt', 'Packages'); // and choosing it again sticks across a reload
  await b.waitFor(`document.querySelector('.card .pkgs')`);
  await b.eval(`new Promise(r => setTimeout(r, 600))`); // (saved a moment after the click)
  await b.goto(`${fan}/?file=file:pk.py`, `document.querySelector('.card')`);
  await b.waitFor(`document.querySelector('.card .pkgs')`);
});

test(
  'Packages: one folded list per box, one row per package with its names and a </> that shows where this file uses it',
  { skip },
  async () => {
    await fresh(`${fan}/?file=file:pk.py`, `document.querySelector('.card')`);
    const rows = `document.querySelectorAll('.card .pkgs .grp-rows .row')`;
    assert.equal(
      await b.eval(`document.querySelector('.card .pkgs') === null`),
      true,
      'hidden until Packages is ticked in Filters',
    );
    await b.click('.filters > button');
    await b.click('.opt', 'Packages');
    await b.click('.filters > button');
    assert.equal(
      await b.eval(`document.querySelectorAll('.card .row.flatrow').length`),
      0,
      'nothing from the project here, so no main-list rows',
    );
    assert.match(await b.eval<string>(`document.querySelector('.card .pkgs .grp-head').innerText`), /Packages\s*1/); // fastapi (os is built-in: hidden until ticked)
    assert.equal(await b.eval(`${rows}.length`), 0, 'folded by default');
    await b.click('.card .pkgs .grp-head');
    await b.waitFor(`${rows}.length === 1`);
    assert.match(await b.eval<string>(`${rows}[0].innerText`), /fastapi[\s\S]*3 names/);
    await b.click('.card .pkgs .pkgrow'); // click the row: the full list of names
    await b.waitFor(`document.querySelector('.card .pkgnames')`);
    assert.deepEqual(await b.eval(`[...document.querySelectorAll('.card .pkgnames .pn')].map(x => x.textContent)`), [
      'FastAPI',
      'Response',
      'UploadFile',
    ]);
    await b.click('.card .pkgs .codebtn'); // </>: where THIS file uses it
    await b.waitFor(`document.querySelector('.drawer .ln.focus')`);
    const drawer = await b.eval<string>(`document.querySelector('.drawer').innerText`);
    assert.match(drawer, /fastapi/);
    assert.match(drawer, /Where it's used/);
    assert.doesNotMatch(drawer, /What it does/, 'a package has no source in the project to show');
  },
);

test('boxes can be closed one by one, and "Clear all" empties the canvas', { skip }, async () => {
  await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.card')`);
  await b.click('.open-all', 'open all'); // main.py + the two files it uses
  const nodes = `document.querySelectorAll('.react-flow__node').length`;
  await b.waitFor(`${nodes} === 3`);
  const before = await b.eval<number>(nodes);
  await b.click('.card .open-all.close'); // ✕ on the first box
  await b.waitFor(`${nodes} === ${before - 1}`);
  await b.click('.clear-all');
  await b.waitFor(`${nodes} === 0 && document.querySelector('.msg')`);
  assert.match(await b.eval<string>(`document.querySelector('.msg').innerText`), /All clear/);
  assert.equal(
    await b.eval(`!!document.querySelector('.clear-all')`),
    false,
    'button hides when there is nothing to clear',
  );
});

test(
  'Tidy up leaves every box clear of the top bar and the action strip (it zooms out a little to make room)',
  { skip },
  async () => {
    await fresh(`${fan}/?file=file:hub.py`, `document.querySelector('.card')`); // a file that uses 15 others: lots of boxes
    await b.click('.open-all', 'open all');
    await b.waitFor(`document.querySelector('.ask-top')`);
    await b.click('.ask-top');
    await b.waitFor(`document.querySelectorAll('.react-flow__node').length >= 12`);
    await b.eval(`new Promise(r => setTimeout(r, 900))`);
    await realClick(`document.querySelector('.tidy')`);
    await b.waitFor(`document.querySelector('.react-flow.tidying') === null`, 4000);
    await b.eval(`new Promise(r => setTimeout(r, 700))`); // the camera glide
    const m = await b.eval<{
      top: number;
      left: number;
      barBottom: number;
      stripRight: number;
      bottom: number;
      right: number;
      h: number;
      w: number;
    }>(`(() => {
    const rs = [...document.querySelectorAll('.react-flow__node')].map(n => n.getBoundingClientRect()), f = document.querySelector('.react-flow').getBoundingClientRect();
    return { top: Math.min(...rs.map(r => r.top)), left: Math.min(...rs.map(r => r.left)), bottom: Math.max(...rs.map(r => r.bottom)), right: Math.max(...rs.map(r => r.right)),
      barBottom: document.querySelector('.canvas-bar').getBoundingClientRect().bottom, stripRight: document.querySelector('.vtools').getBoundingClientRect().right, h: f.bottom, w: f.right };
  })()`);
    assert.ok(m.top >= m.barBottom - 1, `boxes start at ${m.top}, under the top bar (${m.barBottom})`);
    assert.ok(m.left >= m.stripRight - 1, `boxes start at ${m.left}, under the action strip (${m.stripRight})`);
    assert.ok(m.bottom <= m.h && m.right <= m.w, 'and nothing is cut off at the other edges');
  },
);

test(
  'Tidy up lines boxes into columns without overlap, even after they were dragged on top of each other',
  { skip },
  async () => {
    await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.card')`);
    await b.click('.open-all', 'open all');
    const nodes = `document.querySelectorAll('.react-flow__node').length`;
    await b.waitFor(`${nodes} === 3`);
    const rectsJs = `[...document.querySelectorAll('.react-flow__node')].map(n => { const r = n.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })`;
    type R = { x: number; y: number; w: number; h: number };
    const overlaps = (rs: R[]) =>
      rs.some((a, i) =>
        rs
          .slice(i + 1)
          .some((c) => a.x < c.x + c.w - 1 && c.x < a.x + a.w - 1 && a.y < c.y + c.h - 1 && c.y < a.y + a.h - 1),
      );
    await b.waitFor(
      `(() => { const rs = ${rectsJs}; return !rs.some((a, i) => rs.slice(i + 1).some(c => a.x < c.x + c.w - 1 && c.x < a.x + a.w - 1 && a.y < c.y + c.h - 1 && c.y < a.y + a.h - 1)); })()`,
      4000,
    ); // the canvas makes room by itself
    await b.eval(`new Promise(r => setTimeout(r, 900))`); // let the layout settle before we grab a header
    assert.equal(overlaps(await b.eval<R[]>(rectsJs)), false, 'neat before we mess it up');

    // really drag box #2's header onto box #1's header (React Flow's own drag handling moves the box)
    const head = (i: number) =>
      b.eval<{ x: number; y: number }>(
        `(() => { const r = document.querySelectorAll('.react-flow__node')[${i}].querySelector('.card-head').getBoundingClientRect(); return { x: r.x + 120, y: r.y + r.height / 2 }; })()`,
      ); // title area (the far-left edge of a header can sit under an arrow's click area)
    const from = await head(1),
      to = await head(0);
    await b.drag(from.x, from.y, to.x + 30, to.y + 20);
    assert.equal(overlaps(await b.eval<R[]>(rectsJs)), true, 'the drag put two boxes on top of each other');

    await b.click('.tidy');
    await b.waitFor(`document.querySelector('.react-flow.tidying') === null`, 4000); // slide animation finished
    const after = await b.eval<R[]>(rectsJs);
    assert.equal(after.length, 3);
    assert.equal(overlaps(after), false, `still overlapping: ${JSON.stringify(after)}`);
    assert.ok(new Set(after.map((r) => Math.round(r.x))).size >= 2, 'at least two columns');
  },
);

test('Dragging a box toward the edge never scrolls the canvas away by itself', { skip }, async () => {
  await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.card')`);
  await b.click('.open-all', 'open all');
  await b.waitFor(`document.querySelectorAll('.react-flow__node').length === 3`);
  await b.eval(`new Promise(r => setTimeout(r, 1000))`);
  const view = () => b.eval<string>(`document.querySelector('.react-flow__viewport').style.transform`);
  const before = await view();
  const r = await b.eval<{ x: number; y: number }>(
    `(() => { const r = document.querySelectorAll('.react-flow__node')[1].querySelector('.card-head').getBoundingClientRect(); return { x: r.x + 120, y: r.y + r.height / 2 }; })()`,
  );
  await b.drag(r.x, r.y, r.x + 10, r.y - 600); // drag well past the top edge of the canvas
  await b.eval(`new Promise(r => setTimeout(r, 800))`);
  assert.equal(await view(), before, 'the camera stayed where it was');
  assert.equal(await b.eval(`document.querySelectorAll('.react-flow__node').length`), 3, 'all boxes still there');
});

const treeNames = () =>
  b.eval<string[]>(
    `[...document.querySelectorAll('.tnode text.dirname, .tnode text.fname')].map(t => t.textContent.replace(/ \\(\\d+\\)$/, ''))`,
  );
const pinFolder = (name: string) =>
  b.eval<boolean>(
    `(() => { const g = [...document.querySelectorAll('.tnode')].find(n => (n.querySelector('text.dirname')?.textContent ?? '').replace(/ \\(\\d+\\)$/, '') === ${JSON.stringify(name)}); const p = g && g.querySelector('.tpin'); if (!p) return false; p.dispatchEvent(new MouseEvent('click', { bubbles: true })); return true; })()`,
  );
const chips = () => b.eval<string[]>(`[...document.querySelectorAll('.tb-chip.on .tb-name')].map(x => x.textContent)`);

test(
  'Pinned folders: the Tree shows only them, side by side; Back, All and the Level buttons work',
  { skip },
  async () => {
    await fresh(`${ov}/?tab=tree`, `document.querySelector('.tnode')`);
    assert.equal(
      await b.eval(
        `document.querySelector('.tb-chip') === null && document.querySelector('[aria-label="Back"]') === null`,
      ),
      true,
      'nothing pinned: no chips, no Back',
    );
    assert.ok((await treeNames()).includes('svc'), 'the whole project to begin with');
    assert.equal(await pinFolder('js'), true);
    await b.waitFor(`!document.querySelector('.tnode text.dirname')?.textContent.startsWith('svc')`);
    let names = await treeNames();
    assert.ok(names.includes('js') && names.includes('app.js'), 'the pinned folder and its files: ' + names);
    assert.ok(!names.includes('svc') && !names.includes('docs'), 'nothing else: ' + names);
    assert.deepEqual(await chips(), ['js']);
    // ＋ : the whole project shows so a second folder can be pinned; Done goes back to the pinned view
    await b.click('[aria-label="Add a folder"]');
    await b.waitFor(`[...document.querySelectorAll('.tnode text.dirname')].some(t => t.textContent.startsWith('svc'))`);
    assert.equal(await pinFolder('svc'), true);
    await b.waitFor(`document.querySelectorAll('.tb-chip.on').length === 2`);
    await b.click('.tb-btn', 'Done');
    await b.waitFor(
      `![...document.querySelectorAll('.tnode text.dirname')].some(t => t.textContent.startsWith('docs'))`,
    );
    names = await treeNames();
    assert.ok(
      names.includes('js') && names.includes('svc') && names.includes('main.py') && !names.includes('docs'),
      'both pinned folders side by side: ' + names,
    );
    assert.deepEqual(await chips(), ['js', 'svc']);
    // Back undoes the last pin change, the chip's ✕ unpins, All shows everything again
    await b.click('[aria-label="Back"]');
    await b.waitFor(`document.querySelectorAll('.tb-chip.on').length === 1`);
    await b.click('[aria-label="Unpin"]');
    await b.waitFor(`document.querySelector('.tb-chip.on') === null`);
    assert.ok((await treeNames()).includes('docs'), 'unpinning the last folder shows the whole project');
    // Level buttons: 1 = just the top folders, All = everything
    await b.click('.tb-levels .tb-btn', '1');
    await b.waitFor(`![...document.querySelectorAll('.tnode text.fname')].some(t => t.textContent === 'app.js')`);
    await b.click('.tb-levels .tb-btn', 'All');
    await b.waitFor(`[...document.querySelectorAll('.tnode text.fname')].some(t => t.textContent === 'main.go')`);
  },
);

test('The Tree toolbar never sits on top of the Back arrow', { skip }, async () => {
  await fresh(`${ov}/?file=file:js/app.js`, `document.querySelector('.card')`);
  await b.eval(`document.querySelector('nav button[aria-label="Tree"]').click()`);
  await b.waitFor(`document.querySelector('.tnode') && document.querySelector('.floating-back')`);
  assert.equal(await pinFolder('js'), true);
  await b.waitFor(`document.querySelector('.tb-chip.on')`);
  const clash = await b.eval<boolean>(
    `(() => { const a = document.querySelector('.floating-back').getBoundingClientRect(); return [...document.querySelectorAll('.tbar button, .tbar .tb-chip, .tbar .tb-lab')].some(e => { const r = e.getBoundingClientRect(); return r.left < a.right && r.right > a.left && r.top < a.bottom && r.bottom > a.top; }); })()`,
  );
  assert.equal(clash, false, 'Back arrow and toolbar do not overlap');
});

test(
  'Pinned folders are remembered after a reload, and Back from a pinned folder returns to the whole project',
  { skip },
  async () => {
    await fresh(`${ov}/?tab=tree`, `document.querySelector('.tnode')`);
    assert.equal(await pinFolder('svc'), true);
    await b.waitFor(`document.querySelector('.tb-chip.on')`);
    await b.eval(`new Promise(r => setTimeout(r, 700))`); // (the page saves a moment after a change)
    await b.send('Page.reload', {});
    await b.waitFor(`document.querySelector('.tnode')`);
    assert.deepEqual(await chips(), ['svc'], 'still pinned');
    await b.click('[aria-label="Back"]');
    await b.waitFor(`document.querySelector('.tb-chip.on') === null`);
    assert.ok((await treeNames()).includes('docs'));
  },
);

test(
  'A big project (hundreds of files) starts with only its top folders showing; a broad search stays calm',
  { skip },
  async () => {
    const { mkdtempSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const big = mkdtempSync(`${tmpdir()}/cm-big-`);
    for (let d = 0; d < 130; d++) {
      mkdirSync(`${big}/d${String(d).padStart(3, '0')}`);
      for (let k = 0; k < 4; k++) writeFileSync(`${big}/d${String(d).padStart(3, '0')}/f${k}.py`, `x${k} = ${k}\n`);
    }
    const { server, port } = await serve(big, 0, {}, true);
    servers.push(server);
    try {
      await fresh(`http://127.0.0.1:${port}/?tab=tree`, `document.querySelector('.tnode')`);
      assert.equal(
        await b.eval(`document.querySelectorAll('.tnode text.fname').length`),
        0,
        'no files drawn to begin with',
      );
      assert.ok((await treeNames()).length >= 131, 'but all the top folders are there');
      await b.click('.filters > button');
      await b.type('.filters .panel input', '.py');
      await b.waitFor(`document.querySelector('.tree .count')`);
      assert.match(
        await b.eval<string>(`document.querySelector('.tree .count').textContent`),
        /first 120 folders opened/,
      );
      assert.ok(
        (await b.eval<number>(`document.querySelectorAll('.tnode').length`)) < 700,
        'not every folder opens at once',
      );
    } finally {
      rmSync(big, { recursive: true, force: true });
    }
  },
);

test('Test files are hidden in the Tree until Test files is ticked in Filters', { skip }, async () => {
  await fresh(`${gopkg}/`, `document.querySelector('.tnode')`);
  const has = (name: string) =>
    b.eval<boolean>(`[...document.querySelectorAll('.tnode')].some(n => n.textContent.includes('${name}'))`);
  assert.equal(await has('a.go'), true, 'normal files are shown');
  assert.equal(await has('a_test.go'), false, 'test files are hidden by default');
  assert.equal(
    await b.eval(`document.querySelector('.filters > button').textContent.trim()`),
    '⚙ Filters',
    'hiding tests is the default, so it is not counted',
  );
  await b.click('.filters > button');
  await b.click('.filters label.opt', 'Test files');
  await b.waitFor(`[...document.querySelectorAll('.tnode')].some(n => n.textContent.includes('a_test.go'))`);
  await b.waitFor(`/Filters \\(1\\)/.test(document.querySelector('.filters > button').textContent)`);
});

test(
  'There is no colour button and no Text size choice: files always have their own colours and the text size is the bigger one',
  { skip },
  async () => {
    await fresh(`${prefix}/`, `document.querySelector('.tnode')`);
    assert.equal(
      await b.eval(`document.querySelector('nav .density-btn, nav .colour-btn') === null`),
      true,
      'no size or colour button in the top bar',
    );
    assert.equal(await b.eval(`document.documentElement.dataset.density`), undefined, 'no size switch left');
    await b.click('.filters > button');
    await b.waitFor(`document.querySelector('.panel')`);
    assert.doesNotMatch(await b.eval<string>(`document.querySelector('.panel').innerText`), /Text size|Cozy|Compact/);
    await b.click('.filters > button');
    assert.equal(
      await b.eval(`document.querySelector('nav button[title="Sync latest code"]') !== null`),
      true,
      'the sync button says Sync latest code',
    );
  },
);

test(
  'Reset puts every Relations option back (checkboxes and chips), and the Filters count includes them',
  { skip },
  async () => {
    await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.card')`);
    await b.click('.filters > button');
    for (const label of [
      'Defined here',
      'Used by',
      'Which file each one comes from',
      'Group by source file',
      'Built-in libraries',
      'Packages',
    ])
      await b.click('.opt', label);
    await b.click('.chip', 'same-package');
    await b.waitFor(`/Filters \\(7\\)/.test(document.querySelector('.filters > button').textContent)`); // six boxes ticked + one chip off
    await b.click('.reset');
    await b.waitFor(`document.querySelector('.filters > button').textContent.trim() === '⚙ Filters'`);
    assert.deepEqual(
      await b.eval(
        `[...document.querySelectorAll('.panel .opt input:checked')].map(x => x.closest('.opt').textContent.trim())`,
      ),
      ['Used by (which files use this one)'],
      'every checkbox is back to its start: only "Used by" is on',
    );
    const on = await b.eval<string[]>(`[...document.querySelectorAll('.panel .chip.on')].map(x => x.textContent)`);
    assert.ok(
      on.some((x) => /same-package/.test(x)),
      `the chip is back on: ${on}`,
    );
    assert.equal(await b.eval(`document.querySelector('.reset') === null`), true, 'nothing left to reset');
  },
);

test(
  'Opening or closing a folder in the Tree refits the whole tree on screen (it no longer runs off the bottom)',
  { skip },
  async () => {
    await fresh(`${deep}/?tab=tree`, `document.querySelector('.tnode')`);
    await b.eval(`new Promise(r => setTimeout(r, 400))`);
    const nodes = `document.querySelectorAll('.tree .tnode').length`;
    const inView = () =>
      b.eval<{ ok: boolean; worst: string }>(`(() => {
    const box = document.querySelector('.tree').getBoundingClientRect();
    const rs = [...document.querySelectorAll('.tree .tnode')].map(n => n.getBoundingClientRect());
    const out = rs.filter(r => r.top < box.top - 1 || r.bottom > box.bottom + 1 || r.left < box.left - 1 || r.right > box.right + 1);
    return { ok: out.length === 0, worst: out.length + ' of ' + rs.length + ' outside; box ' + Math.round(box.top) + '-' + Math.round(box.bottom) };
  })()`);
    assert.equal((await inView()).ok, true, 'everything fits to begin with');
    const before = await b.eval<number>(nodes);
    await b.clickSvg('.tnode', 'sub'); // a folder with 20 files: the tree gets much taller
    await b.waitFor(`${nodes} >= ${before + 20}`);
    await b.eval(`new Promise(r => setTimeout(r, 900))`); // the glide finishes
    const open = await inView();
    assert.equal(open.ok, true, `after opening, the whole tree is on screen: ${open.worst}`);
    await b.clickSvg('.tnode', 'sub'); // close it again
    await b.waitFor(`${nodes} === ${before}`);
    await b.eval(`new Promise(r => setTimeout(r, 900))`);
    const closed = await inView();
    assert.equal(closed.ok, true, `and after closing: ${closed.worst}`);
  },
);

// ---------- folders in Relations ----------
const hoverMini = async (name: string) => {
  const p = await b.eval<{ x: number; y: number }>(
    `(() => { const e = [...document.querySelectorAll('.mini')].find(m => m.textContent.trim() === ${JSON.stringify(name)}); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
  );
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y });
};
const unhover = () => b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 700 });
const edgeCount = `document.querySelectorAll('.react-flow__edge').length`;
const minis = `document.querySelectorAll('.mini').length`;
/** A real mouse click on the element an expression finds. It first checks the mouse can reach it (a box with pointer events switched off would pass a script click but not a person's). */
const realClick = async (find: string) => {
  const probe = () =>
    b.eval<{ x: number; y: number; hit: boolean } | null>(
      `(() => { const e = ${find}; if (!e) return null; e.scrollIntoView({ block: "nearest" }); const r = e.getBoundingClientRect(); const x = r.x + r.width / 2, y = r.y + r.height / 2; const top = document.elementFromPoint(x, y); return { x, y, hit: !!top && (top === e || e.contains(top)) }; })()`,
    );
  let p = await probe();
  for (let i = 0; i < 15 && p; i++) {
    // wait until it holds still (the camera may be gliding), like a person would
    await sleep(120);
    const q = await probe();
    const still = q && Math.abs(q.x - p.x) < 0.5 && Math.abs(q.y - p.y) < 0.5;
    p = q;
    if (still) break;
  }
  assert.ok(p, `nothing to click: ${find}`);
  assert.equal(
    p!.hit,
    true,
    `a real mouse can reach it: ${find} (covered by: ${await b.eval(`(() => { const e = document.elementFromPoint(${p!.x}, ${p!.y}); return e ? e.tagName + '.' + e.className : 'nothing'; })()`)})`,
  );
  for (const type of ['mousePressed', 'mouseReleased'])
    await b.send('Input.dispatchMouseEvent', { type, x: p!.x, y: p!.y, button: 'left', clickCount: 1 });
};
const clickChip = (name: string) =>
  realClick(
    `[...document.querySelectorAll('.fchip')].find(c => c.querySelector('.mname').textContent === ${JSON.stringify(name)})`,
  );
const panelBtn = (title: string, panel = 0) =>
  `[...document.querySelectorAll('.fpanel')][${panel}].querySelector('.fbtn[title^="${title}"]')`;

test(
  'Folders in Relations: the project root is one panel; click a folder chip to open it, a closed folder holds its files, closing it closes what was inside',
  { skip },
  async () => {
    await fresh(`${deep}/?file=dir:.`, `document.querySelector('.fpanel')`);
    assert.equal(await b.eval(`document.querySelectorAll('.fpanel').length`), 1);
    assert.match(await b.eval<string>(`document.querySelector('.fpanel').innerText`), /deep[\s\S]*29 files/);
    assert.deepEqual(await b.eval(`[...document.querySelectorAll('.fchip .mname')].map(x => x.textContent)`), [
      'a',
      'b',
      'c',
    ]);
    assert.equal(await b.eval(minis), 0, 'the root has no files of its own');
    await clickChip('a');
    await b.waitFor(`${minis} === 3 && document.querySelectorAll('.fpanel').length === 2`);
    assert.deepEqual(await b.eval(`[...document.querySelectorAll('.fchip .mname')].map(x => x.textContent).sort()`), [
      'b',
      'c',
      'sub',
    ]);
    await clickChip('sub');
    await b.waitFor(`${minis} === 23`); // 3 + the 20 in a/sub
    assert.match(
      await b.eval<string>(`document.querySelector('.prog .num').textContent`),
      /^0 \/ 29$/,
      'looking at small boxes is not exploring: the progress did not move',
    );
    await b.eval(`new Promise(r => setTimeout(r, 300))`); // (undo groups changes made within a split second, like "open all")
    await realClick(
      `[...document.querySelectorAll('.fpanel')].find(p => p.querySelector('.fname').textContent === 'a').querySelector('.fbtn[title="Close this folder"]')`,
    );
    await b.waitFor(`${minis} === 0 && document.querySelectorAll('.fpanel').length === 1`); // a and a/sub both closed
    await b.click('.canvas-tools .undo');
    await b.waitFor(`${minis} === 23`); // one undo brings both back
  },
);

test(
  'Folders: nothing is highlighted until you point at a file; then what it uses / is used by is ringed (no lines), only while you do',
  { skip },
  async () => {
    await fresh(`${prefix}/?file=dir:py`, `document.querySelector('.mini')`);
    await b.eval(`new Promise(r => setTimeout(r, 600))`);
    const rings = `document.querySelectorAll('.mini.rel-uses, .mini.rel-usedBy, .mini.rel-both, .fchip.rel-uses, .fchip.rel-usedBy, .fchip.rel-both, .fpanel.rel-uses, .fpanel.rel-usedBy, .fpanel.rel-both').length`;
    assert.equal(await b.eval(rings), 0, 'calm by default');
    assert.equal(await b.eval(`!!document.querySelector('.map-legend')`), false);
    await hoverMini('main.py');
    await b.waitFor(`${rings} >= 1`);
    assert.equal(await b.eval(edgeCount), 0, 'no lines on the Map');
    assert.equal(
      await b.eval(`[...document.querySelectorAll('.mini')].every(n => getComputedStyle(n).opacity === '1')`),
      true,
      'no file box dims while you point at one (that made the page flicker)',
    );
    assert.match(
      await b.eval<string>(`document.querySelector('.map-legend').innerText`),
      /uses[\s\S]*used by[\s\S]*both/,
    );
    await unhover();
    await b.waitFor(`${rings} === 0`);
  },
);

test(
  'Clear all (🧹) works on the page you are on: Files clears the full boxes only, the Map clears everything, and Undo brings it back',
  { skip },
  async () => {
    await fresh(`${deep}/?file=dir:a`, `document.querySelector('.mini')`);
    const fileNodes = `document.querySelectorAll('.react-flow__node-file').length`;
    await realClick(panelBtn('Open this folder'));
    await b.waitFor(`${fileNodes} === 3`);
    await b.eval(`new Promise(r => setTimeout(r, 900))`);
    await b.click('.clear-all'); // on the Files page
    await b.waitFor(`${fileNodes} === 0 && document.querySelector('.page-empty')`);
    await b.click('.pageswitch button', 'Map');
    await b.waitFor(`${minis} === 3`); // the Map is untouched
    await clickChip('sub');
    await b.waitFor(`document.querySelectorAll('.fpanel').length === 2`);
    await b.eval(`new Promise(r => setTimeout(r, 300))`);
    await b.click('.clear-all'); // on the Map: everything goes
    await b.waitFor(`document.querySelectorAll('.fpanel').length === 0 && ${minis} === 0`);
    assert.equal(
      await b.eval(`document.querySelectorAll('.react-flow__node').length`),
      0,
      'nothing is left on the canvas',
    );
    await b.waitFor(`document.querySelector('.msg .undo')`); // the way back is on screen
    await b.click('.msg .undo');
    await b.waitFor(`document.querySelectorAll('.fpanel').length === 2`); // both folder panels are back
  },
);

test('The code panel can be dragged wider (or widened with one click), and put back', { skip }, async () => {
  await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.card')`);
  await b.click('.card .codebtn-head');
  await b.waitFor(`document.querySelector('.drawer .ln')`);
  await b.eval(`new Promise(r => setTimeout(r, 400))`); // (it slides in first)
  const width = () => b.eval<number>(`Math.round(document.querySelector('.drawer').getBoundingClientRect().width)`);
  const w0 = await width();
  const grip = await b.eval<{ x: number; y: number }>(
    `(() => { const r = document.querySelector('.drawer-grip').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`,
  );
  await b.drag(grip.x, grip.y, grip.x - 200, grip.y);
  const w1 = await width();
  assert.ok(w1 > w0 + 150, `dragging the edge left makes it wider (${w0} -> ${w1})`);
  assert.equal(
    await b.eval(`getComputedStyle(document.documentElement).getPropertyValue('--drawer-w').trim()`),
    `${w1}px`,
    'the buttons next to it move out of its way',
  );
  assert.equal(
    await b.eval(`document.querySelector('.drawer-wide').getAttribute('aria-label')`),
    'Narrow the code panel',
    'once it has been resized the button puts the usual width back',
  );
  await b.click('.drawer-wide');
  await b.waitFor(
    `document.querySelector('.drawer-wide').getAttribute('aria-label') === 'Fit the code panel to the code'`,
  );
  assert.equal(await width(), w0, 'the usual width is back');
  await b.click('.drawer-wide'); // now it fits the panel to the code
  await b.waitFor(`document.documentElement.style.getPropertyValue('--drawer-w') !== ''`);
  assert.ok((await width()) > w0, 'fit gives the code more room');
  await b.eval(`document.querySelector('.drawer-grip').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
  await b.waitFor(`document.documentElement.style.getPropertyValue('--drawer-w') === ''`);
  assert.equal(await width(), w0, 'double-clicking the edge puts it back');
});

test(
  'A </> button on every box opens the whole file in the code drawer (and says so when the file is longer than the drawer shows)',
  { skip },
  async () => {
    await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.card')`);
    await b.click('.card .codebtn-head');
    await b.waitFor(`document.querySelector('.drawer .ln')`);
    assert.match(await b.eval<string>(`document.querySelector('.drawer header').innerText`), /main\.py/);
    assert.match(await b.eval<string>(`document.querySelector('.drawer .dbody h4').innerText`), /The file/);
    assert.equal(
      await b.eval(`document.querySelector('.drawer .code-note') === null`),
      true,
      'a short file is shown in full, no note',
    );
    rmSync('test/.tmp-cap', { recursive: true, force: true });
    mkdirSync('test/.tmp-cap/long', { recursive: true });
    writeFileSync('test/.tmp-cap/long/big.py', Array.from({ length: 450 }, (_, i) => `v${i} = ${i}`).join('\n') + '\n');
    const { server, port } = await serve('test/.tmp-cap/long', 0, {}, true);
    servers.push(server);
    await fresh(`http://127.0.0.1:${port}/?file=file:big.py`, `document.querySelector('.card')`);
    await b.click('.card .codebtn-head');
    await b.waitFor(`document.querySelectorAll('.drawer .ln').length === 450`);
    assert.equal(
      await b.eval(`document.querySelector('.drawer .code-note') === null`),
      true,
      'no "first 400 lines" cut any more: the whole file is there',
    );
    assert.match(
      await b.eval<string>(`document.querySelector('.drawer .dbody h4').innerText`),
      /the whole file, 450 lines/,
    );
  },
);

test(
  'Code drawer: a file over the size limit says it is too big to show here (with its size and the way out), not a vague "couldn\'t read"',
  { skip },
  async () => {
    rmSync('test/.tmp-cap', { recursive: true, force: true });
    mkdirSync('test/.tmp-cap/toobig', { recursive: true });
    writeFileSync('test/.tmp-cap/toobig/f.py', 'x = 1\n');
    const { server, port } = await serve('test/.tmp-cap/toobig', 0, { maxFileKB: 20 }, true);
    servers.push(server);
    await fresh(`http://127.0.0.1:${port}/?file=file:f.py`, `document.querySelector('.card')`);
    writeFileSync('test/.tmp-cap/toobig/f.py', 'x = 1\n'.repeat(8000)); // it grows past the limit after CodeMap has read it
    await realClick(`document.querySelector('.card .codebtn-head')`);
    await b.waitFor(`document.querySelector('.drawer .code-problem')`);
    const text = await b.eval<string>(`document.querySelector('.drawer .code-problem').innerText`);
    assert.match(text, /This file is 47 KB, too big to show here \(files up to 20 KB are shown in full\)/);
    assert.match(text, /Open it in your editor/);
    assert.match(text, /--max-file-kb/);
    assert.equal(/press the Sync/.test(text), false, 'not the misleading "moved or renamed" message');
    assert.match(
      await b.eval<string>(`document.querySelector('.drawer .code-problem a').href`),
      /^vscode:\/\/file\/.*f\.py$/,
    );
  },
);

test(
  'Code drawer: a long file is read in full and drawn lazily; the whole file is reachable, the function you asked about is marked and in view',
  { skip },
  async () => {
    rmSync('test/.tmp-cap', { recursive: true, force: true });
    mkdirSync('test/.tmp-cap/huge', { recursive: true });
    const lines: string[] = [];
    for (let i = 0; i < 3000; i++)
      lines.push(
        i === 1500 ? 'def target(x):' : i === 1501 || i === 1502 ? `    return x + ${i}` : `# filler line ${i}`,
      );
    writeFileSync('test/.tmp-cap/huge/big.py', lines.join('\n') + '\n');
    const { server, port } = await serve('test/.tmp-cap/huge', 0, {}, true);
    servers.push(server);
    await fresh(`http://127.0.0.1:${port}/?file=file:big.py`, `document.querySelector('.card')`);
    // 1. a function: just it first, then "Show the whole file" reads everything
    await b.click('.filters > button');
    await b.click('.opt', 'Defined here');
    await b.click('.filters > button'); // (a function nothing uses is listed under "Defined here")
    await b.eval(`document.querySelectorAll('.card .toggle').forEach(e => e.click()); 0`);
    await b.waitFor(`document.querySelector('.card .row.def .codebtn')`);
    await realClick(`document.querySelector('.card .row.def .codebtn')`);
    await b.waitFor(`document.querySelector('.drawer .dactions')`);
    assert.ok(
      (await b.eval<number>(`document.querySelectorAll('.drawer .ln').length`)) < 10,
      'a function shows only its own lines',
    );
    await realClick(
      `[...document.querySelectorAll('.drawer footer .chip-link')].find(x => /whole file/.test(x.textContent))`,
    );
    await b.waitFor(`document.querySelector('.drawer .code.virtual')`);
    assert.match(
      await b.eval<string>(`document.querySelector('.drawer .dbody h4').innerText`),
      /the whole file, 3,000 lines/,
    );
    assert.ok(
      (await b.eval<number>(`document.querySelectorAll('.drawer .ln').length`)) < 300,
      'only the lines on screen are drawn',
    );
    assert.equal(
      await b.eval(`document.querySelector('.drawer .ln.mark .no') !== null`),
      true,
      'the function is marked',
    );
    const first = await b.eval<number>(`Number(document.querySelector('.drawer .code.virtual .ln .no').textContent)`);
    assert.ok(first > 1400 && first < 1510, `it opens at the function, not at the top (first drawn line ${first})`);
    // 2. scroll to the very end: the last line is there; and to the top: line 1
    await b.eval(
      `(() => { const c = document.querySelector('.drawer .code.virtual'); c.scrollTop = c.scrollHeight; })()`,
    );
    await b.waitFor(`[...document.querySelectorAll('.drawer .ln .no')].some(x => x.textContent === '3000')`);
    await b.eval(`document.querySelector('.drawer .code.virtual').scrollTop = 0`);
    await b.waitFor(`[...document.querySelectorAll('.drawer .ln .no')].some(x => x.textContent === '1')`);
    // 3. a file opened with </> is the whole file too
    await b.key('Escape');
    await b.waitFor(`!document.querySelector('.drawer')`);
    await realClick(`document.querySelector('.card .codebtn-head')`);
    await b.waitFor(`document.querySelector('.drawer .code.virtual')`);
    assert.match(
      await b.eval<string>(`document.querySelector('.drawer .dbody h4').innerText`),
      /the whole file, 3,000 lines/,
    );
    assert.equal(await b.eval(`document.querySelector('.drawer .code-note') === null`), true);
  },
);

// ---------- Impact: what breaks / how A reaches B ----------
const hoverBox = async (sel: string, text: string) => {
  const p = await b.eval<{ x: number; y: number }>(
    `(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})].find(x => x.textContent.includes(${JSON.stringify(text)})); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
  );
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y });
};

test(
  'Impact: "What breaks if I change this?" in the code drawer plays the radar for a few seconds, then shows the layers of what depends on it',
  { skip },
  async () => {
    await fresh(`${prefix}/?file=file:py/routers/items.py`, `document.querySelector('.card')`);
    await realClick(`document.querySelector('.card .codebtn-head')`);
    await b.waitFor(`document.querySelector('.drawer .dactions')`);
    await realClick(`[...document.querySelectorAll('.dactions button')].find(x => /What breaks/.test(x.textContent))`);
    await b.waitFor(`document.querySelector('.radar')`); // the show
    assert.match(
      await b.eval<string>(`document.querySelector('.radar').innerText`),
      /Measuring the blast radius of items\.py/,
    );
    assert.equal(
      await b.eval(
        `document.querySelectorAll('.radar .pulse').length >= 3 && !!document.querySelector('.radar .hand b')`,
      ),
      true,
      'circles and a clock hand',
    );
    assert.match(
      await b.eval<string>(`document.querySelector('.pageswitch button.on').textContent`),
      /^Impact/,
      'the answer is already there underneath',
    );
    await b.waitFor(`!document.querySelector('.radar')`, 7000); // and it ends by itself (about 3.5 seconds)
    assert.equal(await b.eval(`document.querySelector('.inode.k-target .ilab').textContent`), 'items.py');
    assert.ok((await b.eval<number>(`document.querySelectorAll('.inode.k-affected').length`)) >= 1);
    assert.match(
      await b.eval<string>(`document.querySelector('.impact-banner').innerText`),
      /If you change items\.py[\s\S]*depend/,
    );
    await b.waitFor(`document.querySelectorAll('.react-flow__edge').length >= 1`, 4000); // a line (with an arrowhead) to what each box uses
  },
);

test(
  'Impact: the radar can be skipped with a click or Esc, and is not shown at all with reduced motion',
  { skip },
  async () => {
    const start = async () => {
      await fresh(`${prefix}/?file=file:py/routers/items.py`, `document.querySelector('.card')`);
      await realClick(`document.querySelector('.card .codebtn-head')`);
      await b.waitFor(`document.querySelector('.drawer .dactions')`);
      await realClick(
        `[...document.querySelectorAll('.dactions button')].find(x => /What breaks/.test(x.textContent))`,
      );
    };
    await start();
    await b.waitFor(`document.querySelector('.radar')`);
    await realClick(`document.querySelector('.radar')`); // click to skip
    await b.waitFor(`!document.querySelector('.radar')`, 2500);
    await start();
    await b.waitFor(`document.querySelector('.radar')`);
    await b.key('Escape');
    await b.waitFor(`!document.querySelector('.radar')`, 2500);
    await b.emulate([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    try {
      await start();
      await b.waitFor(`document.querySelector('.inode.k-target')`);
      assert.equal(
        await b.eval(`document.querySelector('.radar') === null`),
        true,
        'no animation when the system asks for less motion',
      );
    } finally {
      await b.emulate([]);
    }
  },
);

test(
  "Impact boxes have a </> button that shows the code behind them (and the target's own box too)",
  { skip },
  async () => {
    await fresh(`${prefix}/?file=file:py/routers/items.py`, `document.querySelector('.card')`);
    await b.emulate([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    try {
      await realClick(`document.querySelector('.card .codebtn-head')`);
      await b.waitFor(`document.querySelector('.drawer .dactions')`);
      await realClick(
        `[...document.querySelectorAll('.dactions button')].find(x => /What breaks/.test(x.textContent))`,
      );
      await b.waitFor(`document.querySelector('.inode.k-affected .icode')`);
      await b.eval(`new Promise(r => setTimeout(r, 600))`);
      assert.equal(await b.eval(`document.querySelectorAll('.inode.k-more .icode').length`), 0, '"+ N more" has none');
      await realClick(`document.querySelector('.inode.k-affected .icode')`);
      await b.waitFor(
        `document.querySelector('.drawer') && !document.querySelector('.drawer .code-loading') && document.querySelector('.drawer').innerText.length > 60`,
      );
      assert.ok(
        await b.eval<boolean>(`!!document.querySelector('.impact-banner')`),
        'still on the Impact page (a click on </> does not open the file)',
      );
      assert.equal(
        await b.eval(`document.querySelectorAll('.react-flow__node-file').length`),
        0,
        'no file box was opened',
      );
    } finally {
      await b.emulate([]);
    }
  },
);

test(
  'Impact: pointing at a box lights the chain back to what you change; clicking opens its file; ✕ and ← leave the page',
  { skip },
  async () => {
    await fresh(`${prefix}/?file=file:py/routers/items.py`, `document.querySelector('.card')`);
    await b.emulate([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    try {
      await realClick(`document.querySelector('.card .codebtn-head')`);
      await b.waitFor(`document.querySelector('.drawer .dactions')`);
      await realClick(
        `[...document.querySelectorAll('.dactions button')].find(x => /What breaks/.test(x.textContent))`,
      );
      await b.waitFor(`document.querySelector('.inode.k-affected')`);
      await b.eval(`new Promise(r => setTimeout(r, 700))`);
      const affected = await b.eval<string>(`document.querySelector('.inode.k-affected .ilab').textContent`);
      await hoverBox('.inode.k-affected', affected);
      await b.waitFor(
        `document.querySelectorAll('.inode.lit').length >= 2 && document.querySelectorAll('.react-flow__edge-path').length >= 1`,
      );
      assert.equal(
        await b.eval(`[...document.querySelectorAll('.inode')].every(n => getComputedStyle(n).opacity === '1')`),
        true,
        'nothing else dims while you point at a box (only the chain lights up)',
      );
      await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 700 });
      await b.waitFor(`document.querySelectorAll('.inode.lit').length === 0`);
      // click a box: its file opens on the Files page
      await realClick(`document.querySelector('.inode.k-affected')`);
      await b.waitFor(
        `document.querySelectorAll('.react-flow__node-file').length >= 2 && /^Files/.test(document.querySelector('.pageswitch button.on').textContent)`,
      );
      await b.click('.pageswitch button', 'Impact'); // still there: back to it
      await b.waitFor(`document.querySelector('.inode.k-target')`);
      await realClick(`document.querySelector('.canvas-tools .back')`); // ← goes back to the page we came from
      await b.waitFor(`/^Files/.test(document.querySelector('.pageswitch button.on').textContent)`);
      await b.click('.pageswitch button', 'Impact');
      await realClick(`document.querySelector('.pageswitch .x')`); // ✕ closes the Impact page
      await b.waitFor(`![...document.querySelectorAll('.pageswitch button')].some(x => /Impact/.test(x.textContent))`);
    } finally {
      await b.emulate([]);
    }
  },
);

test(
  'Impact: sweeping the mouse across many boxes never blanks the page (boxes must not be rebuilt on hover)',
  { skip },
  async () => {
    await fresh(`${fan}/`, `document.querySelector('.tnode')`);
    await b.emulate([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    try {
      await b.type('.search input', 'blast m01.py');
      await b.waitFor(`document.querySelector('.results .hit.ask')`);
      await b.key('Enter');
      await b.waitFor(`document.querySelectorAll('.inode.k-affected').length >= 2`);
      await b.eval(`new Promise(r => setTimeout(r, 700))`);
      // watch every frame: how many boxes are hidden (React Flow hides a box it has not measured yet)
      await b.eval(
        `(() => { window.__worst = 0; const tick = () => { const n = [...document.querySelectorAll('.react-flow__node')].filter(x => getComputedStyle(x).visibility === 'hidden').length; if (n > window.__worst) window.__worst = n; window.__raf = requestAnimationFrame(tick); }; tick(); })()`,
      );
      const centres = await b.eval<{ x: number; y: number }[]>(
        `[...document.querySelectorAll('.inode.k-affected')].map(e => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })`,
      );
      for (let round = 0; round < 3; round++)
        for (const c of centres) {
          await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: c.x, y: c.y });
          await b.eval(`new Promise(r => setTimeout(r, 40))`);
        }
      assert.equal(await b.eval(`window.__worst`), 0, 'no box was ever hidden while the mouse moved over the boxes');
    } finally {
      await b.eval(`cancelAnimationFrame(window.__raf)`);
      await b.emulate([]);
    }
  },
);

test(
  'Impact: "Path to…" asks for the other end, then shows the chain A -> ... -> B (or says there is none)',
  { skip },
  async () => {
    await fresh(`${deep}/?file=file:a/x1.py`, `document.querySelector('.card')`); // (no relations here: the picker still works and says there is no path)
    await b.emulate([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    try {
      await realClick(`document.querySelector('.card .codebtn-head')`);
      await b.waitFor(`document.querySelector('.drawer .dactions')`);
      await realClick(`[...document.querySelectorAll('.dactions button')].find(x => /Path to/.test(x.textContent))`);
      await b.waitFor(`document.querySelector('.picker input')`);
      await b.type('.picker input', 'y1.py');
      await b.waitFor(`document.querySelector('.picker .phit')`);
      await realClick(`document.querySelector('.picker .phit')`);
      await b.waitFor(`document.querySelector('.impact-banner')`);
      assert.match(
        await b.eval<string>(`document.querySelector('.impact-banner').innerText`),
        /No path between x1\.py and y1\.py/,
      );
      assert.equal(await b.eval(`document.querySelectorAll('.inode').length`), 2);
    } finally {
      await b.emulate([]);
    }
    // a real chain: top -> mid -> leaf, asked from the row of `top` in "Defined here"
    await fresh(`${calls}/?file=file:a.py`, `document.querySelector('.card')`);
    await b.emulate([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    try {
      await b.click('.filters > button');
      await b.click('.opt', 'Defined here');
      await b.click('.filters > button');
      await b.click('.toggle', 'Defined here');
      await realClick(
        `[...document.querySelectorAll('.card .row.def')].find(r => r.querySelector('.name').textContent === 'top').querySelector('.codebtn')`,
      );
      await b.waitFor(`document.querySelector('.drawer .dactions')`);
      assert.match(await b.eval<string>(`document.querySelector('.drawer header').innerText`), /top/);
      await realClick(`[...document.querySelectorAll('.dactions button')].find(x => /Path to/.test(x.textContent))`);
      await b.type('.picker input', 'leaf');
      await b.waitFor(`document.querySelector('.picker .phit')`);
      await realClick(`[...document.querySelectorAll('.picker .phit')].find(h => /c\.py/.test(h.textContent))`);
      await b.waitFor(`document.querySelectorAll('.inode').length === 3`); // top, mid, leaf
      assert.match(
        await b.eval<string>(`document.querySelector('.impact-banner').innerText`),
        /top reaches leaf in 2 steps/,
      );
      assert.deepEqual(await b.eval(`[...document.querySelectorAll('.inode .ilab')].map(x => x.textContent)`), [
        'top',
        'mid',
        'leaf',
      ]);
      await b.waitFor(`document.querySelectorAll('.react-flow__edge').length === 2`);
      assert.match(
        await b.eval<string>(
          `document.querySelector('.react-flow__edgelabel-renderer, .react-flow__edges').parentElement.innerText`,
        ),
        /uses/,
      );
    } finally {
      await b.emulate([]);
    }
  },
);

test('Back on the toolbar climbs one level in a folder view: Files -> Map -> Tree', { skip }, async () => {
  await fresh(`${deep}/?file=dir:a`, `document.querySelector('.mini')`);
  const page = () => b.eval<string>(`document.querySelector('.pageswitch button.on')?.textContent ?? ''`);
  await realClick(panelBtn('Open this folder'));
  await b.waitFor(`document.querySelectorAll('.react-flow__node-file').length === 3`);
  assert.match(await page(), /^Files/);
  await b.click('.canvas-tools .back'); // Files -> Map
  await b.waitFor(`/^Map/.test(document.querySelector('.pageswitch button.on')?.textContent ?? '')`);
  assert.equal(await b.eval(`document.querySelectorAll('.react-flow__node-file').length`), 0, 'we are on the Map');
  await b.click('.canvas-tools .back'); // Map -> Tree
  await b.waitFor(`document.querySelector('.tnode')`);
  assert.match(await activeTab(), /Tree/);
});

test(
  'Folders: after "open all folders" the same button says "close all folders" and closes them again',
  { skip },
  async () => {
    await fresh(`${deep}/?file=dir:.`, `document.querySelector('.fpanel')`);
    const btn = `[...document.querySelectorAll('.fpanel')][0].querySelector('.fbtn[title$="inside this one"]')`; // (its label flips between open and close)
    assert.equal(await b.eval<string>(`${btn}.textContent`), 'open all folders');
    await realClick(btn);
    await b.waitFor(`document.querySelectorAll('.fpanel').length === 5`); // root, a, a/sub, b, c
    await b.waitFor(`${btn}.textContent === 'close all folders'`);
    await b.eval(`new Promise(r => setTimeout(r, 300))`);
    await realClick(btn);
    await b.waitFor(`document.querySelectorAll('.fpanel').length === 1 && ${btn}.textContent === 'open all folders'`);
  },
);

test(
  'Folders: Map and Files are two pages; clicking a small file box opens its full box on Files, and the Map keeps the small one (marked, arrows on)',
  { skip },
  async () => {
    await fresh(`${prefix}/?file=dir:py`, `document.querySelector('.mini')`);
    await b.eval(`new Promise(r => setTimeout(r, 600))`);
    const fileNodes = `document.querySelectorAll('.react-flow__node-file').length`;
    const on = () => b.eval<string>(`document.querySelector('.pageswitch button.on').textContent`);
    assert.match(await on(), /^Map/);
    assert.equal(await b.eval(fileNodes), 0);
    const before = await b.eval<number>(minis);
    await realClick(`[...document.querySelectorAll('.mini')].find(m => m.textContent.trim() === 'main.py')`);
    await b.waitFor(`${fileNodes} === 1`);
    assert.match(await on(), /^Files/, 'a click on a file box takes you to its full box');
    assert.equal(await b.eval(minis), 0, 'the Files page shows only full boxes');
    assert.equal(await b.eval(`document.querySelectorAll('.fpanel, .fchip').length`), 0);
    assert.match(
      await b.eval<string>(`document.querySelector('.pageswitch button.on small').textContent`),
      /^1$/,
      'a count on Files',
    );
    assert.match(
      await b.eval<string>(`document.querySelector('.prog .num').textContent`),
      /^1 \/ 9$/,
      'opening a full box counts as exploring that one file',
    );
    await b.click('.pageswitch button', 'Map');
    await b.waitFor(`${minis} === ${before}`);
    assert.equal(
      await b.eval(`document.querySelectorAll('.mini.opened').length`),
      1,
      'the small box is marked as open',
    );
    await b.waitFor(
      `document.querySelectorAll('.mini.rel-uses, .mini.rel-usedBy, .mini.rel-both, .fchip.rel-uses, .fchip.rel-usedBy, .fchip.rel-both, .fpanel.rel-uses, .fpanel.rel-usedBy, .fpanel.rel-both').length >= 1`,
    ); // and keeps its highlight on
    assert.equal(await b.eval(fileNodes), 0, 'no full boxes on the Map: nothing can overlap');
    await b.click('.canvas-tools .undo'); // the undo reverses the opening
    await b.waitFor(`document.querySelectorAll('.mini.opened').length === 0`);
  },
);

test('Folders: each page remembers its own camera', { skip }, async () => {
  await fresh(`${deep}/?file=dir:a`, `document.querySelector('.mini')`);
  await b.eval(`new Promise(r => setTimeout(r, 800))`);
  const view = () => b.eval<string>(`document.querySelector('.react-flow__viewport').style.transform`);
  const mapView = await view();
  await b.eval(`[...document.querySelectorAll('.pageswitch button')].find(x => /Files/.test(x.textContent)).click()`);
  await b.waitFor(`document.querySelector('.page-empty')`);
  await b.eval(`[...document.querySelectorAll('.pageswitch button')].find(x => /Map/.test(x.textContent)).click()`);
  await b.waitFor(`document.querySelectorAll('.mini').length > 0`);
  await b.eval(`new Promise(r => setTimeout(r, 400))`);
  assert.equal(await view(), mapView, 'back on the Map the camera is where you left it');
});

test(
  'Folders: "open files" on a panel opens its files as full boxes on the Files page, lined up; a lot asks first',
  { skip },
  async () => {
    await fresh(`${deep}/?file=dir:a`, `document.querySelector('.mini')`);
    const fileNodes = `document.querySelectorAll('.react-flow__node-file').length`;
    await realClick(panelBtn('Open this folder'));
    await b.waitFor(`${fileNodes} === 3`); // a/ has three files
    assert.match(await b.eval<string>(`document.querySelector('.pageswitch button.on').textContent`), /^Files/);
    await b.eval(`new Promise(r => setTimeout(r, 1800))`); // rendered, measured, tidied
    const rects = await b.eval<{ x: number; y: number; w: number; h: number }[]>(
      `[...document.querySelectorAll('.react-flow__node-file')].map(n => { const r = n.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })`,
    );
    const hit = rects.some((a, i) =>
      rects
        .slice(i + 1)
        .some((c) => a.x < c.x + c.w - 1 && c.x < a.x + a.w - 1 && a.y < c.y + c.h - 1 && c.y < a.y + a.h - 1),
    );
    assert.equal(hit, false, 'no two boxes overlap');
    // 17 files: more than a handful, so it asks first
    await fresh(`${fan}/?file=dir:.`, `document.querySelector('.fpanel')`);
    await realClick(panelBtn('Open this folder'));
    await b.waitFor(`document.querySelector('.ask')`);
    assert.match(await b.eval<string>(`document.querySelector('.ask').innerText`), /That's 17 files/);
    assert.equal(await b.eval(fileNodes), 0, 'nothing opened yet');
    await b.click('.ask-top');
    await b.waitFor(`${fileNodes} === 12`);
  },
);

test('"open all" on a box is greyed out (with a reason) when the file uses nothing else', { skip }, async () => {
  await fresh(`${fan}/?file=file:m01.py`, `document.querySelector('.card')`);
  assert.equal(
    await b.eval(`[...document.querySelectorAll('.card .open-all')].find(x => x.textContent === 'open all').disabled`),
    true,
  );
  assert.match(
    await b.eval<string>(
      `[...document.querySelectorAll('.card .open-all')].find(x => x.textContent === 'open all').title`,
    ),
    /Nothing to open/,
  );
  await fresh(`${fan}/?file=file:hub.py`, `document.querySelector('.card')`);
  assert.equal(
    await b.eval(
      `[...document.querySelectorAll('.card .open-all')].find(x => x.textContent.startsWith('open all')).disabled`,
    ),
    false,
  );
  assert.equal(
    await b.eval(
      `[...document.querySelectorAll('.card .open-all')].find(x => x.textContent.startsWith('open all')).textContent`,
    ),
    'open all (15)',
    'it says how many files it will open',
  );
  assert.match(
    await b.eval<string>(
      `[...document.querySelectorAll('.card .open-all')].find(x => x.textContent.startsWith('open all')).title`,
    ),
    /Open the 15 files/,
  );
});

test(
  'Folders: the folder view survives a trip to another tab (and its boxes still react to the mouse)',
  { skip },
  async () => {
    await fresh(`${prefix}/?file=dir:py`, `document.querySelector('.mini')`);
    await b.eval(`new Promise(r => setTimeout(r, 600))`);
    await clickChip('routers');
    await b.waitFor(`document.querySelectorAll('.fpanel').length === 2`);
    const count = await b.eval<number>(minis);
    await b.click('nav .tab-tree');
    await b.waitFor(`document.querySelector('.tnode')`);
    await b.click('nav button', 'Relations');
    await b.waitFor(`document.querySelectorAll('.fpanel').length === 2 && ${minis} === ${count}`);
    await b.eval(`new Promise(r => setTimeout(r, 900))`);
    await hoverMini('main.py');
    await b.waitFor(
      `document.querySelectorAll('.mini.rel-uses, .mini.rel-usedBy, .mini.rel-both, .fchip.rel-uses, .fchip.rel-usedBy, .fchip.rel-both, .fpanel.rel-uses, .fpanel.rel-usedBy, .fpanel.rel-both').length >= 1`,
    ); // fresh handlers, not the old canvas's
  },
);

test(
  'Tree: hovering a folder offers "Open this folder in Relations" without also opening or closing it',
  { skip },
  async () => {
    await fresh(`${deep}/?tab=tree`, `document.querySelector('.tnode')`);
    await b.eval(`new Promise(r => setTimeout(r, 400))`);
    const nodes = await b.eval<number>(`document.querySelectorAll('.tree .tnode').length`);
    await b.eval(
      `[...document.querySelectorAll('.tree .tnode')].find(n => n.querySelector('.dirname')?.textContent.trim() === 'b').querySelector('.tgo').dispatchEvent(new MouseEvent('click', { bubbles: true }))`,
    );
    await b.waitFor(`document.querySelector('.fpanel')`);
    assert.match(await activeTab(), /Relations/);
    assert.match(await b.eval<string>(`document.querySelector('.fpanel .fname').textContent`), /^b$/);
    assert.equal(await b.eval(minis), 3);
    await b.click('nav .tab-tree');
    await b.waitFor(`document.querySelector('.tnode')`);
    assert.equal(
      await b.eval(`document.querySelectorAll('.tree .tnode').length`),
      nodes,
      'the tree itself did not change',
    );
  },
);

test(
  'Folders: a folder with very many files shows the 150 most connected first, and "+ show N more" brings the rest',
  { skip },
  async () => {
    rmSync('test/.tmp-cap', { recursive: true, force: true });
    mkdirSync('test/.tmp-cap/one', { recursive: true });
    writeFileSync('test/.tmp-cap/one/f000.py', 'def core():\n    return 1\n');
    for (let i = 1; i < 160; i++)
      writeFileSync(`test/.tmp-cap/one/f${String(i).padStart(3, '0')}.py`, 'from f000 import core\n\ncore()\n');
    const { server, port } = await serve('test/.tmp-cap/one', 0, {}, true);
    servers.push(server);
    await fresh(`http://127.0.0.1:${port}/?file=dir:.`, `document.querySelector('.fpanel')`);
    await b.waitFor(`${minis} === 150`);
    assert.equal(
      await b.eval(`[...document.querySelectorAll('.mini .mname')].some(x => x.textContent === 'f000.py')`),
      true,
      'the busiest file is in',
    );
    assert.equal(
      await b.eval(`[...document.querySelectorAll('.mini .mname')].some(x => x.textContent === 'f159.py')`),
      false,
      'a quiet one is left out',
    );
    assert.match(await b.eval<string>(`document.querySelector('.fpanel .fsum').innerText`), /\+ show 10 more/);
    await realClick(`document.querySelector('.fpanel .fsum .fbtn')`);
    await b.waitFor(`${minis} === 160`);
  },
);

test(
  'Folders: "open all folders" asks first when it would add a lot of file boxes (next level / all / cancel)',
  { skip },
  async () => {
    rmSync('test/.tmp-cap', { recursive: true, force: true });
    for (const d of ['a', 'b', 'c']) {
      mkdirSync(`test/.tmp-cap/two/${d}/inner`, { recursive: true });
      for (let i = 0; i < 70; i++) {
        writeFileSync(`test/.tmp-cap/two/${d}/m${i}.py`, `v${i} = 1\n`);
        writeFileSync(`test/.tmp-cap/two/${d}/inner/n${i}.py`, `w${i} = 1\n`);
      }
    }
    const { server, port } = await serve('test/.tmp-cap/two', 0, {}, true);
    servers.push(server);
    await fresh(`http://127.0.0.1:${port}/?file=dir:.`, `document.querySelector('.fpanel')`);
    await realClick(panelBtn('Open every folder')); // open all folders: 6 folders, 420 files
    await b.waitFor(`document.querySelector('.ask')`);
    assert.match(await b.eval<string>(`document.querySelector('.ask').innerText`), /file boxes in 6 folders/);
    assert.equal(await b.eval(minis), 0, 'nothing opened yet');
    await b.click('.ask-no');
    await b.waitFor(`!document.querySelector('.ask')`);
    await realClick(panelBtn('Open every folder'));
    await b.waitFor(`document.querySelector('.ask')`);
    await b.click('.ask-next'); // just a, b, c
    await b.waitFor(`document.querySelectorAll('.fpanel').length === 4`);
    assert.equal(await b.eval(minis), 210, 'their own 70 files each');
  },
);

test(
  'The progress pill is just a display (clicking it goes nowhere) and the logo (and tab icon) is the cow picture',
  { skip },
  async () => {
    await fresh(`${api}/?file=file:web/client.ts`, `document.querySelector('.prog')`);
    assert.equal(await b.eval(`document.querySelector('.prog').tagName`), 'DIV', 'not a button');
    await b.eval(`document.querySelector('.prog').click()`);
    await b.eval(`new Promise(r => setTimeout(r, 300))`);
    assert.match(await activeTab(), /Relations/, 'still on the same tab');
    assert.equal(await b.eval(`document.querySelector('.start') === null`), true, 'no Start card opened');
    // the logo is the cow picture, and it really loaded (not a broken image)
    assert.match(
      await b.eval(`document.querySelector('h1 .logo img')?.getAttribute('src') ?? ''`),
      /\/assets\/cow-.*\.png$/,
    );
    assert.equal(
      await b.eval(
        `document.querySelector('h1 .logo img').complete && document.querySelector('h1 .logo img').naturalWidth > 0`,
      ),
      true,
    );
    // and so is the browser tab icon: the same cow, and the file is served as a PNG
    const icon = await b.eval<string>(`document.querySelector('link[rel=icon]')?.getAttribute('href') ?? ''`);
    assert.match(icon, /\/assets\/cow-.*\.png$/);
    const r = await fetch(new URL(icon, calls).href);
    assert.equal(r.headers.get('content-type'), 'image/png');
    assert.equal((await r.arrayBuffer()).byteLength > 1000, true, 'a real picture');
  },
);

test('The Tree opens centred in the window (not pushed into a corner), also after a reload', { skip }, async () => {
  const centred = async () => {
    const m = await b.eval<{ l: number; r: number; t: number; bt: number; w: number; h: number }>(`(() => {
      const box = document.querySelector('.tree').getBoundingClientRect();
      const rs = [...document.querySelectorAll('.tree .tnode')].map(n => n.getBoundingClientRect());
      return { l: Math.min(...rs.map(r => r.left)) - box.left, r: box.right - Math.max(...rs.map(r => r.right)),
               t: Math.min(...rs.map(r => r.top)) - box.top, bt: box.bottom - Math.max(...rs.map(r => r.bottom)), w: box.width, h: box.height };
    })()`);
    assert.ok(Math.abs(m.l - m.r) <= m.w * 0.12, `sideways margins are balanced: ${JSON.stringify(m)}`);
    assert.ok(Math.abs(m.t - m.bt) <= m.h * 0.18, `top and bottom margins are balanced: ${JSON.stringify(m)}`);
  };
  await fresh(`${api}/`, `document.querySelector('.tnode')`);
  await b.eval(`new Promise(r => setTimeout(r, 300))`);
  await centred();
  await b.goto(`${api}/`, `document.querySelector('.tnode')`); // a plain reload
  await b.eval(`new Promise(r => setTimeout(r, 300))`);
  await centred();
});

test(
  'Impact leaves out test files (with a 5 second note you can close) until Test files is ticked in Filters',
  { skip },
  async () => {
    await fresh(`${dead}/`, `document.querySelector('.tnode')`);
    await b.emulate([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    try {
      await b.type('.search input', 'blast used.py');
      await b.waitFor(`document.querySelector('.results .hit.ask')`);
      await b.key('Enter');
      await b.waitFor(`document.querySelector('.impact-banner') && document.querySelector('.inode.k-target')`);
      const labels = () =>
        b.eval<string>(`[...document.querySelectorAll('.inode')].map(n => n.textContent).join(' | ')`);
      assert.match(await labels(), /main\.py/, 'real users are shown');
      assert.doesNotMatch(await labels(), /test_used|test_helper/, 'test files are left out');
      const note = await b.eval<{ text: string; clear: boolean }>(
        `(() => { const n = document.querySelector('.impact-note'), a = document.querySelector('.impact-banner').getBoundingClientRect(), r = n.getBoundingClientRect(); return { text: n.textContent, clear: r.top >= a.bottom - 1 }; })()`,
      );
      assert.match(note.text, /Test files are hidden by default\. Enable in Filters to see them too\./);
      assert.equal(note.clear, true, 'the note sits below the banner, not over it');
      await b.click('.impact-note button');
      await b.waitFor(`!document.querySelector('.impact-note')`);
      await b.click('.filters > button');
      await b.click('.filters label.opt', 'Test files');
      await b.waitFor(
        `/test_used|test_helper/.test([...document.querySelectorAll('.inode')].map(n => n.textContent).join(' | '))`,
      );
    } finally {
      await b.emulate([]);
    }
  },
);

test('The note on the Impact page goes away by itself after about 5 seconds', { skip }, async () => {
  await fresh(`${dead}/`, `document.querySelector('.tnode')`);
  await b.type('.search input', 'blast used.py');
  await b.waitFor(`document.querySelector('.results .hit.ask')`);
  await b.key('Enter');
  await b.waitFor(`document.querySelector('.impact-note')`);
  await b.eval(`new Promise(r => setTimeout(r, 5600))`);
  assert.equal(await b.eval(`document.querySelector('.impact-note') === null`), true);
});

test(
  'Search box questions: "blast X" opens the Impact page straight away, and the page is still there after a visit to another tab',
  { skip },
  async () => {
    await fresh(`${prefix}/`, `document.querySelector('.tnode')`);
    await b.emulate([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    try {
      await b.type('.search input', 'blast items.py');
      await b.waitFor(`document.querySelector('.results .hit.ask')`);
      assert.match(
        await b.eval<string>(`document.querySelector('.results .hit.ask').innerText`),
        /What breaks if I change items\.py/,
      );
      await b.key('Enter');
      await b.waitFor(`document.querySelector('.impact-banner')`);
      assert.equal(await b.eval(`document.querySelector('.inode.k-target .ilab').textContent`), 'items.py');
      await b.eval(`document.querySelector('nav button[aria-label="Tree"]').click()`);
      await b.waitFor(`document.querySelector('.tnode')`);
      await b.click('nav button', 'Relations');
      await b.waitFor(`document.querySelector('.impact-banner') && document.querySelector('.inode.k-target')`); // kept, not dropped
      assert.match(await b.eval<string>(`document.querySelector('.pageswitch button.on').textContent`), /^Impact/);
    } finally {
      await b.emulate([]);
    }
  },
);

test('Search box questions: "dead" lists what nothing uses, and a row opens it', { skip }, async () => {
  await fresh(`${prefix}/`, `document.querySelector('.tnode')`);
  await b.type('.search input', 'dead');
  await b.waitFor(
    `document.querySelector('.results .hit.ask') || /Nothing found/.test(document.querySelector('.results')?.innerText ?? '')`,
  );
  assert.match(
    await b.eval<string>(`document.querySelector('.results').innerText`),
    /nothing seems to use|Nothing found/,
  );
});

test(
  'API boxes have a </> button: an endpoint shows its handler\'s code, and "What breaks" from there opens the Impact page',
  { skip },
  async () => {
    await fresh(`${api}/?tab=api`, `document.querySelector('.apinode')`);
    await b.emulate([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    try {
      assert.ok(
        (await b.eval<number>(`document.querySelectorAll('.apinode .codebtn-head').length`)) >= 3,
        'callers, endpoints and handlers all have one',
      );
      await realClick(`document.querySelector('.apinode .badge').closest('.apinode').querySelector('.codebtn-head')`); // an endpoint's own box
      await b.waitFor(`document.querySelector('.drawer .dactions')`);
      await b.waitFor(
        `!document.querySelector('.drawer .code-loading') && !document.querySelector('.drawer .code-error') && /def |func |function |return/.test(document.querySelector('.drawer').innerText)`,
      ); // the handler's code is shown
      await realClick(
        `[...document.querySelectorAll('.dactions button')].find(x => /What breaks/.test(x.textContent))`,
      );
      await b.waitFor(`document.querySelector('.impact-banner')`); // jumped to Relations > Impact
      assert.match(await b.eval<string>(`document.querySelector('.pageswitch button.on').textContent`), /^Impact/);
    } finally {
      await b.emulate([]);
    }
  },
);

test(
  'The 💥 button in the action strip asks "what breaks" about the file you are on, next to Visualize all / Tidy up / Clear all',
  { skip },
  async () => {
    await fresh(`${prefix}/?file=file:py/routers/items.py`, `document.querySelector('.card')`);
    await b.emulate([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    try {
      assert.equal(await b.eval(`document.querySelector('.vtools .blast').disabled`), false);
      assert.match(
        await b.eval<string>(`document.querySelector('.vtools .blast').title`),
        /What breaks if I change items\.py/,
      );
      await realClick(`document.querySelector('.vtools .blast')`);
      await b.waitFor(`document.querySelector('.impact-banner')`);
      assert.equal(await b.eval(`document.querySelector('.inode.k-target .ilab').textContent`), 'items.py');
      assert.equal(
        await b.eval(`document.querySelector('.vtools .blast').disabled`),
        true,
        'already on the Impact page',
      );
    } finally {
      await b.emulate([]);
    }
  },
);

test('Files page: the boxes have no glowing connector dots beside them', { skip }, async () => {
  await fresh(`${prefix}/?file=file:py/routers/items.py`, `document.querySelector('.card')`);
  assert.equal(
    await b.eval(
      `[...document.querySelectorAll('.card .react-flow__handle')].every(h => getComputedStyle(h).opacity === '0')`,
    ),
    true,
  );
});

test(
  'Tree: letting go of the mouse right after moving it while dragging does not crash the page (regression: "drag.current is null" showed the Reload screen)',
  { skip },
  async () => {
    await fresh(`${api}/`, `document.querySelector('.tnode')`);
    await b.eval(`(() => {
    const t = document.querySelector('.tree'), mk = (type, x) => new PointerEvent(type, { bubbles: true, pointerId: 1, clientX: x, clientY: 100, button: 0 });
    t.setPointerCapture = () => {};                                                    // (a script has no real pointer to capture)
    for (let i = 0; i < 40; i++) { t.dispatchEvent(mk('pointerdown', 300)); t.dispatchEvent(mk('pointermove', 340 + i)); t.dispatchEvent(mk('pointerup', 340 + i)); }
  })()`);
    await b.eval(`new Promise(r => setTimeout(r, 400))`);
    assert.equal(await b.eval(`!!document.querySelector('.crash')`), false, 'no crash screen');
    assert.equal(await b.eval(`!!document.querySelector('.tnode')`), true, 'the tree is still there');
  },
);

test(
  "Rows in a box have no bullets, and nothing outside the radar glows (the radar's .dot style used to leak onto every .dot)",
  { skip },
  async () => {
    await fresh(`${prefix}/?file=file:py/routers/items.py`, `document.querySelector('.card')`);
    assert.equal(
      await b.eval(`document.querySelectorAll('.card .row.flatrow .dot').length`),
      0,
      'no bullet before a row',
    );
    assert.equal(
      await b.eval(`[...document.querySelectorAll('.card .dot')].every(d => getComputedStyle(d).boxShadow === 'none')`),
      true,
      'no glow on any dot in a box',
    );
  },
);

const onScreen = (sel: string) =>
  `(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight; })()`;

test('Center button (compass, bottom right): brings the Tree back after you pan far away', { skip }, async () => {
  await fresh(`${api}/`, `document.querySelector('.tnode')`);
  assert.equal(await b.eval(`!!document.querySelector('.tree .center-btn')`), true);
  for (let i = 0; i < 4; i++) await b.drag(900, 500, 100, 100); // push the tree off to the side
  assert.equal(await b.eval(onScreen('.tnode')), false, 'lost it (the problem)');
  await realClick(`document.querySelector('.tree .center-btn')`);
  await b.eval(`new Promise(r => setTimeout(r, 900))`);
  assert.equal(await b.eval(onScreen('.tnode')), true, 'back in view');
});

test(
  'Center button: on the Impact page it brings the boxes back after you pan away (the boxes do not move)',
  { skip },
  async () => {
    await fresh(`${prefix}/?file=file:py/routers/items.py`, `document.querySelector('.card')`);
    await b.emulate([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    try {
      await realClick(`document.querySelector('.card .codebtn-head')`);
      await b.waitFor(`document.querySelector('.drawer .dactions')`);
      await realClick(
        `[...document.querySelectorAll('.dactions button')].find(x => /What breaks/.test(x.textContent))`,
      );
      await b.waitFor(`document.querySelector('.inode.k-target')`);
      await realClick(`document.querySelector('.drawer .x, .drawer button[aria-label="Close"]')`).catch(() => {});
      for (let i = 0; i < 6; i++) await b.drag(1000, 650, 150, 300);
      await b.waitFor(`!(${onScreen('.inode.k-target')})`);
      await realClick(`document.querySelector('.flow .center-btn')`);
      await b.waitFor(onScreen('.inode.k-target'));
    } finally {
      await b.emulate([]);
    }
  },
);

test(
  '"Defined here" is one inset rounded panel with a gap on every side, like the "Uses" groups (not separate full-width strips)',
  { skip },
  async () => {
    await fresh(`${prefix}/?file=file:py/routers/items.py`, `document.querySelector('.card')`);
    await b.click('.filters > button');
    await b.click('.opt', 'Defined here'); // (Used by is already on)
    await b.click('.filters > button');
    await b.eval(`document.querySelectorAll('.card .toggle').forEach(e => e.click()); 0`);
    await b.waitFor(`document.querySelector('.card .row.def')`);
    const m = await b.eval<{ gapL: number; gapR: number; panel: boolean; sameAsUses: boolean }>(`(() => {
    const card = document.querySelector('.card').getBoundingClientRect(), row = document.querySelector('.card .row.def'), panel = row.closest('.grp.panel');
    const p = panel.getBoundingClientRect(), g = document.querySelector('.card .grp:not(.panel)')?.getBoundingClientRect();
    return { gapL: p.left - card.left, gapR: card.right - p.right, panel: !!panel, sameAsUses: !g || (Math.abs(g.left - p.left) < 2 && Math.abs(g.right - p.right) < 2) };
  })()`);
    assert.ok(m.panel && m.gapL >= 6 && m.gapR >= 6, `gaps ${m.gapL}/${m.gapR}`);
    assert.equal(m.sameAsUses, true, 'lines up with the Uses panels above it');
    // every section of the box (Uses groups, Defined here, Used by, Packages, notes, the debugging panel) keeps the same gap to the card's sides
    const gaps = await b.eval<number[]>(
      `[...document.querySelector('.card').children].filter(e => e.matches('.grp, .empty, .dbg, .toggle')).map(e => Math.round(e.getBoundingClientRect().left - document.querySelector('.card').getBoundingClientRect().left))`,
    );
    assert.ok(
      gaps.length >= 2 && new Set(gaps).size <= 1,
      `all sections should share one inset, got ${JSON.stringify(gaps)}`,
    );
    assert.equal(
      await b.eval(
        `[...document.querySelectorAll('.card .react-flow__handle')].every(h => getComputedStyle(h).opacity === '0')`,
      ),
      true,
      'no connector dots',
    );
  },
);

test(
  'Functions that an arrow lands on (shown even when "Defined here" is off) sit in the same inset rounded panel, not as loose strips',
  { skip },
  async () => {
    await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.card')`);
    await b.click('.open-all', 'open all');
    await b.waitFor(`document.querySelectorAll('.react-flow__node').length === 3`);
    await b.waitFor(`document.querySelector('.card .row.def.hit')`);
    const bad = await b.eval<number>(
      `[...document.querySelectorAll('.card .row.def')].filter(r => { const p = r.closest('.grp.panel'); if (!p) return true; const c = r.closest('.card').getBoundingClientRect(), pr = p.getBoundingClientRect(); return pr.left - c.left < 6 || c.right - pr.right < 6; }).length`,
    );
    assert.equal(bad, 0, 'every definition row is inside an inset panel');
    assert.equal(
      await b.eval(
        `[...document.querySelectorAll('.card .grp.panel .row.def')].every(r => { const s = getComputedStyle(r); return s.backgroundColor === 'rgba(0, 0, 0, 0)' && s.borderRadius === '0px'; })`,
      ),
      true,
      'rows are flat on the panel: no tint or corners of their own (they looked like stacked blobs)',
    );
  },
);

test('A box that uses nothing shows the note only: no empty strip under it', { skip }, async () => {
  await fresh(`${fan}/?file=file:m01.py`, `document.querySelector('.card')`);
  assert.match(await b.eval<string>(`document.querySelector('.card .empty').innerText`), /Nothing here/);
  assert.equal(await b.eval(`document.querySelectorAll('.card .grp.flat').length`), 0, 'no leftover empty group');
  // no section of any box is a thin coloured bar (a "separator"): every block with a background is a real block with content
  assert.equal(
    await b.eval(
      `[...document.querySelectorAll('.card > *')].filter(e => !e.classList.contains('react-flow__handle') && getComputedStyle(e).backgroundColor !== 'rgba(0, 0, 0, 0)' && e.getBoundingClientRect().height < 20).length`,
    ),
    0,
    'no thin separator blocks',
  );
});

test(
  'Pasting an error trace into the search box opens the Error page with the steps in your code as a row of boxes, the failing one in red, and </> shows the failing line',
  { skip },
  async () => {
    await fresh(`${calls}/`, `document.querySelector('.tnode')`);
    await b.emulate([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    try {
      const trace =
        'Traceback (most recent call last):\n  File "/home/me/work/a.py", line 5, in top\n    mid()\n  File "/home/me/work/b.py", line 5, in mid\n    leaf()\n  File "/home/me/work/c.py", line 2, in leaf\n    raise ValueError("boom")\n  File "/usr/lib/python3/site-packages/lib.py", line 9, in deep\nValueError: boom';
      await b.eval(
        `(() => { const i = document.querySelector('.search input'); i.focus(); const dt = new DataTransfer(); dt.setData('text', ${JSON.stringify(trace)}); i.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); })()`,
      );
      await b.waitFor(`document.querySelector('.results .hit.ask')`);
      assert.match(
        await b.eval<string>(`document.querySelector('.results .hit.ask').innerText`),
        /Trace this error: 3 steps[\s\S]*leaf[\s\S]*1 library frame skipped/,
      );
      await b.key('Enter');
      await b.waitFor(`document.querySelector('.err-bar')`); // the Error page
      assert.match(await b.eval<string>(`document.querySelector('.pageswitch button.on').textContent`), /Error/);
      assert.match(
        await b.eval<string>(`document.querySelector('.err-bar').innerText`),
        /3 steps in your code, ending in leaf/,
      );
      await b.waitFor(`document.querySelectorAll('.inode').length === 3`);
      assert.deepEqual(
        await b.eval(
          `[...document.querySelectorAll('.inode')].sort((a, b) => a.getBoundingClientRect().x - b.getBoundingClientRect().x).map(n => n.querySelector('.ilab').textContent)`,
        ),
        ['top', 'mid', 'leaf'],
      );
      assert.equal(
        await b.eval(`document.querySelector('.inode.k-target .ilab').textContent`),
        'leaf',
        'the red one is where it failed',
      );
      await realClick(`document.querySelector('.inode.k-target .icode')`);
      await b.waitFor(`document.querySelector('.drawer .ln.focus')`);
      assert.equal(
        await b.eval(`document.querySelector('.drawer .ln.focus .no').textContent`),
        '2',
        'the failing line is marked',
      );
      assert.match(await b.eval<string>(`document.querySelector('.drawer h4').innerText`), /It failed here/);
    } finally {
      await b.emulate([]);
    }
  },
);

test('Pasting a trace made only of library code says that none of it is in this project', { skip }, async () => {
  await fresh(`${calls}/`, `document.querySelector('.tnode')`);
  await b.eval(
    `(() => { const i = document.querySelector('.search input'); i.focus(); const dt = new DataTransfer(); dt.setData('text', ${JSON.stringify('File "/nowhere/zzz.py", line 1, in x\n  File "/nowhere/yyy.py", line 2, in y')}); i.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); })()`,
  );
  await b.waitFor(`/none of its files are in this project/.test(document.querySelector('.results')?.innerText ?? '')`);
  assert.equal(await b.eval(`document.querySelectorAll('.results .hit').length`), 0);
});

test(
  'Error page: a tab that is always there; paste a trace (or try an example) and the steps appear, the failing one red; it survives other tabs; ← and 🧹 work',
  { skip },
  async () => {
    await fresh(`${calls}/?file=file:a.py`, `document.querySelector('.card')`);
    await b.emulate([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    try {
      assert.match(
        await b.eval<string>(`[...document.querySelectorAll('.pageswitch button')].map(x => x.textContent).join('|')`),
        /Error/,
        'the tab is there before you ask anything',
      );
      await realClick(`[...document.querySelectorAll('.pageswitch button')].find(x => /Error/.test(x.textContent))`);
      await b.waitFor(`document.querySelector('.err-card textarea')`); // empty state: a big paste box
      assert.equal(await b.eval(`!!document.querySelector('.err-example')`), true, 'an example to try');
      // paste a trace into the box
      const trace =
        'Traceback (most recent call last):\n  File "a.py", line 5, in top\n    mid()\n  File "b.py", line 5, in mid\n    leaf()\n  File "c.py", line 2, in leaf\nValueError: boom';
      await b.eval(
        `(() => { const t = document.querySelector('.err-card textarea'); t.focus(); const dt = new DataTransfer(); dt.setData('text', ${JSON.stringify(trace)}); t.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); })()`,
      );
      await b.waitFor(`document.querySelector('.err-bar')`);
      assert.match(
        await b.eval<string>(`document.querySelector('.err-bar').innerText`),
        /3 steps in your code, ending in leaf/,
      );
      await b.waitFor(`document.querySelectorAll('.inode').length === 3`);
      assert.equal(await b.eval(`document.querySelector('.inode.k-target .ilab').textContent`), 'leaf');
      // another tab and back: still there
      await b.eval(`document.querySelector('nav button[aria-label="Tree"]').click()`);
      await b.waitFor(`document.querySelector('.tnode')`);
      await b.click('nav button', 'Relations');
      await b.waitFor(`document.querySelector('.err-bar') && document.querySelectorAll('.inode').length === 3`);
      // 🧹 clears it (back to the empty state), and ← goes back to where we came from
      await realClick(`document.querySelector('.vtools .clear-all')`);
      await b.waitFor(`document.querySelector('.err-card textarea') && !document.querySelector('.err-bar')`);
      await realClick(`document.querySelector('.err-example')`); // the example builds a trace from a real chain of calls
      await b.waitFor(`document.querySelector('.err-bar') && document.querySelectorAll('.inode').length >= 3`);
      await b.waitFor(`document.querySelector('.inode.k-target')`);
      assert.equal(await b.eval(`document.querySelector('.inode.k-target .ilab').textContent`), 'leaf');
      await realClick(`document.querySelector('.canvas-tools .back')`);
      await b.waitFor(`/^Files/.test(document.querySelector('.pageswitch button.on').textContent)`);
    } finally {
      await b.emulate([]);
    }
  },
);

test(
  'Error page: text that is not a trace, or a trace with none of your files, says so in the box',
  { skip },
  async () => {
    await fresh(`${calls}/?file=file:a.py`, `document.querySelector('.card')`);
    await realClick(`[...document.querySelectorAll('.pageswitch button')].find(x => /Error/.test(x.textContent))`);
    await b.waitFor(`document.querySelector('.err-card textarea')`);
    const paste = (text: string) =>
      b.eval(
        `(() => { const t = document.querySelector('.err-card textarea'); t.focus(); const dt = new DataTransfer(); dt.setData('text', ${JSON.stringify(text)}); t.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); })()`,
      );
    await paste('File "/nowhere/zzz.py", line 1, in x\n  File "/nowhere/yyy.py", line 2, in y');
    await b.waitFor(
      `/none of its files are in this project/.test(document.querySelector('.err-hint')?.innerText ?? '')`,
    );
    assert.equal(await b.eval(`document.querySelectorAll('.inode').length`), 0);
    await b.eval(`document.querySelector('.err-card textarea').value = ''`);
    await paste('hello\nthis is just some words');
    await b.waitFor(`/doesn.t look like a stack trace/.test(document.querySelector('.err-hint')?.innerText ?? '')`);
  },
);

test('The trail marks a folder stop with a folder icon (files and functions have none)', { skip }, async () => {
  await fresh(`${fan}/?file=dir:.`, `document.querySelector('.fpanel')`);
  await b.waitFor(`document.querySelector('.stops .stop')`);
  assert.match(await b.eval<string>(`document.querySelector('.stops .stop').textContent`), /^📁/);
  assert.match(await b.eval<string>(`document.querySelector('.stops .stop').title`), /^Folder/);
  await b.click('.fpanel .fbtn', 'open files');
  await b.waitFor(`document.querySelectorAll('.stops .stop').length >= 1`);
  assert.equal(
    await b.eval(
      `[...document.querySelectorAll('.stops .stop')].filter(s => !s.querySelector('.stop-dir')).every(s => !/^📁/.test(s.textContent))`,
    ),
    true,
  );
});

test(
  'Sync latest code reads the project again: a file added after the page loaded shows up (here a reload within the fresh window keeps the earlier reading, to tell the two apart)',
  { skip },
  async () => {
    process.env.CODEMAP_FRESH_MS = '600000';
    try {
      rmSync('test/.tmp-cap/sync', { recursive: true, force: true });
      mkdirSync('test/.tmp-cap/sync', { recursive: true });
      cpSync('test/fixtures/calls', 'test/.tmp-cap/sync', { recursive: true });
      const { server, port } = await serve('test/.tmp-cap/sync', 0, {}, true);
      servers.push(server);
      const url = `http://127.0.0.1:${port}`;
      const total = () =>
        b.eval<number>(`Number((document.querySelector('.prog .num')?.textContent ?? '').match(/\\/\\s*(\\d+)/)?.[1])`);
      await fresh(`${url}/`, `document.querySelector('.tnode')`);
      const before = await total();
      assert.ok(before > 3, 'the progress pill shows how many code files there are');
      writeFileSync('test/.tmp-cap/sync/added_later.py', 'def extra():\n    return 1\n');
      await b.goto(`${url}/`, `document.querySelector('.tnode')`); // a plain reload: nothing re-read
      assert.equal(await total(), before, 'reload within the fresh window keeps the earlier reading');
      await realClick(`document.querySelector('nav button[title="Sync latest code"]')`);
      await b.waitFor(
        `Number((document.querySelector('.prog .num')?.textContent ?? '').match(/\\/\\s*(\\d+)/)?.[1]) === ${before + 1}`,
      );
    } finally {
      delete process.env.CODEMAP_FRESH_MS;
    }
  },
);

test(
  'The grey hint in the search box rotates through different things to try, and stays put while you use the box',
  { skip },
  async () => {
    await fresh(`${calls}/`, `document.querySelector('.tnode')`);
    const hint = () => b.eval<string>(`document.querySelector('.search input').placeholder`);
    const first = await hint();
    assert.match(first, /^Press \/ to find a file/);
    await b.waitFor(`document.querySelector('.search input').placeholder !== ${JSON.stringify(first)}`, 9000); // it moves on by itself
    const seen = new Set([first, await hint()]);
    await realClick(`document.querySelector('.search input')`); // a real click: the box gets focus
    const held = await hint();
    await b.eval(`new Promise(r => setTimeout(r, 5500))`);
    assert.equal(await hint(), held, 'does not change while the box has focus');
    assert.ok([...seen].every((h) => /^Press \//.test(h)));
  },
);

test(
  'Search box: typing the first letters of a command suggests it, and a typed "/" in front does not matter',
  { skip },
  async () => {
    await fresh(`${calls}/`, `document.querySelector('.tnode')`);
    await b.type('.search input', '/mi');
    await b.waitFor(`document.querySelector('.results .hit.cmd')`);
    assert.match(
      await b.eval<string>(`document.querySelector('.results .hit.cmd').innerText`),
      /missing[\s\S]*do not exist/,
    );
    await b.key('Enter'); // takes the suggestion: the box now says "missing" and its answer shows
    await b.waitFor(
      `document.querySelector('.search input').value === 'missing' && /Nothing used-but-missing|used but not there/.test(document.querySelector('.results')?.innerText ?? '')`,
    );
  },
);

test(
  'Search box: a lone "/" (or a focused empty box) shows the six commands, then one example of a file, a function and an endpoint; no folders',
  { skip },
  async () => {
    await fresh(`${calls}/`, `document.querySelector('.tnode')`);
    await realClick(`document.querySelector('.search input')`);
    await b.waitFor(`document.querySelector('.results.menu')`);
    assert.deepEqual(
      await b.eval(`[...document.querySelectorAll('.results.menu .hit.cmd .lab')].map(x => x.textContent)`),
      ['blast name', 'dead', 'missing', 'path a b', 'error', 'ai'],
    );
    const eg = await b.eval<string[]>(
      `[...document.querySelectorAll('.results.menu .hit.eg .sub')].map(x => x.textContent.split(' · ')[0])`,
    );
    assert.deepEqual(eg, ['file', 'function', 'endpoint'], 'one of each, no folder');
    await b.type('.search input', '/'); // typing the slash gives the same menu
    await b.waitFor(`document.querySelectorAll('.results.menu .hit').length === 9`);
    // a command with a name puts the word in the box; one without runs it
    await realClick(
      `[...document.querySelectorAll('.results.menu .hit.cmd')].find(x => x.querySelector('.lab').textContent === 'dead')`,
    );
    await b.waitFor(
      `document.querySelector('.search input').value === 'dead' && /nothing seems to use|Nothing found/.test(document.querySelector('.results')?.innerText ?? '')`,
    );
  },
);

test('Search box: the error command opens the Error page; an example row opens that thing', { skip }, async () => {
  await fresh(`${calls}/`, `document.querySelector('.tnode')`);
  await realClick(`document.querySelector('.search input')`);
  await b.waitFor(`document.querySelector('.results.menu')`);
  await realClick(
    `[...document.querySelectorAll('.results.menu .hit.cmd')].find(x => x.querySelector('.lab').textContent === 'error')`,
  );
  await b.waitFor(`document.querySelector('.err-card textarea')`);
  await realClick(`document.querySelector('.search input')`);
  await b.waitFor(`document.querySelector('.results.menu .hit.eg')`);
  await realClick(`document.querySelector('.results.menu .hit.eg')`); // the example file opens as a box
  await b.waitFor(`document.querySelector('.react-flow__node-file')`);
});

test(
  'Welcome box: two items per list then "+ N more", and the commands to type, also two then "+ 4 more"',
  { skip },
  async () => {
    await fresh(`${api}/`, `document.querySelector('.start')`);
    const count = (sel: string) => b.eval<number>(`document.querySelectorAll('.start ${sel}').length`);
    assert.ok(
      (await count('.start-btn:not(.cmd):not(.api):not(.ai)')) <= 4,
      'where to begin and the hubs show two each at most',
    );
    assert.equal(await count('.start-btn.cmd'), 2, 'two commands at first');
    assert.equal(await count('.start-btn.ai'), 1, 'and a row for the AI panel');
    assert.match(
      await b.eval<string>(`document.querySelector('.start').innerText`),
      /\/blast[\s\S]*what breaks if you change this file or function[\s\S]*\/dead[\s\S]*dead code/,
    );
    assert.ok(
      await b.eval<boolean>(
        `[...document.querySelectorAll('.start .more-btn')].some(x => x.textContent.includes('+ 4 more'))`,
      ),
      'the commands list offers + 4 more',
    );
    await b.eval(
      `[...document.querySelectorAll('.start .more-btn')].find(x => x.textContent.includes('+ 4 more')).click()`,
    );
    await b.waitFor(`document.querySelectorAll('.start .start-btn.cmd').length === 6`);
    assert.deepEqual(
      await b.eval(`[...document.querySelectorAll('.start .start-btn.cmd b')].map(x => x.textContent)`),
      ['/blast', '/dead', '/missing', '/path', '/error', '/ai'],
    );
    // a command row puts the word in the search box
    await realClick(
      `[...document.querySelectorAll('.start .start-btn.cmd')].find(x => x.textContent.includes('/dead'))`,
    );
    await b.waitFor(`!document.querySelector('.start') && document.querySelector('.search input').value === 'dead'`);
  },
);

test('Error page is reachable even before any file is open (a button on the empty state)', { skip }, async () => {
  await fresh(`${calls}/?tab=relations`, `document.querySelector('.msg')`);
  await b.waitFor(`/Nothing open yet/.test(document.querySelector('.msg')?.innerText ?? '')`);
  await realClick(`[...document.querySelectorAll('.msg button')].find(x => x.textContent.includes('Paste an error'))`);
  await b.waitFor(
    `document.querySelector('.err-card textarea') && [...document.querySelectorAll('.pageswitch button')].some(x => x.textContent === 'Error')`,
  );
});

test(
  'Map: pointing at a file rings what it uses / is used by, with a legend, and draws no lines',
  { skip },
  async () => {
    await fresh(`${fan}/?file=dir:.`, `document.querySelector('.fpanel')`);
    await b.waitFor(`document.querySelectorAll('.mini').length > 5`);
    await b.eval(`new Promise(r => setTimeout(r, 900))`); // let the camera settle before pointing
    assert.equal(
      await b.eval(`!!document.querySelector('.map-legend')`),
      false,
      'no legend while nothing is highlighted',
    );
    await hoverMini('hub.py');
    await b.waitFor(`document.querySelectorAll('.mini.rel-uses').length >= 3`);
    assert.equal(await b.eval(`document.querySelectorAll('.react-flow__edge').length`), 0, 'no lines');
    assert.match(
      await b.eval<string>(`document.querySelector('.map-legend').innerText`),
      /uses[\s\S]*used by[\s\S]*both/,
    );
  },
);

test(
  'Search: a folder result has a second action, "↗ Relations", that shows its files there (the row itself still reveals it in the Tree)',
  { skip },
  async () => {
    await fresh(`${deep}/`, `document.querySelector('.tnode')`);
    await b.type('.search input', 'sub');
    await b.waitFor(`[...document.querySelectorAll('.results .hit')].some(h => h.querySelector('.hit-go'))`);
    assert.equal(
      await b.eval(
        `[...document.querySelectorAll('.results .hit')].filter(h => !h.querySelector('.ic').textContent.includes('📁')).every(h => !h.querySelector('.hit-go'))`,
      ),
      true,
      'only folders have it',
    );
    await realClick(`document.querySelector('.results .hit-go')`);
    await b.waitFor(`document.querySelector('.fpanel')`);
    assert.match(await b.eval<string>(`document.querySelector('nav button.on').textContent`), /Relations/);
  },
);

test(
  'Impact keeps up to 3 questions open, one tab each: the same question reuses its tab, a fourth replaces the oldest, ✕ closes one',
  { skip },
  async () => {
    await fresh(`${calls}/?file=file:a.py`, `document.querySelector('.card')`);
    await b.emulate([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    try {
      const ask = async (q: string) => {
        await b.type('.search input', q);
        await b.waitFor(`document.querySelector('.results .hit.ask')`);
        await b.key('Enter');
        await b.waitFor(`document.querySelector('.impact-banner')`);
        await b.eval(`new Promise(r => setTimeout(r, 300))`);
      };
      const tabs = () =>
        b.eval<string[]>(
          `[...document.querySelectorAll('.pageswitch .itab')].map(x => x.textContent.replace('✕', '').trim())`,
        );
      await ask('blast a.py#top');
      assert.deepEqual(await tabs(), ['Impact'], 'one question: just "Impact"');
      await ask('blast leaf');
      assert.deepEqual(await tabs(), ['Impact · top', 'Impact · leaf']);
      assert.match(await b.eval<string>(`document.querySelector('.pageswitch .itab.on').textContent`), /leaf/);
      await ask('blast leaf');
      assert.equal((await tabs()).length, 2, 'the same question shows its tab again, no new one');
      await ask('blast mid');
      assert.equal((await tabs()).length, 3);
      await ask('blast other');
      assert.deepEqual(
        await tabs(),
        ['Impact · leaf', 'Impact · mid', 'Impact · other'],
        'a fourth replaces the oldest',
      );
      // click a tab: its question shows
      await realClick(`[...document.querySelectorAll('.pageswitch .itab')].find(x => x.textContent.includes('leaf'))`);
      await b.waitFor(`document.querySelector('.inode.k-target .ilab').textContent === 'leaf'`);
      // ✕ closes just that tab
      await realClick(`document.querySelector('.pageswitch .itab.on .x')`);
      await b.waitFor(`document.querySelectorAll('.pageswitch .itab').length === 2`);
      assert.equal(
        await b.eval(`document.querySelector('.impact-banner') !== null`),
        true,
        'still on the Impact page, showing another tab',
      );
    } finally {
      await b.emulate([]);
    }
  },
);

test(
  'Every row in a box has a 💥 (shown when you point at the row, next to </>): one click asks "what breaks if I change this" about what the row points at',
  { skip },
  async () => {
    await fresh(`${calls}/?file=file:a.py`, `document.querySelector('.card .row')`);
    await b.emulate([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    try {
      await b.eval(`new Promise(r => setTimeout(r, 700))`); // the box pops in first
      assert.ok(
        (await b.eval<number>(`document.querySelectorAll('.card .row .blastbtn').length`)) >= 1,
        'rows have it',
      );
      assert.equal(
        await b.eval(`getComputedStyle(document.querySelector('.card .row .blastbtn')).opacity`),
        '0',
        'hidden until you point at the row',
      );
      await hoverBox('.card .row', 'mid');
      await b.waitFor(`getComputedStyle(document.querySelector('.card .row .blastbtn')).opacity === '1'`);
      await realClick(`document.querySelector('.card .row .blastbtn')`);
      await b.waitFor(`document.querySelector('.impact-banner')`);
      assert.equal(
        await b.eval(`document.querySelector('.inode.k-target .ilab').textContent`),
        'mid',
        'it asked about the function the row points at',
      );
      assert.match(await b.eval<string>(`document.querySelector('.pageswitch .itab.on').textContent`), /^Impact/);
    } finally {
      await b.emulate([]);
    }
  },
);

/** The boxes on the canvas as "name@x,y" (flow coordinates, from each box's own transform), sorted. */
const boxes = () =>
  b.eval<string[]>(
    `[...document.querySelectorAll('.react-flow__node-file')].map(n => { const m = /translate\\(([-\\d.]+)px, ([-\\d.]+)px\\)/.exec(n.style.transform); return n.querySelector('.card-head b').textContent + '@' + Math.round(m[1]) + ',' + Math.round(m[2]); }).sort()`,
  );

test(
  'Keeping the canvas across a reload: the boxes you opened come back where you left them, with their arrows and your trail',
  { skip },
  async () => {
    await fresh(`${calls}/?file=file:a.py`, `document.querySelector('.card')`);
    await b.emulate([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    try {
      await b.click('.canvas-tools .visualize'); // a.py > b.py > c.py
      await b.waitFor(`document.querySelectorAll('.react-flow__node-file').length === 3`);
      await b.eval(`new Promise(r => setTimeout(r, 1600))`); // opened, tidied
      const before = await boxes();
      const edgesBefore = await b.eval<number>(`document.querySelectorAll('.react-flow__edge').length`);
      assert.equal(before.length, 3);
      await b.eval(`new Promise(r => setTimeout(r, 1500))`); // written to the server a moment after the last change
      await b.goto(`${calls}/`, `document.querySelector('.tnode')`); // a plain reload: nothing in the address says "a.py"
      assert.equal(await b.eval(`!!document.querySelector('.react-flow__node-file')`), false, 'still on the Tree tab');
      await b.click('nav button', 'Relations');
      await b.waitFor(`document.querySelectorAll('.react-flow__node-file').length === 3`);
      assert.deepEqual(await boxes(), before, 'same boxes, same places');
      await b.waitFor(`document.querySelectorAll('.react-flow__edge').length === ${edgesBefore}`);
      assert.equal(await b.eval(`document.querySelectorAll('.stops .stop').length >= 1`), true, 'the trail is back');
    } finally {
      await b.emulate([]);
    }
  },
);

test(
  'Keeping the canvas across a reload: folders opened on the Map come back too, and what you cleared stays cleared',
  { skip },
  async () => {
    await fresh(`${deep}/?file=dir:.`, `document.querySelector('.fpanel')`);
    await clickChip('a');
    await b.waitFor(`document.querySelectorAll('.fpanel').length === 2`);
    await b.eval(`new Promise(r => setTimeout(r, 1800))`);
    await b.goto(`${deep}/`, `document.querySelector('.tnode')`);
    await b.click('nav button', 'Relations');
    await b.waitFor(`document.querySelectorAll('.fpanel').length === 2`);
    assert.match(await b.eval<string>(`document.querySelector('nav button.on').textContent`), /Relations/);
    // clear: the Map is emptied, and that is what is kept
    await realClick(`document.querySelector('.vtools .clear-all')`);
    await b.waitFor(`document.querySelectorAll('.fpanel').length === 0`);
    await b.eval(`new Promise(r => setTimeout(r, 1800))`);
    await b.goto(`${deep}/`, `document.querySelector('.tnode')`);
    await b.click('nav button', 'Relations');
    await b.eval(`new Promise(r => setTimeout(r, 1200))`);
    assert.equal(await b.eval(`document.querySelectorAll('.fpanel').length`), 0, 'still cleared after a reload');
  },
);

test(
  'Keeping the canvas across a reload: an address that names a file wins over the kept canvas',
  { skip },
  async () => {
    await fresh(`${calls}/?file=file:a.py`, `document.querySelector('.card')`);
    await b.click('.canvas-tools .visualize');
    await b.waitFor(`document.querySelectorAll('.react-flow__node-file').length === 3`);
    await b.eval(`new Promise(r => setTimeout(r, 2200))`);
    await b.goto(`${calls}/?file=file:c.py`, `document.querySelector('.card')`);
    await b.eval(`new Promise(r => setTimeout(r, 600))`);
    assert.deepEqual(
      await b.eval(`[...document.querySelectorAll('.react-flow__node-file .card-head b')].map(x => x.textContent)`),
      ['c.py'],
      'just the file the link names',
    );
  },
);

test(
  "🤖 For AI: a button in the top bar opens a panel with copy-ready MCP setup lines (with this project's path), and Esc or ✕ closes it",
  { skip },
  async () => {
    await fresh(`${calls}/?tab=tree`, `document.querySelector('.tnode')`);
    assert.equal(await b.eval(`document.querySelector('button.tab-ai').getAttribute('aria-label')`), 'AI');
    assert.equal(await b.eval(`!!document.querySelector('.ai-panel')`), false);
    await realClick(`document.querySelector('button.tab-ai')`);
    await b.waitFor(`document.querySelector('.ai-panel .ai-map')`);
    const text = await b.eval<string>(`document.querySelector('.ai-panel').innerText`);
    assert.match(text, /holds no AI/);
    assert.match(text, /claude mcp add codemap -- codemap mcp --dir [^\n]*fixtures[\\/]calls/);
    assert.equal(
      await b.eval(`[...document.querySelectorAll('.ai-code')].length`),
      3,
      'Claude Code, Cursor and VS Code',
    );
    assert.ok(
      await b.eval<boolean>(
        `JSON.parse(document.querySelectorAll('.ai-code')[1].textContent).mcpServers.codemap.args[0] === 'mcp'`,
      ),
      'the Cursor line is valid JSON',
    );
    assert.ok(
      await b.eval<boolean>(
        `JSON.parse(document.querySelectorAll('.ai-code')[2].textContent).servers.codemap.type === 'stdio'`,
      ),
      'and so is the VS Code one',
    );
    assert.match(text, /11 tools/);
    await b.key('Escape');
    await b.waitFor(`!document.querySelector('.ai-panel')`);
    await realClick(`document.querySelector('button.tab-ai')`);
    await b.waitFor(`document.querySelector('.ai-panel')`);
    await realClick(`document.querySelector('.ai-panel .start-x')`);
    await b.waitFor(`!document.querySelector('.ai-panel')`);
  },
);

test(
  '🤖 For AI: the project map preview follows the size you pick, and the AGENTS.md / CLAUDE.md status is shown (the page only copies, it never writes)',
  { skip },
  async () => {
    await fresh(`${deep}/?tab=tree`, `document.querySelector('.tnode')`);
    await realClick(`document.querySelector('button.tab-ai')`);
    await b.waitFor(`document.querySelector('.ai-map')`);
    assert.match(await b.eval<string>(`document.querySelector('.ai-map').innerText`), /^## Project map: deep/);
    const tokens = () =>
      b.eval<number>(`Number(/about (\\d+) tokens/.exec(document.querySelector('.ai-sizes').innerText)[1])`);
    const normal = await tokens();
    await realClick(`[...document.querySelectorAll('.ai-chip')].find(x => x.textContent === 'Small')`);
    await b.waitFor(`document.querySelector('.ai-chip.on').textContent === 'Small'`);
    assert.ok((await tokens()) <= normal, 'a smaller size is not bigger');
    assert.deepEqual(await b.eval(`[...document.querySelectorAll('.ai-files li')].map(x => x.textContent)`), [
      'No AGENTS.md yet.',
      'No CLAUDE.md yet.',
    ]);
    assert.match(
      await b.eval<string>(`document.querySelector('.ai-panel').innerText`),
      /codemap context --write AGENTS\.md/,
    );
    assert.ok(
      await b.eval<boolean>(
        `[...document.querySelectorAll('.ai-copy')].some(x => x.textContent === 'Copy the map') && [...document.querySelectorAll('.ai-copy')].some(x => x.textContent === 'Download .md')`,
      ),
    );
  },
);

test(
  '🤖 For AI: the Welcome box has a row for it, and the ai command in the search box opens it',
  { skip },
  async () => {
    await fresh(`${api}/`, `document.querySelector('.start')`);
    await realClick(`document.querySelector('.start .start-btn.ai')`);
    await b.waitFor(`document.querySelector('.ai-panel') && !document.querySelector('.start:not(.ai-panel)')`);
    await b.key('Escape');
    await b.waitFor(`!document.querySelector('.ai-panel')`);
    await realClick(`document.querySelector('.search input')`);
    await b.waitFor(`document.querySelector('.results.menu')`);
    await realClick(
      `[...document.querySelectorAll('.results.menu .hit.cmd')].find(x => x.querySelector('.lab').textContent === 'ai')`,
    );
    await b.waitFor(`document.querySelector('.ai-panel')`);
  },
);

/** Wait for the download in the Git dialog to finish (ready or failed). On a timeout, say what the page showed and which git ran, so a failure on another machine can be understood from its log. */
async function waitForRepoJob() {
  try {
    await b.waitFor(`document.querySelector('.repo-dialog .repo-job.ready, .repo-dialog .repo-job.error')`, 30000);
  } catch (e) {
    const shown = await b
      .eval<string>(`document.querySelector('.repo-dialog')?.innerText ?? '(no dialog)'`)
      .catch(() => '(page not reachable)');
    const gitVersion = execFileSync('git', ['--version'], { encoding: 'utf8' }).trim();
    throw new Error(`${(e as Error).message}\n  ${gitVersion}\n  the dialog showed:\n${shown}`);
  }
}

/** A small repository with a symlink and a secret file in it, as a bare repo to fetch over file:// (tests only). */
function localRepo(name: string): string {
  const root = resolve('test/.tmp-cap/repos'),
    work = `${root}/w-${name}`,
    bare = `${root}/${name}.git`;
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: 't',
    GIT_AUTHOR_EMAIL: 't@t',
    GIT_COMMITTER_NAME: 't',
    GIT_COMMITTER_EMAIL: 't@t',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_SYSTEM: '/dev/null',
  };
  const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, env, encoding: 'utf8' });
  mkdirSync(`${work}/api`, { recursive: true });
  writeFileSync(`${work}/app.py`, 'from api.util import helper\n\ndef serve():\n    return helper()\n');
  writeFileSync(`${work}/api/util.py`, 'def helper():\n    return 1\n');
  writeFileSync(`${work}/.env`, 'SECRET=1\n');
  symlinkSync('/etc/passwd', `${work}/leak.py`);
  git(work, 'init', '-q', '-b', 'main');
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'x');
  git(root, 'clone', '-q', '--bare', work, bare);
  return `file://${bare}`;
}

test(
  '📂 Open: the button opens a dialog that refuses unsafe links with a reason, and explains that nothing from a repository is run',
  { skip },
  async () => {
    await fresh(`${calls}/?tab=tree`, `document.querySelector('.tnode')`);
    assert.equal(await b.eval(`document.querySelector('button.tab-open').getAttribute('aria-label')`), 'Git');
    await realClick(`document.querySelector('button.tab-open')`);
    await b.waitFor(`document.querySelector('.repo-dialog .repo-url')`);
    assert.equal(await b.eval(`/runs nothing/.test(document.querySelector('.repo-dialog').innerText)`), false); // hidden until the Note is clicked
    await realClick(`document.querySelector('.repo-dialog summary')`);
    assert.match(
      await b.eval<string>(`document.querySelector('.repo-dialog').innerText`),
      /runs nothing from it[\s\S]*Only https and ssh links[\s\S]*git clone/,
    );
    for (const [link, reason] of [
      ['ext::sh -c "touch /tmp/x"', /does not look like a link|Only https and ssh/],
      ['http://github.com/o/r', /Only https and ssh/],
      ['/etc/passwd', /folder path|does not look like a link/],
      ['https://bitbucket.org/o/r/pull-requests/5', /Bitbucket is not supported/],
    ] as const) {
      await b.eval(
        `(() => { const i = document.querySelector('.repo-url'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, ${JSON.stringify(link)}); i.dispatchEvent(new Event('input', { bubbles: true })); })()`,
      );
      await b.eval(`document.querySelector('.repo-go').click()`);
      await b.waitFor(`document.querySelector('.repo-dialog .ai-err')`);
      assert.match(await b.eval<string>(`document.querySelector('.repo-dialog .ai-err').innerText`), reason, link);
    }
    await b.key('Escape');
    await b.waitFor(`!document.querySelector('.repo-dialog')`);
  },
);

test(
  '📂 Open: a pasted link becomes "Open this repository", downloads safely, and opens in its own viewer with a badge; the copy is listed and can be removed',
  { skip },
  async () => {
    process.env.CODEMAP_ALLOW_LOCAL_REPOS = '1';
    try {
      rmSync('test/.tmp-cap/repos', { recursive: true, force: true });
      mkdirSync('test/.tmp-cap/repos', { recursive: true });
      const link = localRepo('demo-app');
      await fresh(`${calls}/?tab=tree`, `document.querySelector('.tnode')`);
      // a real-looking link typed or pasted into the search box is offered as "Open this repository" (and a normal search is left alone)
      await b.type('.search input', 'https://github.com/owner/repo');
      await b.waitFor(`document.querySelector('.results .hit.ask')`);
      assert.match(
        await b.eval<string>(`document.querySelector('.results .hit.ask').innerText`),
        /Open this repository[\s\S]*github\.com\/owner\/repo[\s\S]*nothing from it is run/,
      );
      await b.key('Escape');
      // the download itself, through the dialog, with a local repository (file:// links exist for the tests only)
      await realClick(`document.querySelector('button.tab-open')`);
      await b.waitFor(`document.querySelector('.repo-dialog .repo-url')`);
      await b.type('.repo-url', link);
      await b.eval(`document.querySelector('.repo-go').click()`);
      await waitForRepoJob();
      assert.equal(
        await b.eval(`!!document.querySelector('.repo-job.ready')`),
        true,
        await b.eval<string>(`document.querySelector('.repo-job').innerText`),
      );
      const href = await b.eval<string>(`document.querySelector('.repo-open').href`);
      assert.match(href, /^http:\/\/localhost:\d+\/$/);
      assert.match(await b.eval<string>(`document.querySelector('.repo-recent').innerText`), /demo-app[\s\S]*2 files/);
      // the viewer of the downloaded copy: only the two plain code files; the symlink and the secret are not there; the badge says where it came from
      await b.goto(href, `document.querySelector('.tnode')`);
      await b.waitFor(`document.querySelector('.prog .pname')`);
      assert.equal(await b.eval(`document.querySelector('.prog .pname').textContent`), '🌐 demo-app');
      assert.match(
        await b.eval<string>(`document.querySelector('.prog').title`),
        /commit [0-9a-f]{8}[\s\S]*Sync fetches the latest/,
      );
      assert.match(await b.eval<string>(`document.querySelector('.prog .num').textContent`), /0 \/ 2/);
      assert.equal(await b.eval(`document.title`), 'CodeMap · demo-app'); // not the cache folder's name ("tree")
      assert.equal(await b.eval(`document.querySelector('.start h2 .pn')?.textContent`), 'demo-app');
      const tree = await b.eval<string[]>(`[...document.querySelectorAll('.tnode')].map(n => n.textContent.trim())`);
      assert.ok(
        tree.some((t) => /^[–+]?demo-app/.test(t)),
        `the Tree's root folder carries the repository's name: ${tree}`,
      );
      assert.ok(!tree.some((t) => /^[–+]?tree/.test(t)), `not the cache folder's name: ${tree}`);
      // remove the copy from the list (back on the first page)
      await b.goto(`${calls}/?tab=tree`, `document.querySelector('.tnode')`);
      await realClick(`document.querySelector('button.tab-open')`);
      await b.waitFor(`document.querySelector('.repo-recent li')`);
      await realClick(`document.querySelector('.repo-recent li .linklike')`);
      await b.waitFor(`!document.querySelector('.repo-recent')`);
    } finally {
      delete process.env.CODEMAP_ALLOW_LOCAL_REPOS;
    }
  },
);

test('📂 Open: the Welcome box has a row for it', { skip }, async () => {
  await fresh(`${api}/`, `document.querySelector('.start')`);
  await realClick(`document.querySelector('.start .start-btn.repo')`);
  await b.waitFor(`document.querySelector('.repo-dialog') && !document.querySelector('.start:not(.repo-dialog)')`);
});

/** A git repository with a realistic change (edit, add, remove, rename, a new endpoint, a shell call, uncommitted work), to see in the page. */
function changeRepo(): string {
  const d = resolve('test/.tmp-cap/changes-repo');
  rmSync(d, { recursive: true, force: true });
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
  const git = (...a: string[]) => execFileSync('git', a, { cwd: d, env, encoding: 'utf8' });
  const put = (rel: string, text: string) => {
    mkdirSync(join(d, rel, '..'), { recursive: true });
    writeFileSync(join(d, rel), text);
  };
  git('init', '-q', '-b', 'main');
  put('app/main.py', 'from lib.util import helper, gone_fn\n\n\ndef run():\n    helper()\n    gone_fn()\n');
  put('lib/util.py', 'def helper():\n    return 1\n\n\ndef gone_fn():\n    return 2\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  git('checkout', '-q', '-b', 'feature');
  put('lib/util.py', 'def helper():\n    return 10\n\n\ndef new_fn():\n    return 4\n');
  put(
    'web/api.py',
    'import subprocess\nfrom fastapi import FastAPI\n\napp = FastAPI()\n\n\n@app.get("/new")\ndef handler():\n    subprocess.run(["ls"])\n',
  );
  git('add', '-A');
  git('commit', '-q', '-m', 'feature');
  put('lib/extra.py', 'def extra():\n    return 5\n');
  return d;
}

test(
  '🔀 Changes: a button opens a panel with what the change did, and the Tree colours new and edited files (and folders that hold a change)',
  { skip },
  async () => {
    const { server, port } = await serve(changeRepo(), 0, {}, true);
    servers.push(server);
    await fresh(`http://127.0.0.1:${port}/?tab=tree`, `document.querySelector('.tnode')`);
    assert.equal(await b.eval(`document.querySelector('button.tab-changes').getAttribute('aria-label')`), 'Diff');
    assert.equal(await b.eval(`document.querySelectorAll('.chg-ring').length`), 0, 'nothing is coloured until you ask');
    await realClick(`document.querySelector('button.tab-changes')`);
    await b.waitFor(
      `document.querySelector('.changes-panel .chg-table') || document.querySelector('.changes-panel .ai-err')`,
      30000,
    );
    const text = await b.eval<string>(`document.querySelector('.changes-panel').innerText`);
    assert.match(text, /main \(where this branch started\) → working tree/);
    assert.match(text, /Files\s+2 new · 0 removed · 1 edited/);
    assert.match(text, /Functions and classes\s+3 added · 1 removed · 1 edited/);
    assert.match(text, /API endpoints\s+1 new/);
    assert.match(text, /Broken by this change\s+1/);
    assert.match(text, /an import of a name that does not exist[\s\S]*new shell or process call/);
    // the Tree: new files green, edited orange, folders that hold a change get a dot
    assert.equal(await b.eval(`document.querySelectorAll('.chg-ring.added').length`), 2, 'extra.py and web/api.py');
    assert.equal(await b.eval(`document.querySelectorAll('.chg-ring.edited').length`), 1, 'lib/util.py');
    assert.ok(
      (await b.eval<number>(`document.querySelectorAll('.chg-dot').length`)) >= 2,
      'the folders lib and web hold changes',
    );
    // the overlay can be switched off, and back on
    await realClick(`document.querySelector('.chg-overlay input')`);
    await b.waitFor(`document.querySelectorAll('.chg-ring').length === 0`);
    await realClick(`document.querySelector('.chg-overlay input')`);
    await b.waitFor(`document.querySelectorAll('.chg-ring').length === 3`);
  },
);

/** Like changeRepo, but the change DELETES files: one inside a folder that stays, and a whole folder with a sub-folder. */
function removedRepo(): string {
  const d = resolve('test/.tmp-cap/removed-repo');
  rmSync(d, { recursive: true, force: true });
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
  const git = (...a: string[]) => execFileSync('git', a, { cwd: d, env, encoding: 'utf8' });
  const put = (rel: string, text: string) => {
    mkdirSync(join(d, rel, '..'), { recursive: true });
    writeFileSync(join(d, rel), text);
  };
  git('init', '-q', '-b', 'main');
  put('app/main.py', 'from lib.util import helper\n\n\ndef run():\n    helper()\n');
  put('lib/util.py', 'def helper():\n    return 1\n');
  put('lib/old_util.py', 'def stale():\n    return 2\n');
  put('legacy/report.py', 'def report():\n    return 3\n');
  put('legacy/deep/export.py', 'def export():\n    return 4\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  git('checkout', '-q', '-b', 'cleanup');
  git('rm', '-q', '-r', 'legacy', 'lib/old_util.py');
  git('commit', '-q', '-m', 'remove old code');
  return d;
}

test(
  '🔀 Changes: files a change deleted show in the Tree as faded, italic, dashed ghosts (also a folder that went away, with what was in it); clicking one opens nothing; the overlay switch hides them',
  { skip },
  async () => {
    const { server, port } = await serve(removedRepo(), 0, {}, true);
    servers.push(server);
    await fresh(`http://127.0.0.1:${port}/?tab=tree`, `document.querySelector('.tnode')`);
    assert.equal(await b.eval(`document.querySelectorAll('.tnode.ghost').length`), 0, 'no ghosts until you ask');
    await realClick(`document.querySelector('button.tab-changes')`);
    await b.waitFor(`document.querySelector('.changes-panel .chg-table')`, 30000);
    assert.match(
      await b.eval<string>(`document.querySelector('.changes-panel').innerText`),
      /Files\s+0 new · 3 removed/,
    );
    const ghosts = () =>
      b.eval<string[]>(
        `[...document.querySelectorAll('.tnode.ghost')].map(n => n.querySelector('text.fname, text.dirname').textContent.trim()).sort()`,
      );
    // lib stays (so lib/old_util.py is a ghost beside util.py); legacy is gone altogether (a ghost folder, closed at first)
    await b.waitFor(`document.querySelectorAll('.tnode.ghost').length === 2`);
    assert.deepEqual(await ghosts(), ['legacy (2)', 'old_util.py']);
    // look: faded, dashed outline instead of a fill, italic name
    const look = await b.eval<{ opacity: string; style: string; fill: string }>(
      `(() => { const n = [...document.querySelectorAll('.tnode.ghost')].find(x => x.querySelector('text').textContent.includes('old_util')); return { opacity: getComputedStyle(n).opacity, style: getComputedStyle(n.querySelector('text.fname')).fontStyle, fill: getComputedStyle(n.querySelector('circle:not(.chg-ring)')).fill }; })()`,
    );
    assert.ok(Number(look.opacity) < 0.8, `faded (${look.opacity})`);
    assert.equal(look.style, 'italic', 'the name is italic, so it reads as not really there');
    assert.equal(look.fill, 'none', 'an outline, not a filled dot');
    // the folder opens to show what was in it, all ghosts
    await b.eval(
      `[...document.querySelectorAll('.tnode.ghost')].find(n => n.querySelector('text.dirname')?.textContent.includes('legacy')).dispatchEvent(new MouseEvent('click', { bubbles: true }))`,
    );
    await b.waitFor(`document.querySelectorAll('.tnode.ghost').length === 4`); // legacy, deep (2), report.py, old_util.py
    assert.deepEqual(await ghosts(), ['deep (1)', 'legacy', 'old_util.py', 'report.py']);
    // folders holding a deletion get the change dot, and the real files are not marked as ghosts
    assert.ok((await b.eval<number>(`document.querySelectorAll('.chg-dot').length`)) >= 1);
    assert.equal(
      await b.eval(
        `[...document.querySelectorAll('.tnode:not(.ghost) text.fname')].map(t => t.textContent).includes('util.py')`,
      ),
      true,
    );
    // a ghost file is not a way into the Relations view: a click says so and stays on the Tree
    await b.eval(
      `[...document.querySelectorAll('.tnode.ghost')].find(n => n.querySelector('text.fname')?.textContent.includes('report')).dispatchEvent(new MouseEvent('click', { bubbles: true }))`,
    );
    await b.waitFor(`document.querySelector('.tb-note')`);
    assert.match(await b.eval<string>(`document.querySelector('.tb-note').textContent`), /removed in this change/);
    assert.equal(await b.eval(`document.querySelector('.react-flow__node') === null`), true, 'nothing was opened');
    // the overlay switch hides ghosts like the other colours
    await realClick(`document.querySelector('.chg-overlay input')`);
    await b.waitFor(`document.querySelectorAll('.tnode.ghost').length === 0`);
    await realClick(`document.querySelector('.chg-overlay input')`);
    await b.waitFor(`document.querySelectorAll('.tnode.ghost').length >= 2`);
  },
);

test(
  '🔀 Changes: opening a changed file shows an EDITED / NEW badge and stripes on the functions that changed; 💥 on an edited function shows what it could break',
  { skip },
  async () => {
    const { server, port } = await serve(changeRepo(), 0, {}, true);
    servers.push(server);
    await b.emulate([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    try {
      await fresh(`http://127.0.0.1:${port}/?file=file:lib/util.py`, `document.querySelector('.card')`);
      await realClick(`document.querySelector('button.tab-changes')`);
      await b.waitFor(`document.querySelector('.changes-panel .chg-table')`, 30000);
      await b.waitFor(`document.querySelector('.card .chg-badge')`);
      assert.equal(await b.eval(`document.querySelector('.card .chg-badge').textContent`), 'EDITED');
      await b.click('.filters > button');
      await b.click('.opt', 'Defined here');
      await b.click('.filters > button');
      await b.eval(`document.querySelectorAll('.card .toggle').forEach(e => e.click()); 0`);
      await b.waitFor(`document.querySelectorAll('.card .row.def').length === 2`);
      assert.deepEqual(
        await b.eval(
          `[...document.querySelectorAll('.card .row.def')].map(r => r.className.match(/chg-(edited|added)/)?.[1] ?? '-')`,
        ),
        ['edited', 'added'],
        'helper was edited, new_fn is new',
      );
      // "What the edits could break": 💥 opens the Impact page for that function
      await b.waitFor(`document.querySelector('.changes-panel .chg-blast')`);
      await realClick(`document.querySelector('.changes-panel .chg-blast')`);
      await b.waitFor(`document.querySelector('.impact-banner')`);
      assert.equal(await b.eval(`document.querySelector('.inode.k-target .ilab').textContent`), 'helper');
    } finally {
      await b.emulate([]);
    }
  },
);

test(
  '🔀 Changes: a revision CodeMap does not know, or a folder that is not a git repository, gets a plain explanation',
  { skip },
  async () => {
    const { server, port } = await serve(changeRepo(), 0, {}, true);
    servers.push(server);
    await fresh(`http://127.0.0.1:${port}/?tab=tree`, `document.querySelector('.tnode')`);
    await realClick(`document.querySelector('button.tab-changes')`);
    await b.waitFor(`document.querySelector('.changes-panel .chg-table')`, 30000);
    await b.eval(
      `(() => { const i = document.querySelector('.chg-base input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'no-such-branch'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`,
    );
    await b.eval(`document.querySelector('.chg-base button').click()`);
    await b.waitFor(`document.querySelector('.changes-panel .ai-err')`);
    assert.match(
      await b.eval<string>(`document.querySelector('.changes-panel .ai-err').innerText`),
      /does not know "no-such-branch"/,
    );
    assert.equal(
      await b.eval(`document.querySelectorAll('.chg-ring').length`),
      0,
      'a failed comparison colours nothing',
    );
    const { mkdtempSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const plain = mkdtempSync(`${tmpdir()}/cm-plain-`);
    writeFileSync(`${plain}/a.py`, 'x = 1\n');
    const s2 = await serve(plain, 0, {}, true);
    servers.push(s2.server);
    try {
      await fresh(`http://127.0.0.1:${s2.port}/?tab=tree`, `document.querySelector('.tnode')`);
      await realClick(`document.querySelector('button.tab-changes')`);
      await b.waitFor(`document.querySelector('.changes-panel .ai-err')`, 20000);
      assert.match(
        await b.eval<string>(`document.querySelector('.changes-panel .ai-err').innerText`),
        /not inside a git repository/,
      );
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
  },
);

test(
  'Back arrow: sits on the canvas toolbar (a floating arrow on other tabs), goes back through tabs; the browser Back does the same',
  { skip },
  async () => {
    await fresh(`${prefix}/`, `document.querySelector('.tnode')`);
    const back = `document.querySelector('button.back')`;
    const onTab = (name: string) =>
      b.waitFor(
        `new RegExp(${JSON.stringify(name)}).test(((document.querySelector('nav button.on')?.getAttribute('aria-label') ?? '') + ' ' + (document.querySelector('nav button.on')?.textContent ?? '')))`,
      );
    assert.equal(await b.eval(`${back} === null`), true, 'no way back at the very first step');
    assert.equal(
      await b.eval(`document.querySelector('nav .back-btn') === null`),
      true,
      'and none in the top bar any more',
    );
    await b.click('nav button', 'Relations');
    await onTab('Relations');
    await b.waitFor(`${back} !== null`); // on the (empty) canvas page
    await b.click('nav button', 'API');
    await onTab('API');
    assert.equal(
      await b.eval(`document.querySelector('main > .floating-back') !== null`),
      true,
      'a floating arrow on the API tab',
    );
    await b.click('button.back'); // API -> Relations
    await onTab('Relations');
    await browserBack(); // the browser's own Back button: Relations -> Tree
    await onTab('Tree');
    await b.waitFor(`${back} === null`); // back at the very first step
    // opening a file from the tree is a step too: back returns to the tree; on the canvas the arrow is on the toolbar
    await b.clickSvg('.tnode', 'main.py');
    await b.waitFor(`document.querySelector('.canvas-tools .back')`);
    await b.click('.canvas-tools .back');
    await b.waitFor(
      `document.querySelector('.tnode') && /Tree/.test(((document.querySelector('nav button.on')?.getAttribute('aria-label') ?? '') + ' ' + (document.querySelector('nav button.on')?.textContent ?? '')))`,
    );
  },
);

test('Back, then the Relations tab: the canvas you had is still there (boxes are not lost)', { skip }, async () => {
  await fresh(`${prefix}/`, `document.querySelector('.tnode')`);
  const nodes = `document.querySelectorAll('.react-flow__node').length`;
  const pos = () =>
    b.eval<string>(
      `[...document.querySelectorAll('.react-flow__node')].map(n => n.dataset.id + n.style.transform).join('|')`,
    );
  await b.clickSvg('.tnode', 'main.py');
  await b.waitFor(`document.querySelector('.card')`);
  await b.click('.open-all', 'open all');
  await b.waitFor(`${nodes} === 3`);
  await b.eval(`new Promise(r => setTimeout(r, 1200))`);
  const before = await pos();
  await b.click('.canvas-tools .back'); // ← to the Tree (the step before you opened anything)
  await b.waitFor(`document.querySelector('.tnode')`);
  await b.click('nav button', 'Relations'); // ...and straight back to Relations
  await b.waitFor(`${nodes} === 3`); // not "Nothing open yet"
  await b.eval(`new Promise(r => setTimeout(r, 900))`);
  assert.equal(await pos(), before, 'same boxes in the same places');
});

test('Undo: reverses opening (a whole "open all" is one step), closing, clearing and dragging', { skip }, async () => {
  await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.card')`);
  const nodes = `document.querySelectorAll('.react-flow__node').length`;
  const undo = `document.querySelector('.canvas-tools .undo')`;
  assert.equal(await b.eval(`${undo}.disabled`), true, 'a fresh canvas has nothing to undo');
  await b.click('.open-all', 'open all');
  await b.waitFor(`${nodes} === 3`);
  await b.eval(`new Promise(r => setTimeout(r, 900))`);
  await b.click('.canvas-tools .undo');
  await b.waitFor(`${nodes} === 1`); // both opened boxes went in one step
  assert.equal(await b.eval(`${undo}.disabled`), true, 'and that was the only step');

  await b.click('.open-all', 'open all');
  await b.waitFor(`${nodes} === 3`);
  await b.eval(`new Promise(r => setTimeout(r, 900))`);
  await b.eval(`document.querySelectorAll('.react-flow__node')[1].querySelector('.open-all.close').click()`); // close a box
  await b.waitFor(`${nodes} === 2`);
  await b.eval(`new Promise(r => setTimeout(r, 400))`);
  await b.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true }))`); // Ctrl+Z
  await b.waitFor(`${nodes} === 3`);

  await b.eval(`new Promise(r => setTimeout(r, 400))`);
  await b.click('.clear-all'); // clear everything...
  await b.waitFor(`${nodes} === 0 && document.querySelector('.msg .undo')`); // ...the Undo is still reachable
  await b.click('.msg .undo');
  await b.waitFor(`${nodes} === 3`);

  // a drag is one step too: undo puts the box back where it was
  await b.eval(`new Promise(r => setTimeout(r, 900))`);
  const pos = () =>
    b.eval<string>(`[...document.querySelectorAll('.react-flow__node')].map(n => n.style.transform).join('|')`);
  const before = await pos();
  const h = await b.eval<{ x: number; y: number }>(
    `(() => { const r = document.querySelectorAll('.react-flow__node')[1].querySelector('.card-head').getBoundingClientRect(); return { x: r.x + 120, y: r.y + r.height / 2 }; })()`,
  );
  await b.drag(h.x, h.y, h.x + 40, h.y + 60);
  assert.notEqual(await pos(), before, 'the drag moved a box');
  await b.click('.canvas-tools .undo');
  await b.waitFor(
    `[...document.querySelectorAll('.react-flow__node')].map(n => n.style.transform).join('|') === ${JSON.stringify(before)}`,
  );
});

test('Visualize all opens everything the boxes use and tidies it, as ONE undo step', { skip }, async () => {
  await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.card')`);
  const nodes = `document.querySelectorAll('.react-flow__node').length`;
  await b.click('.canvas-tools .visualize');
  await b.waitFor(`${nodes} === 3`);
  assert.equal(await b.eval(`document.querySelectorAll('.ask').length`), 0, 'a few files never ask');
  await b.eval(`new Promise(r => setTimeout(r, 1500))`); // opened, measured, tidied
  await b.click('.canvas-tools .undo');
  await b.waitFor(`${nodes} === 1`);
  assert.equal(
    await b.eval(`document.querySelector('.canvas-tools .undo').disabled`),
    true,
    'opening and tidying were one step',
  );
});

test(
  '"open all" turns into a disabled "✓ all open" once everything the box uses is on the canvas',
  { skip },
  async () => {
    await fresh(`${chain}/?file=file:c1.py`, `document.querySelector('.card')`);
    const btn = `[...document.querySelectorAll('.react-flow__node')].find(n => n.querySelector('.card-head b').textContent === 'c1.py').querySelector('.card-head .open-all:not(.codebtn-head):not(.close)')`;
    assert.equal(await b.eval(`${btn}.textContent`), 'open all (1)');
    await b.eval(`${btn}.click()`);
    await b.waitFor(`document.querySelectorAll('.react-flow__node').length === 2`);
    await b.waitFor(`${btn}.textContent === '✓ all open'`);
    assert.equal(await b.eval(`${btn}.disabled`), true);
    assert.match(await b.eval<string>(`${btn}.title`), /already open/);
  },
);

test(
  'Visualize all follows the chain: one click opens what the file uses, what those use, and so on (not one level per click)',
  { skip },
  async () => {
    await fresh(`${chain}/?file=file:c1.py`, `document.querySelector('.card')`);
    const names = `[...document.querySelectorAll('.react-flow__node .card-head b')].map(x => x.textContent).sort().join(',')`;
    await b.click('.canvas-tools .visualize');
    await b.waitFor(`${names} === 'c1.py,c2.py,c3.py,c4.py'`);
    await b.eval(`new Promise(r => setTimeout(r, 1500))`); // opened, measured, tidied
    await b.waitFor(`document.querySelectorAll('.react-flow__edge').length >= 3`); // c1 > c2 > c3 > c4, all joined
    await b.click('.canvas-tools .undo'); // still ONE undo step for the whole chain
    await b.waitFor(`${names} === 'c1.py'`);
  },
);

test('A big "open all" asks first: the 12 most used, all of them, or cancel', { skip }, async () => {
  await fresh(`${fan}/?file=file:hub.py`, `document.querySelector('.card')`);
  const nodes = `document.querySelectorAll('.react-flow__node').length`;
  const has = (name: string) =>
    `[...document.querySelectorAll('.react-flow__node .card-head b')].some(x => x.textContent === ${JSON.stringify(name)})`;
  await b.click('.open-all', 'open all');
  await b.waitFor(`document.querySelector('.ask')`);
  assert.match(await b.eval<string>(`document.querySelector('.ask').innerText`), /15 new boxes/);
  assert.equal(await b.eval(nodes), 1, 'nothing opened yet');
  await b.click('.ask-no');
  await b.waitFor(`!document.querySelector('.ask')`);
  assert.equal(await b.eval(nodes), 1, 'cancel opens nothing');

  await b.click('.open-all', 'open all');
  await b.waitFor(`document.querySelector('.ask')`);
  await b.click('.ask-top');
  await b.waitFor(`${nodes} === 13`); // hub + the 12 most used
  assert.equal(await b.eval(has('m15.py')), true, 'the most used is in');
  assert.equal(await b.eval(has('m14.py')), true);
  assert.equal(await b.eval(has('m13.py')), false, 'one of the least used is left out');
  assert.equal(await b.eval(`document.querySelectorAll('.ask').length`), 0);

  await b.eval(`new Promise(r => setTimeout(r, 400))`);
  await b.click('.open-all', 'open all'); // 3 files left: opens at once, no question
  await b.waitFor(`${nodes} === 16`);
  assert.equal(await b.eval(`document.querySelectorAll('.ask').length`), 0);

  await fresh(`${fan}/?file=file:hub.py`, `document.querySelector('.card')`);
  await b.click('.canvas-tools .visualize');
  await b.waitFor(`document.querySelector('.ask')`);
  await b.click('.ask-all');
  await b.waitFor(`${nodes} === 16`);
});

test(
  'Leaving the Relations tab keeps your canvas: boxes, positions, camera and undo come back (also via the ← arrow)',
  { skip },
  async () => {
    await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.card')`);
    const nodes = `document.querySelectorAll('.react-flow__node').length`;
    const tab = (name: string) => (name === 'Tree' ? b.click('nav .tab-tree') : b.click('nav button', name));
    const snapshot = () =>
      b.eval<string>(
        `JSON.stringify({ pos: [...document.querySelectorAll('.react-flow__node')].map(n => [n.dataset.id, n.style.transform]), vp: document.querySelector('.react-flow__viewport').style.transform, edges: document.querySelectorAll('.react-flow__edge').length })`,
      );
    await b.click('.open-all', 'open all');
    await b.waitFor(`${nodes} === 3`);
    await b.eval(`new Promise(r => setTimeout(r, 1000))`);
    const h = await b.eval<{ x: number; y: number }>(
      `(() => { const r = document.querySelectorAll('.react-flow__node')[1].querySelector('.card-head').getBoundingClientRect(); return { x: r.x + 120, y: r.y + r.height / 2 }; })()`,
    );
    await b.drag(h.x, h.y, h.x + 60, h.y + 70); // arrange it your own way
    await b.eval(`new Promise(r => setTimeout(r, 900))`);
    const before = await snapshot();

    await tab('Tree');
    await b.waitFor(`document.querySelector('.tnode')`);
    await tab('API');
    await b.waitFor(`/API/.test(document.querySelector('nav button.on')?.textContent ?? '')`);
    await tab('Relations');
    await b.waitFor(`${nodes} === 3`); // not rebuilt from one box
    await b.eval(`new Promise(r => setTimeout(r, 900))`);
    assert.equal(await snapshot(), before, 'same boxes, same places, same camera, same arrows');
    assert.equal(
      await b.eval(`document.querySelector('.canvas-tools .undo').disabled`),
      false,
      'and your undo steps survived',
    );

    const onTab = (name: string) =>
      b.waitFor(
        `new RegExp(${JSON.stringify(name)}).test(((document.querySelector('nav button.on')?.getAttribute('aria-label') ?? '') + ' ' + (document.querySelector('nav button.on')?.textContent ?? '')))`,
      );
    await b.click('button.back');
    await onTab('API'); // ← : Relations -> API
    await b.click('button.back');
    await onTab('Tree'); // ← : API -> Tree
    await b.click('button.back');
    await onTab('Relations'); // ← : Tree -> your first Relations view
    await b.waitFor(`${nodes} === 3`);
    await b.eval(`new Promise(r => setTimeout(r, 900))`);
    assert.equal(await snapshot(), before, 'going back all the way finds the canvas as you left it');

    // picking a file from the tree is a fresh start (the old canvas is not forced on you)
    await tab('Tree');
    await b.waitFor(`document.querySelector('.tnode')`);
    await b.clickSvg('.tnode', 'main.py');
    await b.waitFor(`${nodes} === 1`);
    assert.equal(await b.eval(`document.querySelector('.canvas-tools .undo').disabled`), true);
  },
);

test('arrows never sit on top of a box header (their invisible click area is off)', { skip }, async () => {
  await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.card')`);
  await b.click('.open-all', 'open all');
  await b.waitFor(`document.querySelectorAll('.react-flow__node').length === 3`);
  await b.eval(`new Promise(r => setTimeout(r, 600))`);
  const hit =
    await b.eval<string>(`(() => { const n = document.querySelectorAll('.react-flow__node')[1]; const r = n.querySelector('.card-head').getBoundingClientRect();
    const e = document.elementFromPoint(r.x + 20, r.y + r.height / 2); return e && n.contains(e) ? 'box' : (e?.getAttribute('class') ?? 'nothing'); })()`);
  assert.equal(hit, 'box');
});

test('Start here: a first visit shows a friendly summary with a best-guess starting file', { skip }, async () => {
  await fresh(`${api}/`, `document.querySelector('.start')`);
  const text = await b.eval<string>(`document.querySelector('.start').innerText`);
  assert.match(text, /Welcome to\s+api/);
  assert.match(text, /\d+ code files? in \d+ folders/);
  assert.match(text, /Where to begin/);
  assert.match(text, /gosvc\/main\.go/); // it has the main() function
  assert.match(text, /API endpoints?/);
  assert.ok(
    (await b.eval<number>(`document.querySelectorAll('.start-btn.primary').length`)) === 1,
    'one obvious next step',
  );
});

test(
  'Start here: the starting-file button opens that file in Relations and the panel goes away',
  { skip },
  async () => {
    await fresh(`${api}/`, `document.querySelector('.start')`);
    await b.click('.start-btn.primary');
    await b.waitFor(`document.querySelector('.card')`);
    assert.match(await activeTab(), /Relations/);
    assert.match(await b.eval<string>(`document.querySelector('.card .card-head b').textContent`), /main\.go/);
    await b.click('nav .tab-tree');
    assert.equal(await b.eval(`!!document.querySelector('.start')`), false, 'stays closed once you have used it');
  },
);

test(
  'Start here: "Explore on my own" closes it until the next reload, and 🏠 Home brings it back',
  { skip },
  async () => {
    await fresh(`${api}/`, `document.querySelector('.start')`);
    await b.click('.start-own');
    await b.waitFor(`!document.querySelector('.start')`);
    await sleep(500);
    await b.click('nav button', '🏠'); // Home brings it back
    await b.waitFor(`document.querySelector('.start')`);
    await b.click('.start-own');
    await b.waitFor(`!document.querySelector('.start')`);
    await b.goto(`${api}/`, `document.querySelector('.start')`); // a reload shows it again
  },
);

test('Start here: not shown when a link already points somewhere (deep links, ?tab=)', { skip }, async () => {
  await fresh(`${api}/?file=file:gosvc/main.go`, `document.querySelector('.card')`);
  assert.equal(await b.eval(`!!document.querySelector('.start')`), false);
  await fresh(`${api}/?tab=api`, `document.querySelector('.apinode')`);
  assert.equal(await b.eval(`!!document.querySelector('.start')`), false);
});

test(
  'Start here: the API button opens the API tab; the empty Relations page offers a way back to it',
  { skip },
  async () => {
    await fresh(`${api}/`, `document.querySelector('.start')`);
    await b.click('.start-btn.api');
    await b.waitFor(`document.querySelector('.apinode')`);
    assert.match(await activeTab(), /API/);
    await fresh(`${api}/`, `document.querySelector('.start')`);
    await b.click('.start-own');
    await b.click('nav button', 'Relations');
    await b.click('.msg .tool', 'Not sure where to start');
    await b.waitFor(`document.querySelector('.start')`);
    assert.match(await activeTab(), /Tree/);
  },
);

const clickCode = (rowText: string, scope = '.card .row') =>
  b.eval(
    `(() => { const r = [...document.querySelectorAll(${JSON.stringify(scope)})].find(x => x.textContent.includes(${JSON.stringify(rowText)})); if (!r) return false; r.querySelector('.codebtn').click(); return true; })()`,
  );

test('Code drawer: </> on a row shows the highlighted definition next to the line that uses it', { skip }, async () => {
  await fresh(`${gopkg}/?file=file:a.go`, `document.querySelector('.card .row.flatrow')`);
  assert.equal(await clickCode('helper'), true);
  await b.waitFor(`document.querySelector('.drawer .code .src')`);
  const head = await b.eval<string>(`document.querySelector('.drawer header').innerText`);
  assert.match(head, /helper/);
  assert.match(head, /b\.go/);
  assert.match(head, /lines 12–12/);
  await b.waitFor(`document.querySelectorAll('.drawer .code').length === 2`); // call site + definition
  const text = await b.eval<string>(`document.querySelector('.drawer .dbody').innerText`);
  assert.match(text, /Where it's called\s*a\.go/);
  assert.match(text, /What it does\s*b\.go/); // each section says which file it is from
  assert.match(await b.eval<string>(`document.querySelector('.drawer .ln.focus').innerText`), /helper\(1\)/); // the exact calling line in a.go
  assert.match(
    await b.eval<string>(`[...document.querySelectorAll('.drawer .code')].pop().innerText`),
    /func helper\(n int\)/,
  );
  assert.ok(
    (await b.eval<number>(`document.querySelectorAll('.drawer .hljs-keyword').length`)) > 0,
    'syntax highlighted',
  );
});

test(
  'Code drawer: closes with Esc or ✕; "Show the whole file" widens it and marks the function',
  { skip },
  async () => {
    await fresh(`${gopkg}/?file=file:a.go`, `document.querySelector('.card .row.flatrow')`);
    await clickCode('helper');
    await b.waitFor(`document.querySelectorAll('.drawer .code').length === 2`);
    const defLines = `[...document.querySelectorAll('.drawer .code')].pop().querySelectorAll('.ln').length`;
    assert.equal(await b.eval(defLines), 1, 'just the one-line function');
    await b.click('.drawer .chip-link', 'whole file');
    await b.waitFor(`${defLines} > 5`);
    assert.ok(
      (await b.eval<number>(`document.querySelectorAll('.drawer .ln.mark').length`)) >= 1,
      'the function is still marked inside the file',
    );
    await b.click('.drawer .chip-link', 'Just this one');
    await b.waitFor(`${defLines} === 1`);
    await b.key('Escape');
    await b.waitFor(`!document.querySelector('.drawer')`);
    await clickCode('helper');
    await b.waitFor(`document.querySelector('.drawer')`);
    await b.click('.drawer .start-x');
    await b.waitFor(`!document.querySelector('.drawer')`);
  },
);

test('Code drawer: "Defined here" rows open the code of a class with its whole body', { skip }, async () => {
  await fresh(`${methods}/?file=file:ts/lib.ts`, `document.querySelector('.card')`);
  await b.click('.filters > button');
  await b.click('.opt', 'Defined here');
  await b.click('.toggle', 'Defined here');
  await b.waitFor(`document.querySelector('.card .row.def')`);
  assert.equal(await clickCode('Widget', '.card .row.def'), true); // first match: the class itself
  await b.waitFor(`document.querySelector('.drawer .code .src')`);
  assert.match(await b.eval<string>(`document.querySelector('.drawer header').innerText`), /lines 2–7/);
  assert.equal(await b.eval(`document.querySelectorAll('.drawer .code .ln').length`), 6);
  assert.equal(
    await b.eval(
      `!!document.querySelector('.drawer .dbody h4') && /Where it's called/.test(document.querySelector('.drawer .dbody').innerText)`,
    ),
    false,
    'no call site when it was not opened from a caller',
  );
  assert.ok(
    await b
      .eval<string>(`document.querySelector('.drawer footer a').getAttribute('href')`)
      .then((h) => /^vscode:\/\/file\/.*\/ts\/lib\.ts:2$/.test(h)),
    'open in editor link',
  );
});

test('Code drawer: a row without a specific symbol shows the file from the top', { skip }, async () => {
  await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.card .row.flatrow')`);
  assert.equal(await clickCode('items'), true);
  await b.waitFor(`document.querySelector('.drawer .code .src')`);
  const head = await b.eval<string>(`document.querySelector('.drawer header').innerText`);
  assert.match(head, /items\.py/);
  assert.match(await b.eval<string>(`document.querySelector('.drawer .dbody').innerText`), /The file/);
  assert.match(await b.eval<string>(`[...document.querySelectorAll('.drawer .code')].pop().innerText`), /APIRouter/);
});

test('Code drawer: a file that cannot be read gives a kind message, not a blank panel', { skip }, async () => {
  await fresh(`${gopkg}/?file=file:a.go`, `document.querySelector('.card .row.flatrow')`);
  // break the request the drawer will make: pretend the file vanished
  await b.eval(
    `const f = window.fetch; window.fetch = (u, ...r) => String(u).startsWith('/source') ? Promise.resolve(new Response(JSON.stringify({ error: 'not a code file of this project' }), { status: 404 })) : f(u, ...r)`,
  );
  await clickCode('helper');
  await b.waitFor(`document.querySelector('.drawer .code-problem')`);
  assert.match(
    await b.eval<string>(`document.querySelector('.drawer .code-problem').innerText`),
    /Couldn't read this file[\s\S]*Sync latest code/,
  );
});

// ───────────────────────── trail ─────────────────────────
const stops = `[...document.querySelectorAll('.trail .stop')].map(x => x.textContent)`;
const clickRow = (text: string) =>
  b.eval(
    `[...document.querySelectorAll('.card .row.flatrow')].find(r => r.textContent.includes(${JSON.stringify(text)})).click()`,
  );

test('Trail: records the path you click through, and "open all" is not a step', { skip }, async () => {
  await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.trail .stop')`);
  assert.deepEqual(await b.eval(stops), ['main.py']);
  await b.click('.open-all', 'open all'); // two files opened at once...
  await b.waitFor(`document.querySelectorAll('.react-flow__node').length === 3`);
  assert.deepEqual(await b.eval(stops), ['main.py'], '...but you did not follow either');
  await b.click('.clear-all');
  await b.waitFor(`document.querySelectorAll('.trail .stop').length === 0`); // (clear also forgets the trail)
  await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.trail .stop')`);
  await clickRow('items');
  await b.waitFor(`document.querySelectorAll('.trail .stop').length === 2`);
  assert.deepEqual(await b.eval(stops), ['main.py', 'items.py']);
  assert.match(await b.eval<string>(`document.querySelector('.trail .stop.cur').textContent`), /items\.py/);
});

test(
  'Trail: back and forward (buttons and Alt+Shift+arrows) move between stops and mark that box',
  { skip },
  async () => {
    await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.trail .stop')`);
    await clickRow('items');
    await b.waitFor(`document.querySelectorAll('.trail .stop').length === 2`);
    const cur = `document.querySelector('.trail .stop.cur').textContent`;
    const marked = `document.querySelector('.react-flow__node.selected')?.textContent ?? ''`;
    await b.click('.trail .tool.tiny', '‹');
    await b.waitFor(`/main\.py/.test(${cur})`);
    await b.waitFor(`/main\.py/.test(${marked})`); // the box has the yellow halo
    assert.equal(
      await b.eval(`document.querySelectorAll('.trail .tool.tiny')[0].disabled`),
      true,
      'nothing before the first stop',
    );
    await b.click('.trail .tool.tiny', '›');
    await b.waitFor(`/items\.py/.test(${cur})`);
    await b.eval(
      `window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, shiftKey: true }))`,
    );
    await b.waitFor(`/main\.py/.test(${cur})`);
    await b.eval(
      `window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true, shiftKey: true }))`,
    );
    await b.waitFor(`/items\.py/.test(${cur})`);
  },
);

test(
  'Trail: a stop whose box you closed reopens when you click it; going back then somewhere new drops the old forward steps',
  { skip },
  async () => {
    await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.trail .stop')`);
    await clickRow('items');
    await b.waitFor(`document.querySelectorAll('.trail .stop').length === 2`);
    await b.eval(
      `[...document.querySelectorAll('.react-flow__node')].find(n => n.textContent.includes('items.py') && n.querySelector('.card-head b')?.textContent === 'items.py').querySelector('.open-all.close').click()`,
    );
    await b.waitFor(`document.querySelectorAll('.react-flow__node').length === 1`);
    await b.click('.trail .stop', 'items.py'); // the stop is still there; the box comes back
    await b.waitFor(`document.querySelectorAll('.react-flow__node').length === 2`);
    await b.click('.trail .stop', 'main.py'); // back to the start...
    await b.waitFor(`/main\.py/.test(document.querySelector('.trail .stop.cur').textContent)`);
    await clickRow('bp'); // ...and somewhere new
    await b.waitFor(`document.querySelectorAll('.trail .stop').length === 2 && ${stops}[1].includes('bp.py')`);
    const after = await b.eval<string[]>(stops);
    assert.equal(after[0], 'main.py');
    assert.ok(after[1].includes('bp'), after[1]); // a clicked symbol shows its name, with the file small
    assert.ok(!after.some((t) => t.includes('items')), 'items.py was a forward step: gone');
  },
);

// ───────────────────────── explored progress ─────────────────────────
const pill = `(document.querySelector('.prog .num')?.textContent ?? '')`;

test(
  'Progress: the header pill counts the code files you have opened, once each, and not other files',
  { skip },
  async () => {
    await fresh(`${ov}/?file=file:js/app.js`, `document.querySelector('.card')`);
    await b.waitFor(`${pill}.includes('1 / 7')`);
    await sleep(500);
    await b.goto(`${ov}/?file=file:js/app.js`, `document.querySelector('.card')`); // reload: remembered, and opening it again doesn't double count
    await b.waitFor(`${pill}.includes('1 / 7')`);
    await fresh(`${ov}/?file=file:docs/readme.md`, `document.querySelector('.card')`);
    await b.eval(`new Promise(r => setTimeout(r, 400))`);
    assert.ok((await b.eval<string>(pill)).includes('0 / 7')); // a markdown file is not code
  },
);

test('Progress: explored files and folders get rings in the tree', { skip }, async () => {
  await fresh(`${ov}/?file=file:js/app.js`, `document.querySelector('.card')`);
  await b.click('.open-all', 'open all'); // opens other.js and util.js too: 3 of the 4 files in js/
  await b.waitFor(`${pill}.includes('3 / 7')`);
  await b.click('nav .tab-tree');
  await b.waitFor(`document.querySelectorAll('.tnode.explored').length === 3`);
  assert.equal(
    await b.eval(
      `[...document.querySelectorAll('.tnode .ring title')].some(t => t.textContent === '3 of 4 files explored')`,
    ),
    true,
    'the js folder shows a ring: 3 of its 4 files',
  );
  assert.equal(
    await b.eval(
      `[...document.querySelectorAll('.tnode .ring title')].some(t => t.textContent === '3 of 7 files explored')`,
    ),
    true,
    'and the whole project: 3 of 7',
  );
  assert.equal(await b.eval(`!!document.querySelector('.tnode .ring.full')`), false, 'not complete yet (3 of 4)');
});

test(
  'Progress: finishing a folder celebrates once (toast + gold ring); the Welcome card has no progress bar',
  { skip },
  async () => {
    await fresh(`${ov}/?file=file:js/app.js`, `document.querySelector('.card')`);
    await b.click('.open-all', 'open all');
    await b.waitFor(`${pill}.includes('3 / 7')`);
    assert.equal(await b.eval(`!!document.querySelector('.toast')`), false, 'no party yet');
    await search('third.js'); // the last file of js/
    await b.waitFor(`document.querySelector('.toast')`);
    assert.match(await b.eval<string>(`document.querySelector('.toast').innerText`), /explored every file in js\//);
    await b.click('nav .tab-tree');
    await b.waitFor(`document.querySelector('.tnode .ring.full')`);
    await sleep(500);
    await b.goto(`${ov}/?file=file:js/util.js`, `document.querySelector('.card')`); // revisit: already celebrated
    await b.eval(`new Promise(r => setTimeout(r, 500))`);
    assert.equal(await b.eval(`!!document.querySelector('.toast')`), false, 'celebrated once only');
    await b.click('nav button', '🏠');
    await b.waitFor(`document.querySelector('.start')`);
    assert.equal(
      await b.eval(`!!document.querySelector('.start-prog')`),
      false,
      'the Welcome card has no progress bar',
    );
  },
);

// ───────────────────────── motion ─────────────────────────
test('Motion: tree children slide out of the folder you open', { skip }, async () => {
  await fresh(`${ov}/`, `document.querySelector('.tnode')`);
  await b.click('.start-own');
  const before = await b.eval<number>(`document.querySelectorAll('.tnode').length`);
  await b.clickSvg('.tnode', 'tool'); // cmd/tool starts folded (it is two levels down)
  await b.waitFor(`document.querySelectorAll('.tnode').length > ${before}`);
  assert.ok(
    (await b.eval<number>(`document.querySelectorAll('.tin.enter').length`)) >= 1,
    'new nodes carry the enter animation',
  );
  assert.equal(await b.eval(`getComputedStyle(document.querySelector('.tin.enter')).animationName`), 'tree-in');
});

test(
  'Motion: a new arrow draws itself in and then settles into its normal look; the camera brings the new box into view',
  { skip },
  async () => {
    await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.card .row.flatrow')`);
    await b.eval(`new Promise(r => setTimeout(r, 800))`);
    await clickRow('items');
    await b.waitFor(`document.querySelector('.react-flow__edge.draw')`, 3000); // drawing
    await b.waitFor(`!document.querySelector('.react-flow__edge.draw')`, 3000); // done: class removed again
    assert.equal(await b.eval(`document.querySelectorAll('.react-flow__edge').length`), 1);
    // the camera glided so the new box is fully on screen
    await b.waitFor(
      `(() => { const n = [...document.querySelectorAll('.react-flow__node')].find(x => x.querySelector('.card-head b')?.textContent === 'items.py'); const r = n.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 60 && r.bottom <= innerHeight; })()`,
      4000,
    );
  },
);

test('Motion: nothing animates when the system asks for reduced motion', { skip }, async () => {
  await b.emulate([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  try {
    await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.card .row.flatrow')`);
    assert.equal(await b.eval(`getComputedStyle(document.querySelector('.card')).animationName`), 'none');
    await clickRow('items');
    await b.waitFor(`document.querySelectorAll('.react-flow__edge').length === 1`);
    assert.equal(
      await b.eval(
        `(() => { const p = document.querySelector('.react-flow__edge .react-flow__edge-path'); return getComputedStyle(p).animationName; })()`,
      ),
      'none',
    );
    await fresh(`${ov}/`, `document.querySelector('.start')`);
    assert.equal(await b.eval(`getComputedStyle(document.querySelector('.start')).animationName`), 'none');
  } finally {
    await b.emulate([]);
  }
});

// ───────────────────────── round 2: feedback from first real use ─────────────────────────
const rowNames = `[...document.querySelectorAll('.card .row.flatrow .name')].map(x => x.textContent)`;

test(
  'Rows are fully readable: clickable rows are not dimmed (the tree-link style used to leak onto them)',
  { skip },
  async () => {
    await fresh(`${many}/?file=file:a.py`, `document.querySelector('.card .row.flatrow')`);
    assert.equal(await b.eval(`getComputedStyle(document.querySelector('.card .row.link')).opacity`), '1');
    assert.equal(
      await b.eval(
        `getComputedStyle(document.querySelector('.card .row.link .name')).color === getComputedStyle(document.querySelector('.card')).color`,
      ),
      true,
      'names use the normal text colour',
    );
  },
);

test('Boxes show only the top 4 rows; "+ show N more" and "show fewer" toggle the rest', { skip }, async () => {
  await fresh(`${many}/?file=file:a.py`, `document.querySelector('.card .row.flatrow')`);
  assert.equal(await b.eval(`${rowNames}.length`), 4);
  assert.match(await b.eval<string>(`document.querySelector('.card .more').textContent`), /\+ show 3 more/);
  await b.click('.card .more');
  await b.waitFor(`${rowNames}.length === 7`);
  assert.match(await b.eval<string>(`document.querySelector('.card .more').textContent`), /show fewer/);
  await b.click('.card .more');
  await b.waitFor(`${rowNames}.length === 4`);
  // grouped view has the same rule per group
  await b.click('.filters > button');
  await b.click('.opt', 'Group by source file');
  await b.waitFor(`document.querySelectorAll('.card .grp-rows .row').length === 4`);
  await b.click('.card .grp-rows .more');
  await b.waitFor(`document.querySelectorAll('.card .grp-rows .row').length === 7`);
  await b.click('.card .grp-rows .more');
  await b.waitFor(`document.querySelectorAll('.card .grp-rows .row').length === 4`);
});

test(
  'Built-in libraries join the Packages list (once ticked), tagged "built-in", never in the main list',
  { skip },
  async () => {
    await fresh(`${many}/?file=file:a.py`, `document.querySelector('.card .row.flatrow')`);
    assert.equal(
      await b.eval(`document.querySelectorAll('.card .pkgs').length`),
      0,
      'hidden until the option is ticked',
    );
    await b.click('.filters > button');
    await b.click('.opt', 'Built-in libraries');
    await b.waitFor(`document.querySelector('.card .pkgs .grp-head')`);
    assert.match(await b.eval<string>(`document.querySelector('.card .pkgs .grp-head').innerText`), /Packages\s*2/);
    assert.equal(
      await b.eval(`document.querySelectorAll('.card .pkgs .grp-rows .row').length`),
      0,
      'folded by default',
    );
    await b.click('.card .pkgs .grp-head');
    await b.waitFor(`document.querySelectorAll('.card .pkgs .grp-rows .row').length === 2`);
    assert.deepEqual(
      await b.eval(`[...document.querySelectorAll('.card .pkgs .grp-rows .name')].map(x => x.textContent).sort()`),
      ['os', 'sys'],
    );
    assert.equal(await b.eval(`document.querySelectorAll('.card .pkgs .tag.k-lib').length`), 2, 'both marked built-in');
    assert.equal(await b.eval(`${rowNames}.length`), 4, 'built-ins never mix into the main list');
  },
);

test('Every row carries a kind tag (func, class, var; Go: struct, const)', { skip }, async () => {
  await fresh(`${many}/?file=file:a.py`, `document.querySelector('.card .row.flatrow')`);
  await b.click('.card .more');
  await b.waitFor(`${rowNames}.length === 7`);
  const tags = await b.eval<Record<string, string>>(
    `Object.fromEntries([...document.querySelectorAll('.card .row.flatrow')].map(r => [r.querySelector('.name').textContent, r.querySelector('.tag')?.textContent ?? '']))`,
  );
  assert.deepEqual(tags, { f1: 'func', f2: 'func', f3: 'func', f4: 'func', f5: 'func', C: 'class', X: 'var' });
  await fresh(`${gopkg}/?file=file:a.go`, `document.querySelector('.card .row.flatrow')`);
  const go = await b.eval<Record<string, string>>(
    `Object.fromEntries([...document.querySelectorAll('.card .row.flatrow')].map(r => [r.querySelector('.name').textContent, r.querySelector('.tag')?.textContent ?? '']))`,
  );
  assert.equal(go.helper, 'func');
  assert.equal(go.Config, 'struct');
  assert.equal(go.maxRetries, 'const');
});

test(
  'Clicking a row highlights the box it leads to and its arrow (others quieten); clicking empty canvas clears it; hover previews',
  { skip },
  async () => {
    await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.card .row.flatrow')`);
    const selected = `document.querySelector('.react-flow__node.selected .card-head b')?.textContent ?? ''`;
    const widths = `[...document.querySelectorAll('.react-flow__edge .react-flow__edge-path')].map(p => p.style.strokeWidth)`;
    await clickRow('items');
    await b.waitFor(`${selected} === 'items.py'`);
    await clickRow('bp');
    await b.waitFor(`${selected} === 'bp.py'`);
    assert.equal(
      await b.eval(`document.querySelectorAll('.react-flow__node.selected').length`),
      1,
      'only the box you are on has the halo (not also the one you clicked in)',
    );
    await b.waitFor(`${widths}.length === 2`);
    const w = await b.eval<string[]>(widths);
    assert.equal(w.filter((x) => x === '4.5px' || x === '4.5').length, 1, `exactly one arrow lit: ${w}`);
    assert.ok(
      await b.eval<boolean>(
        `[...document.querySelectorAll('.react-flow__edge .react-flow__edge-path')].some(p => p.style.opacity === '0.22')`,
      ),
      'the other arrow is quietened',
    );
    await clickRow('items'); // that box is already open: it still gets highlighted
    await b.waitFor(`${selected} === 'items.py'`);
    await b.eval(`document.querySelector('.react-flow__pane').click()`); // empty canvas clears the highlight
    await b.waitFor(
      `![...document.querySelectorAll('.react-flow__edge .react-flow__edge-path')].some(p => p.style.opacity === '0.22')`,
    );
    // hovering a row previews its box
    await b.eval(
      `[...document.querySelectorAll('.card .row.flatrow')].find(r => r.textContent.includes('bp')).dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))`,
    );
    await b.waitFor(`document.querySelector('.react-flow__node.peek .card-head b')?.textContent === 'bp.py'`);
    await b.eval(
      `[...document.querySelectorAll('.card .row.flatrow')].find(r => r.textContent.includes('bp')).dispatchEvent(new MouseEvent('mouseout', { bubbles: true }))`,
    );
    await b.waitFor(`!document.querySelector('.react-flow__node.peek')`);
  },
);

test('Arrows are static: solid for sure matches, dashed for inferred ones', { skip }, async () => {
  await fresh(`${methods}/?file=file:ts/main.ts`, `document.querySelector('.card .row.flatrow')`);
  const dash = (name: string) =>
    b.eval<string>(
      `(() => { const row = [...document.querySelectorAll('.card .row.flatrow')].find(r => r.querySelector('.name').textContent === ${JSON.stringify(name)}); row.click(); return 'clicked'; })()`,
    );
  await dash('helper');
  await dash('Widget.run'); // Widget.run is a "best guess" (typed-variable call)
  await b.waitFor(`document.querySelectorAll('.react-flow__edge').length === 2`);
  await b.eval(`new Promise(r => setTimeout(r, 1200))`); // let the draw-in animation finish
  assert.equal(await b.eval(`!!document.querySelector('.react-flow__edge.animated')`), false, 'nothing moves');
  const styles = await b.eval<string[]>(
    `[...document.querySelectorAll('.react-flow__edge .react-flow__edge-path')].map(p => p.style.strokeDasharray || 'solid')`,
  );
  assert.equal(styles.filter((x) => x === 'solid').length, 1, String(styles));
  assert.equal(styles.filter((x) => x !== 'solid').length, 1, String(styles));
});

test('Every file has its own colour: boxes, and the arrows into them', { skip }, async () => {
  await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.card .row.flatrow')`);
  await clickRow('items');
  await clickRow('bp');
  await b.waitFor(
    `document.querySelectorAll('.react-flow__node').length === 3 && document.querySelectorAll('.react-flow__edge').length === 2`,
  );
  const colors = `[...document.querySelectorAll('.react-flow__node .card-head')].map(h => h.style.background)`;
  const strokes = `[...document.querySelectorAll('.react-flow__edge .react-flow__edge-path')].map(p => p.style.stroke)`;
  const heads = await b.eval<string[]>(colors);
  assert.equal(new Set(heads).size, 3, `three files, three colours: ${heads}`);
  assert.equal(await b.eval(`document.querySelector('.colour-btn') === null`), true, 'no colour switch');
  const arrows = await b.eval<string[]>(strokes);
  assert.ok(
    arrows.every((x) => x && x !== 'none'),
    `every arrow has a colour: ${arrows}`,
  );
});

test(
  'The toolbar and trail fold away behind a small chevron, remembered, and the trail keeps recording while hidden',
  { skip },
  async () => {
    await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.canvas-bar .tidy')`);
    await b.click('.canvas-bar .fold');
    await b.waitFor(`!document.querySelector('.canvas-bar .tidy') && !document.querySelector('.trail')`);
    await clickRow('items'); // still works, and is still a step
    await b.waitFor(`document.querySelectorAll('.react-flow__node').length === 2`);
    await sleep(500);
    await b.goto(`${prefix}/?file=file:py/main.py`, `document.querySelector('.card')`); // reload: still folded
    await b.eval(`new Promise(r => setTimeout(r, 400))`);
    assert.equal(await b.eval(`!!document.querySelector('.canvas-bar .tidy')`), false);
    await b.click('.canvas-bar .fold');
    await b.waitFor(`document.querySelector('.canvas-bar .tidy') && document.querySelector('.trail')`);
  },
);

test(
  'The project name is not next to the logo any more: it is in the tab title and the progress pill',
  { skip },
  async () => {
    await fresh(`${api}/`, `document.querySelector('.prog')`);
    assert.equal(await b.eval(`!!document.querySelector('header .root')`), false);
    assert.match(await b.eval<string>(`document.title`), /CodeMap · api/);
    assert.equal(await b.eval(`document.querySelector('.prog .pname').textContent`), 'api');
    assert.match(
      await b.eval<string>(`document.querySelector('.prog').title`),
      /^You've opened \d+ out of \d+ files$/,
      'the hover text is short',
    );
  },
);

// ───────────────────────── saved state lives with the server, per project ─────────────────────────
test('Saved state: your progress survives the server coming back on a different port', { skip }, async () => {
  await fresh(`${ov}/?file=file:js/app.js`, `document.querySelector('.card')`);
  await b.waitFor(`${pill}.includes('1 / 7')`);
  await sleep(500);
  const again = await serve('test/fixtures/overview', 0, {}, true); // same project, a brand-new port = a brand-new browser origin
  servers.push(again.server);
  await b.goto(`http://127.0.0.1:${again.port}/`, `document.querySelector('.tnode')`);
  await b.waitFor(`${pill}.includes('1 / 7')`);
});

test('Saved state: two projects with the same folder name do not share progress', { skip }, async () => {
  rmSync('test/.tmp-state-ui', { recursive: true, force: true });
  for (const side of ['a', 'b']) {
    mkdirSync(`test/.tmp-state-ui/${side}`, { recursive: true });
    cpSync('test/fixtures/overview', `test/.tmp-state-ui/${side}/proj`, { recursive: true });
  }
  const A = await serve('test/.tmp-state-ui/a/proj', 0, {}, true),
    B = await serve('test/.tmp-state-ui/b/proj', 0, {}, true);
  servers.push(A.server, B.server);
  await fresh(`http://127.0.0.1:${A.port}/?file=file:js/app.js`, `document.querySelector('.card')`);
  await b.waitFor(`${pill}.includes('1 / 7')`);
  await sleep(500);
  await b.goto(`http://127.0.0.1:${B.port}/`, `document.querySelector('.tnode')`); // also called "proj", but a different folder
  await b.eval(`new Promise(r => setTimeout(r, 400))`);
  assert.ok((await b.eval<string>(pill)).includes('0 / 7'), 'the other "proj" starts from zero');
});

test('Saved state: filters belong to the project (they do not follow you to another one)', { skip }, async () => {
  await fresh(`${api}/`, `document.querySelector('.prog')`);
  await b.click('.filters > button');
  await b.click('.chip', 'Python'); // hide Python files in THIS project's tree
  await sleep(500);
  await b.goto(`${ov}/`, `document.querySelector('.prog')`); // a different project
  assert.equal(
    await b.eval(`document.querySelector('.filters > button').textContent.includes('(')`),
    false,
    'the Python filter did not come along',
  );
  await b.goto(`${api}/`, `document.querySelector('.prog')`); // back in the first one: its filter is still there
  assert.match(await b.eval<string>(`document.querySelector('.filters > button').textContent`), /\(1\)/);
});

test('Saved state: what older versions kept in the browser is imported once, not lost', { skip }, async () => {
  await b.goto(new URL('/__blank', ov).href, 'document.body');
  rmSync(HOME, { recursive: true, force: true });
  await b.eval(
    `localStorage.clear(); localStorage.setItem('explored:overview', JSON.stringify(['file:js/app.js', 'file:js/util.js'])); localStorage.setItem('start:overview', '1')`,
  );
  await b.goto(`${ov}/`, `document.querySelector('.prog')`);
  await b.waitFor(`${pill}.includes('2 / 7')`);
  assert.equal(
    await b.eval(`!!document.querySelector('.start')`),
    true,
    'the Welcome box comes with every load, even if an older version had it closed',
  );
  await sleep(500);
  const saved = (await (await fetch(`${ov}/state`)).json()) as any; // now it lives on the server
  assert.deepEqual(saved.project.explored.sort(), ['file:js/app.js', 'file:js/util.js']);
});

test('Tidy up and Clear all are emoji buttons whose tooltips say what they do', { skip }, async () => {
  await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.canvas-bar .tidy')`);
  const info = (sel: string) =>
    b.eval<{ text: string; title: string; label: string }>(
      `(() => { const e = document.querySelector(${JSON.stringify(sel)}); return { text: e.textContent.trim(), title: e.title, label: e.getAttribute('aria-label') }; })()`,
    );
  const tidy = await info('.tidy'),
    clear = await info('.clear-all');
  assert.equal(tidy.text, '✨');
  assert.equal(tidy.title, 'Tidy up');
  assert.equal(tidy.label, 'Tidy up');
  assert.equal(clear.text, '🧹');
  assert.equal(clear.title, 'Clear all');
  assert.equal(clear.label, 'Clear all');
  // no words left in the header buttons that used to have them
  assert.equal(
    await b.eval(
      `/by type|per file|Tidy up|Clear all/.test([...document.querySelectorAll('nav button, .canvas-bar .tool')].map(x => x.textContent).join(' '))`,
    ),
    false,
  );
});

test('AI, Diff and Git panels never stack: opening one closes the others', { skip }, async () => {
  await fresh(`${prefix}/`, `document.querySelector('button.tab-ai')`);
  const open = () =>
    b.eval<string[]>(`['.ai-panel', '.changes-panel', '.repo-dialog'].filter(s => document.querySelector(s))`);
  await realClick(`document.querySelector('button.tab-open')`);
  await b.waitFor(`document.querySelector('.repo-dialog')`);
  await realClick(`document.querySelector('button.tab-ai')`);
  await b.waitFor(`document.querySelector('.ai-panel')`);
  assert.deepEqual(await open(), ['.ai-panel']);
  await realClick(`document.querySelector('button.tab-changes')`);
  await b.waitFor(`document.querySelector('.changes-panel')`);
  assert.deepEqual(await open(), ['.changes-panel']);
  await realClick(`document.querySelector('button.tab-changes')`); // the same button again closes it
  await b.waitFor(`!document.querySelector('.changes-panel')`);
  assert.deepEqual(await open(), []);
});

test(
  '📂 Open: pressing Open straight after the dialog appears still works, even when the session token arrives late (a slow machine used to get "missing or wrong session token")',
  { skip },
  async () => {
    process.env.CODEMAP_ALLOW_LOCAL_REPOS = '1';
    try {
      rmSync('test/.tmp-cap/repos', { recursive: true, force: true });
      mkdirSync('test/.tmp-cap/repos', { recursive: true });
      const link = localRepo('demo-app'); // (the same repository as the test above, so it reuses that viewer instead of starting a third: only two may run)
      await fresh(`${calls}/?tab=tree`, `document.querySelector('.tnode')`);
      // make the token request slow, like a busy machine
      await b.eval(
        `(() => { const f = window.fetch.bind(window); window.fetch = (u, o) => (String(u) === '/repo' ? new Promise(r => setTimeout(r, 1500)).then(() => f(u, o)) : f(u, o)); })()`,
      );
      await realClick(`document.querySelector('button.tab-open')`);
      await b.waitFor(`document.querySelector('.repo-dialog .repo-url')`);
      await b.type('.repo-url', link);
      await b.eval(`document.querySelector('.repo-go').click()`); // well before the token has arrived
      await waitForRepoJob();
      assert.equal(
        await b.eval<string>(`document.querySelector('.repo-dialog').innerText`).then((t) => /session token/.test(t)),
        false,
        'no token complaint',
      );
      assert.equal(await b.eval(`!!document.querySelector('.repo-job.ready')`), true, 'the download finished');
      // remove the copy again: an opened repository keeps a viewer running, and only two may be open at once (the next tests need the room)
      await b.waitFor(`document.querySelector('.repo-recent li')`);
      await realClick(`document.querySelector('.repo-recent li .linklike')`);
      await b.waitFor(`!document.querySelector('.repo-recent')`);
    } finally {
      delete process.env.CODEMAP_ALLOW_LOCAL_REPOS;
    }
  },
);

test(
  '🔀 Pull request: a pasted request link opens in its own viewer that starts on Diff, named after the request, with the Tree coloured',
  { skip },
  async () => {
    process.env.CODEMAP_ALLOW_LOCAL_REPOS = '1';
    try {
      const root = resolve('test/.tmp-cap/repos');
      rmSync(root, { recursive: true, force: true });
      mkdirSync(root, { recursive: true });
      const link = localRepo('prapp'),
        bare = link.replace('file://', ''),
        work = `${root}/w-prapp`;
      const env = {
        ...process.env,
        GIT_AUTHOR_NAME: 't',
        GIT_AUTHOR_EMAIL: 't@t',
        GIT_COMMITTER_NAME: 't',
        GIT_COMMITTER_EMAIL: 't@t',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_SYSTEM: '/dev/null',
      };
      const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, env, encoding: 'utf8' }).trim();
      git(work, 'checkout', '-q', '-b', 'feat');
      writeFileSync(`${work}/extra.py`, 'from app import serve\n\ndef added_by_pr():\n    return serve()\n');
      writeFileSync(`${work}/api/util.py`, 'def helper():\n    return 2\n');
      git(work, 'add', '-A');
      git(work, 'commit', '-q', '-m', 'pr');
      git(work, 'push', '-q', bare, 'feat');
      git(bare, 'update-ref', 'refs/pull/4/head', git(work, 'rev-parse', 'HEAD'));
      await fresh(`${calls}/?tab=tree`, `document.querySelector('.tnode')`);
      await b.type('.search input', 'https://github.com/owner/repo/pull/4');
      await b.waitFor(`document.querySelector('.results .hit.ask')`);
      assert.match(
        await b.eval<string>(`document.querySelector('.results .hit.ask').innerText`),
        /Open this pull request/,
      );
      await b.key('Escape');
      await realClick(`document.querySelector('button.tab-open')`);
      await b.waitFor(`document.querySelector('.repo-dialog .repo-url')`);
      await b.type('.repo-url', `${link}#pull/4`);
      await b.eval(`document.querySelector('.repo-go').click()`);
      await waitForRepoJob();
      assert.equal(
        await b.eval(`!!document.querySelector('.repo-job.ready')`),
        true,
        await b.eval<string>(`document.querySelector('.repo-job').innerText`),
      );
      assert.match(await b.eval<string>(`document.querySelector('.repo-recent').innerText`), /PR #4/);
      const href = await b.eval<string>(`document.querySelector('.repo-open').href`);
      await b.goto(href, `document.querySelector('.tnode')`);
      await b.waitFor(`document.querySelector('.changes-panel .chg-table')`, 30000); // the request's changes open by themselves
      assert.equal(await b.eval(`document.title`), 'CodeMap · prapp PR #4');
      assert.equal(
        await b.eval(`document.querySelector('.prog .pname').textContent`),
        '🌐 prapp PR #4',
        'the short name (as in the Welcome card), not the long address',
      );
      assert.match(
        await b.eval<string>(`document.querySelector('.prog').title`),
        /^prapp · PR #4/,
        'the full address is in the hover text',
      );
      assert.equal(
        await b.eval(`!!document.querySelector('.chg-base')`),
        false,
        'no free "compare with" box: the base is where the request started',
      );
      assert.match(
        await b.eval<string>(`document.querySelector('.changes-panel').innerText`),
        /main \(where PR #4 started\)/,
      );
      assert.equal(
        await b.eval(`!!document.querySelector('.start:not(.changes-panel)')`),
        false,
        'the Welcome box does not sit on top of it',
      );
      assert.ok(
        (await b.eval<number>(`document.querySelectorAll('.tnode .chg-ring.added').length`)) >= 1,
        'the new file is green in the Tree',
      );
      assert.ok(
        (await b.eval<number>(`document.querySelectorAll('.tnode .chg-ring.edited').length`)) >= 1,
        'the edited file is orange',
      );
    } finally {
      delete process.env.CODEMAP_ALLOW_LOCAL_REPOS;
    }
  },
);

test(
  '🚨 Caught errors: when codemap run / watch puts a NEW trace in the inbox, the page opens the Error page by itself (an old one is ignored)',
  { skip },
  async () => {
    const proj = resolve('test/fixtures/calls');
    reportCaught(
      proj,
      'before the page opened',
      'Traceback (most recent call last):\n  File "a.py", line 4, in top\n    mid()\nKeyError: 0',
    );
    await fresh(`${calls}/?tab=tree`, `document.querySelector('.tnode')`);
    await sleep(3000);
    assert.equal(
      await b.eval(`!!document.querySelector('.err-bar')`),
      false,
      'what was there before the page opened is not news',
    );
    reportCaught(
      proj,
      'pytest',
      'Traceback (most recent call last):\n  File "a.py", line 4, in top\n    mid()\n  File "b.py", line 5, in mid\n    leaf()\nKeyError: 1',
    );
    await b.waitFor(`document.querySelector('.toast')`, 15000);
    assert.match(await b.eval<string>(`document.querySelector('.toast').innerText`), /Caught an error from pytest/);
    await b.waitFor(`document.querySelector('.err-bar')`, 10000); // the Error page, with the steps found in this project
    assert.match(await b.eval<string>(`document.querySelector('.err-bar').innerText`), /step/);
  },
);

test(
  'AI, Diff and Git panels close when you go somewhere else (a file from the Tree, another tab), but opening a file from the Diff panel itself keeps it',
  { skip },
  async () => {
    await fresh(`${calls}/?tab=tree`, `document.querySelector('.tnode')`);
    const open = () =>
      b.eval<string[]>(`['.ai-panel', '.changes-panel', '.repo-dialog'].filter(s => document.querySelector(s))`);
    for (const [btn, panel] of [
      ['tab-ai', '.ai-panel'],
      ['tab-open', '.repo-dialog'],
      ['tab-changes', '.changes-panel'],
    ] as const) {
      await realClick(`document.querySelector('button.${btn}')`);
      await b.waitFor(`document.querySelector('${panel}')`);
      await realClick(`[...document.querySelectorAll('.tree .tnode')].find(n => !n.querySelector('.dirname'))`); // visualize a file from the Tree
      await b.waitFor(`document.querySelector('.card')`);
      assert.deepEqual(await open(), [], `${btn}: the panel closed`);
      await b.eval(`history.back()`);
      await b.waitFor(`document.querySelector('.tnode')`);
    }
  },
);

test(
  'The bottle next to the progress bar is empty at the start, fills as files are explored, and is hidden from screen readers (the numbers beside it say the same)',
  { skip },
  async () => {
    await fresh(`${chain}/?tab=tree`, `document.querySelector('.prog .bottle')`);
    assert.equal(await b.eval(`!!document.querySelector('.prog .bottle .b-liquid')`), false, 'nothing explored: empty');
    assert.equal(await b.eval(`document.querySelector('.prog .bottle').getAttribute('aria-hidden')`), 'true');
    await b.goto(`${chain}/?file=file:c1.py`, `document.querySelector('.card')`);
    await b.waitFor(`document.querySelector('.prog .bottle .b-liquid')`);
    const level = (await b.eval<string>(`document.querySelector('.prog .bottle .b-liquid').style.transform`)).match(
      /translateY\(([\d.]+)px/,
    )![1];
    assert.ok(Number(level) < 24 && Number(level) > 4, `partly filled (surface at ${level})`);
    assert.equal(await b.eval(`!!document.querySelector('.prog .bottle.full')`), false);
  },
);

test(
  'Tree has + and − zoom buttons (like Relations): they zoom in steps, stay about the middle, stop at the limits, and clear the other controls',
  { skip },
  async () => {
    await fresh(`${ov}/?tab=tree&start=0`, `document.querySelector('.tnode')`);
    const scale = () =>
      b.eval<number>(
        `(() => { const t = document.querySelector('.tree svg > g').style.transform; return Number(/scale\\(([\\d.]+)\\)/.exec(t)[1]); })()`,
      );
    const mid = () =>
      b.eval<number>(
        `(() => { const box = document.querySelector('.tree').getBoundingClientRect(); const g = document.querySelector('.tree svg > g').getBoundingClientRect(); return (g.left + g.right) / 2 - (box.left + box.right) / 2; })()`,
      );
    const k0 = await scale();
    await b.click('.tzoom button[aria-label="Zoom in"]');
    await new Promise((r) => setTimeout(r, 150));
    const k1 = await scale();
    assert.ok(k1 > k0 * 1.2 && k1 < k0 * 1.3, `zoomed in a step (${k0} → ${k1})`);
    await b.click('.tzoom button[aria-label="Zoom out"]');
    await b.click('.tzoom button[aria-label="Zoom out"]');
    await new Promise((r) => setTimeout(r, 150));
    assert.ok((await scale()) < k0, 'zoomed out');
    for (let i = 0; i < 12; i++) await b.click('.tzoom button[aria-label="Zoom out"]');
    assert.ok((await scale()) >= 0.29, 'does not shrink to nothing');
    for (let i = 0; i < 20; i++) await b.click('.tzoom button[aria-label="Zoom in"]');
    assert.ok((await scale()) <= 2.51, 'does not grow without limit');
    assert.ok(Math.abs(await mid()) < 3000, 'still near the middle (not flung away)');
    const clash = await b.eval<boolean>(
      `(() => { const z = document.querySelector('.tzoom').getBoundingClientRect(); return [...document.querySelectorAll('.center-btn, .tbar, .count')].some(e => { const r = e.getBoundingClientRect(); return r.width && r.left < z.right && r.right > z.left && r.top < z.bottom && r.bottom > z.top; }); })()`,
    );
    assert.equal(clash, false, 'the zoom buttons overlap nothing');
  },
);

test(
  'clicking the CodeMap name or logo goes home (Tree tab with the Start card), also from the keyboard',
  { skip },
  async () => {
    await fresh(`${ov}/?file=file:js/app.js`, `document.querySelector('.card')`);
    assert.equal(await b.eval(`!!document.querySelector('.start')`), false, 'starts on a file, no Start card');
    await b.click('header h1');
    await b.waitFor(`document.querySelector('.tnode') && document.querySelector('aside.start')`);
    assert.equal(
      await b.eval(`document.querySelector('nav .tab-tree').classList.contains('on')`),
      true,
      'on the Tree tab',
    );
    await b.eval(`document.querySelector('.start-x')?.click()`);
    await b.eval(`document.querySelector('nav .tab-relations').click()`);
    await b.waitFor(`document.querySelector('nav .tab-relations').classList.contains('on')`);
    await b.eval(`document.querySelector('header h1').focus()`);
    await b.key('Enter');
    await b.waitFor(
      `document.querySelector('nav .tab-tree').classList.contains('on') && document.querySelector('aside.start')`,
    );
  },
);

test('clicking the cow makes it say moo for a moment (and still goes home)', { skip }, async () => {
  await fresh(`${ov}/?file=file:js/app.js`, `document.querySelector('.card')`);
  assert.equal(await b.eval(`!!document.querySelector('h1 .moo')`), false, 'quiet at first');
  await b.click('h1 .logo');
  await b.waitFor(`/moo/i.test(document.querySelector('h1 .moo')?.textContent ?? '')`);
  await b.waitFor(`document.querySelector('aside.start')`);
  const room = await b.eval<boolean>(
    `(() => { const r = document.querySelector('h1 .moo').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.height > 10; })()`,
  );
  assert.equal(room, true, 'the bubble is on screen');
  await b.waitFor(`!document.querySelector('h1 .moo')`, 4000);
});

test(
  'the Tree 📷 export is a real picture: lines and names drawn, no black blobs, no zoom or compass buttons, and it works on a big tree',
  { skip },
  async () => {
    const stats = async () => {
      await b.eval(
        `window.__png = undefined; HTMLAnchorElement.prototype.click = function () { window.__png = this.href; }`,
      );
      await b.eval(`[...document.querySelectorAll('header button')].find(x => x.textContent.includes('📷')).click()`);
      await b.waitFor(`window.__png`, 30000);
      return b.eval<{ w: number; h: number; black: number; light: number; colours: number }>(
        `new Promise(ok => { const i = new Image(); i.onload = () => { const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const g = c.getContext('2d'); g.drawImage(i, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data; let black = 0; const seen = new Set(); let light = 0; for (let p = 0; p < d.length; p += 4) { if (d[p] < 12 && d[p+1] < 12 && d[p+2] < 12) black++; if (d[p] > 200 && d[p+1] > 200 && d[p+2] > 200) light++; if (seen.size < 50) seen.add(d[p] + ',' + d[p+1] + ',' + d[p+2]); } ok({ w: c.width, h: c.height, black, light, colours: seen.size }); }; i.src = window.__png; })`,
      );
    };
    await b.emulate([{ name: 'prefers-color-scheme', value: 'dark' }]);
    await fresh(`${ov}/?tab=tree&start=0`, `document.querySelector('.tnode')`);
    const s = await stats();
    assert.ok(s.w > 1000 && s.h > 500, 'a full-size picture');
    assert.ok(s.colours >= 10, `more than a flat colour (${s.colours})`);
    assert.ok(s.black / (s.w * s.h) < 0.002, `no black blobs (${s.black} black pixels)`);
    assert.ok(s.light > 500, 'the names are drawn in a readable (light) colour on the dark page');
    await b.emulate([{ name: 'prefers-color-scheme', value: 'light' }]);
    await fresh(`${many}/?tab=tree&start=0`, `document.querySelector('.tnode')`);
    await b.eval(`[...document.querySelectorAll('.tb-btn')].find(x => x.textContent.trim() === 'All')?.click()`);
    await new Promise((r) => setTimeout(r, 800));
    const big = await stats();
    assert.ok(big.colours >= 10 && big.black / (big.w * big.h) < 0.002, 'a larger tree exports too');
  },
);

test(
  'the API and Relations 📷 exports show the boxes and arrows (not an empty picture), without the compass or zoom buttons',
  { skip },
  async () => {
    const colourful = async () => {
      await b.eval(
        `window.__png = undefined; HTMLAnchorElement.prototype.click = function () { window.__png = this.href; }`,
      );
      await b.eval(`[...document.querySelectorAll('header button')].find(x => x.textContent.includes('📷')).click()`);
      await b.waitFor(`window.__png`, 30000);
      return b.eval<number>(
        `new Promise(ok => { const i = new Image(); i.onload = () => { const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const g = c.getContext('2d'); g.drawImage(i, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let p = 0; p < d.length; p += 4) { if (Math.max(d[p], d[p+1], d[p+2]) - Math.min(d[p], d[p+1], d[p+2]) > 90) n++; } ok(n); }; i.src = window.__png; })`,
      );
    };
    await fresh(`${api}/?tab=api&start=0`, `document.querySelector('.apinode')`);
    assert.ok((await colourful()) > 3000, 'the API picture has coloured boxes and arrows');
    await fresh(`${calls}/?file=file:a.py&start=0`, `document.querySelector('.card')`);
    await b.click('.card .open-all', 'open all');
    await b.waitFor(`document.querySelectorAll('.card').length > 1`);
    await new Promise((r) => setTimeout(r, 600));
    assert.ok((await colourful()) > 3000, 'the Relations picture has the boxes');
  },
);

// ── more coverage for the 📷 export: dark mode, every page, and a big tree ──
const exportStats = async () => {
  await b.eval(
    `window.__png = undefined; HTMLAnchorElement.prototype.click = function () { window.__png = this.href; }`,
  );
  await b.eval(`[...document.querySelectorAll('header button')].find(x => x.textContent.includes('📷')).click()`);
  await b.waitFor(`window.__png`, 30000);
  return b.eval<{ w: number; h: number; coloured: number; black: number; corner: number[] }>(
    `new Promise(ok => { const i = new Image(); i.onload = () => { const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const g = c.getContext('2d'); g.drawImage(i, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data; let coloured = 0, black = 0; for (let p = 0; p < d.length; p += 4) { if (Math.max(d[p], d[p+1], d[p+2]) - Math.min(d[p], d[p+1], d[p+2]) > 90) coloured++; if (d[p] < 12 && d[p+1] < 12 && d[p+2] < 12) black++; } ok({ w: c.width, h: c.height, coloured, black, corner: [d[0], d[1], d[2]] }); }; i.src = window.__png; })`,
  );
};

test(
  '📷 export in dark mode: API, Impact and the folder Map all come out as a dark picture with the boxes drawn',
  { skip },
  async () => {
    await b.emulate([{ name: 'prefers-color-scheme', value: 'dark' }]);
    try {
      await fresh(`${api}/?tab=api&start=0`, `document.querySelector('.apinode')`);
      let s = await exportStats();
      assert.deepEqual(s.corner, [11, 16, 32], 'the dark page colour, not white or transparent');
      assert.ok(s.coloured > 3000, `API boxes drawn (${s.coloured})`);

      await fresh(`${prefix}/?file=dir:py`, `document.querySelector('.mini')`);
      await b.eval(`new Promise(r => setTimeout(r, 600))`);
      s = await exportStats();
      assert.deepEqual(s.corner, [11, 16, 32]);
      assert.ok(s.coloured > 1500, `the folder Map is drawn (${s.coloured})`);

      await fresh(`${prefix}/?file=file:py/routers/items.py`, `document.querySelector('.card')`);
      await realClick(`document.querySelector('.card .codebtn-head')`);
      await b.waitFor(`document.querySelector('.drawer .dactions')`);
      await realClick(
        `[...document.querySelectorAll('.dactions button')].find(x => /What breaks/.test(x.textContent))`,
      );
      await b.waitFor(`!document.querySelector('.radar') && document.querySelector('.inode.k-target')`, 9000);
      s = await exportStats();
      assert.deepEqual(s.corner, [11, 16, 32]);
      assert.ok(s.coloured > 1500, `the Impact page is drawn (${s.coloured})`);
    } finally {
      await b.emulate([{ name: 'prefers-color-scheme', value: 'light' }]);
    }
  },
);

test(
  '📷 export of a big tree (130 folders open after a search) finishes quickly and is a real picture',
  { skip },
  async () => {
    const { mkdtempSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const big = mkdtempSync(`${tmpdir()}/cm-bigexp-`);
    for (let d = 0; d < 130; d++) {
      mkdirSync(`${big}/d${String(d).padStart(3, '0')}`);
      for (let k = 0; k < 4; k++) writeFileSync(`${big}/d${String(d).padStart(3, '0')}/f${k}.py`, `x${k} = ${k}\n`);
    }
    const { server, port } = await serve(big, 0, {}, true);
    servers.push(server);
    try {
      await fresh(`http://127.0.0.1:${port}/?tab=tree&start=0`, `document.querySelector('.tnode')`);
      await b.click('.filters > button');
      await b.type('.filters .panel input', '.py');
      await b.waitFor(`document.querySelector('.tree .count')`);
      await b.eval(`new Promise(r => setTimeout(r, 700))`);
      const t0 = Date.now();
      const s = await exportStats();
      const ms = Date.now() - t0;
      assert.ok(ms < 15000, `done in ${ms} ms`);
      assert.ok(s.coloured > 500 && s.black / (s.w * s.h) < 0.002, 'dots and lines drawn, no black blobs');
    } finally {
      rmSync(big, { recursive: true, force: true });
    }
  },
);

test(
  '📝 notes: type, preview, pages, download, stay open across tabs and a reload, and sit beside the code drawer',
  { skip },
  async () => {
    await fresh(`${calls}/?tab=tree&start=0`, `document.querySelector('.tnode')`);
    const saved = async () => (await (await fetch(`${calls}/state`)).json()).project.notes;
    // open from the round button; nothing is there before
    assert.equal(await b.eval(`!!document.querySelector('.notes-panel')`), false);
    await b.click('.dock button.tab-notes');
    await b.waitFor(`document.querySelector('.notes-panel textarea')`);
    // typing is saved to the server by itself (no Save button)
    await b.type('.notes-panel textarea', '# Plan\nsee **bold** and <img src=x onerror=alert(1)> and [[a.py]]');
    await b.waitFor(`document.querySelector('.notes-panel footer')`);
    await sleep(700);
    assert.equal((await saved()).pages[0].text, '# Plan\nsee **bold** and <img src=x onerror=alert(1)> and [[a.py]]');
    // preview shows it formatted, and the pasted HTML is shown as text, not run
    await b.click('.notes-seg button', 'Preview');
    const html = await b.eval(`document.querySelector('.notes-rendered').innerHTML`);
    assert.match(html, /<h1>Plan<\/h1>/);
    assert.match(html, /<strong>bold<\/strong>/);
    assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
    assert.equal(await b.eval(`!!document.querySelector('.notes-rendered img')`), false);
    // a [[path]] link opens that file in Relations
    await b.click('.notes-rendered a.note-ref');
    await b.waitFor(`document.querySelector('.card')`); // the file from the link is open in Relations
    // the panel is still there on another tab, with the same text
    await b.click('nav button', 'API');
    await sleep(300);
    assert.equal(await b.eval(`!!document.querySelector('.notes-panel')`), true, 'still open on the API tab');
    // pages: add, rename, delete with undo
    await b.click('.notes-plus');
    await b.waitFor(`document.querySelectorAll('.notes-tab').length === 2`);
    await b.eval(
      `document.querySelectorAll('.notes-tab button')[2].dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`,
    );
    await b.waitFor(`document.querySelector('.notes-rename')`);
    await b.eval(`document.querySelector('.notes-rename').value = 'Ideas'`);
    await b.eval(`document.querySelector('.notes-rename').blur()`);
    await b.waitFor(`[...document.querySelectorAll('.notes-tab')].some(t => t.textContent.includes('Ideas'))`);
    // ✕ only closes: the tab goes, the page is kept and saved
    await b.click('.notes-tab button.x', '');
    await b.waitFor(`document.querySelectorAll('.notes-tab').length === 1`);
    await sleep(700);
    let pages = (await saved()).pages;
    assert.equal(pages.length, 2, 'the closed page is still there');
    assert.equal(pages[0].closed, true);
    assert.equal(
      pages[0].text,
      '# Plan\nsee **bold** and <img src=x onerror=alert(1)> and [[a.py]]',
      'its text is untouched',
    );
    // the All pages list shows both, the closed one marked, and a click brings it back
    await b.click('.nbtn', '📁');
    await b.waitFor(`document.querySelectorAll('.notes-row').length === 2`);
    assert.match(await b.eval(`document.querySelector('.notes-row').textContent`), /Notes.*# Plan.*closed/);
    assert.doesNotMatch(
      await b.eval(`document.querySelectorAll('.notes-row')[1].textContent`),
      /open|closed/i,
      'an open page is not labelled: only closed ones are',
    );
    await b.type('.notes-list input', 'zzz-nothing');
    await b.waitFor(`document.querySelectorAll('.notes-row').length === 0`);
    await b.eval(`(() => { const i = document.querySelector('.notes-list input'); i.select(); })()`);
    await b.send('Input.insertText', { text: 'plan' }); // the search looks inside the pages too
    await b.waitFor(`document.querySelectorAll('.notes-row').length === 1`);
    await b.click('.notes-row .open', 'Notes');
    await b.waitFor(`document.querySelectorAll('.notes-tab').length === 2 && !document.querySelector('.notes-list')`);
    assert.equal(
      await b.eval(`document.querySelector('.notes-panel textarea').value`),
      '# Plan\nsee **bold** and <img src=x onerror=alert(1)> and [[a.py]]',
    );
    // delete is only in the list, and it can be undone
    await b.click('.nbtn', '📁');
    await b.waitFor(`document.querySelectorAll('.notes-row').length === 2`);
    await b.eval(
      `[...document.querySelectorAll('.notes-row')].find(r => r.textContent.includes('Ideas')).querySelector('.del').click()`,
    );
    await b.waitFor(`document.querySelector('.notes-undo') && document.querySelectorAll('.notes-row').length === 1`);
    await b.click('.notes-undo button', 'Undo');
    await b.waitFor(`document.querySelectorAll('.notes-row').length === 2`);
    await b.click('.nbtn', '📁');
    // download: the file holds exactly what was typed (headings when all pages)
    await b.eval(
      `window.__dl = []; URL.createObjectURL = (blob) => (blob.text().then(t => window.__dl.push(t)), 'blob:x'); HTMLAnchorElement.prototype.click = function () {};`,
    );
    await b.click('.notes-dl > button');
    await b.click('.notes-menu button', 'Download all pages');
    await b.waitFor(`window.__dl.length === 1`);
    const md = await b.eval(`window.__dl[0]`);
    assert.match(
      md,
      /^# Notes\n\n# Plan\nsee \*\*bold\*\* and <img src=x onerror=alert\(1\)> and \[\[a\.py\]\]\n\n---\n\n# Ideas\n$/,
    );
    // close both tabs: nothing is lost, and the panel says so; a reload keeps it that way
    await b.click('.notes-tab button.x', '');
    await b.click('.notes-tab button.x', '');
    await b.waitFor(`document.querySelector('.notes-empty')`);
    await sleep(700);
    pages = (await saved()).pages;
    assert.equal(pages.length, 2);
    assert.ok(pages.every((p: { closed?: boolean }) => p.closed));
    await b.goto(`${calls}/?tab=tree&start=0`, `document.querySelector('.notes-panel')`);
    assert.ok(await b.eval(`!!document.querySelector('.notes-empty')`), 'still all closed after a reload');
    await b.click('.nbtn', '📁');
    await b.click('.notes-row .open', 'Notes');
    await b.waitFor(`document.querySelectorAll('.notes-tab').length === 1`);
    assert.equal(
      await b.eval(`document.querySelector('.notes-panel textarea').value`),
      '# Plan\nsee **bold** and <img src=x onerror=alert(1)> and [[a.py]]',
      'a page reopened from the list, after a reload, has its text',
    );
    // beside the code drawer: notes are right next to it, the drawer is farthest right
    await b.goto(`${calls}/?file=file:a.py`, `document.querySelector('.card')`);
    await b.click('.card .codebtn-head');
    await b.waitFor(`document.querySelector('.drawer .ln')`);
    await sleep(400); // (it slides in first)
    const g = await b.eval(
      `(() => { const n = document.querySelector('.notes-panel').getBoundingClientRect(), d = document.querySelector('.drawer').getBoundingClientRect(); return { nr: n.right, dl: d.left, dr: d.right, w: innerWidth }; })()`,
    );
    assert.ok(Math.abs(g.nr - g.dl) < 2, `notes end where the drawer starts (${g.nr} vs ${g.dl})`);
    assert.ok(g.dr >= g.w - 2, 'the drawer is farthest right');
    // swap sides, then close with Alt+N
    await b.click('.nbtn', '⇄');
    await b.waitFor(`document.querySelector('.notes-panel.side-left')`);
    assert.ok((await saved()).side === 'left' || (await sleep(500), (await saved()).side === 'left'));
    await b.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'n',
      code: 'KeyN',
      modifiers: 1,
      windowsVirtualKeyCode: 78,
    });
    await b.waitFor(`!document.querySelector('.notes-panel')`);
    await sleep(500);
    assert.equal((await saved()).open, false);
  },
);

test(
  '🗂 code tabs: open several files, switch, limits (3, or 2 with Notes), closed by a change of tab or a reload, ＋ picker closes on a click elsewhere, show on map',
  { skip },
  async () => {
    await fresh(`${calls}/?file=file:a.py`, `document.querySelector('.card')`);
    const saved = async () => (await (await fetch(`${calls}/state`)).json()).project.codeTabs;
    const tabNames = () =>
      b.eval(`[...document.querySelectorAll('.drawer .ctab > button:not(.x)')].map(x => x.textContent)`);
    const codeText = () => b.eval(`document.querySelector('.drawer .dbody').textContent`);
    const add = async (q: string) => {
      await b.click('.drawer .cplus');
      await b.waitFor(`document.querySelector('.cpick input')`);
      await b.type('.cpick input', q);
      await b.waitFor(`document.querySelector('.cpick .phit')`);
      await b.send('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key: 'Enter',
        code: 'Enter',
        windowsVirtualKeyCode: 13,
      });
    };
    // one file: one tab, showing its code
    await b.click('.card .codebtn-head');
    await b.waitFor(`document.querySelector('.drawer .ln')`);
    assert.deepEqual(await tabNames(), ['a.py']);
    assert.match(await codeText(), /from b import mid/);
    // ＋ opens another file as a second tab, and its code is what is shown
    await add('c.py');
    await b.waitFor(`document.querySelectorAll('.drawer .ctab').length === 2`);
    assert.deepEqual(await tabNames(), ['a.py', 'c.py']);
    await b.waitFor(`document.querySelector('.drawer .dbody').textContent.includes('def leaf')`);
    // back to the first tab shows the first file's code
    await b.click('.drawer .ctab > button', 'a.py');
    await b.waitFor(`document.querySelector('.drawer .dbody').textContent.includes('from b import mid')`);
    // a third is allowed; a fourth is refused, with the reason
    await add('d.py');
    await b.waitFor(`document.querySelectorAll('.drawer .ctab').length === 3`);
    await add('b.py');
    assert.match(await b.eval(`document.querySelector('.cpick .clim').textContent`), /3 files is the most/);
    assert.equal((await tabNames()).length, 3, 'nothing was added');
    await b.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'Escape',
      code: 'Escape',
      windowsVirtualKeyCode: 27,
    });
    // a click anywhere else closes the ＋ picker; its own button toggles it
    await b.click('.drawer .cplus');
    await b.waitFor(`document.querySelector('.cpick input')`);
    await realClick(`document.querySelector('.react-flow__pane')`);
    await b.waitFor(`document.querySelector('.cpick') === null`);
    // moving to another tab closes the panel, and it stays closed (and nothing is kept on the server)
    await b.click('nav button', 'API');
    await b.waitFor(`!document.querySelector('.drawer')`);
    await b.click('nav button', 'Relations');
    await b.waitFor(`document.querySelector('.card')`);
    await sleep(700);
    assert.equal(await b.eval(`!!document.querySelector('.drawer')`), false, 'coming back does not reopen it');
    assert.deepEqual((await saved()).tabs, [], 'the open files are not kept');
    // open it again yourself
    await b.click('.card .codebtn-head');
    await b.waitFor(`document.querySelector('.drawer .ln')`);
    await add('c.py');
    await b.waitFor(`document.querySelectorAll('.drawer .ctab').length === 2`);
    await add('d.py');
    await b.waitFor(`document.querySelectorAll('.drawer .ctab').length === 3`);
    // 🗺 Show on map: the active file's box opens in Relations
    await b.click('.drawer .cmap');
    await b.waitFor(`document.querySelector('.card')`);
    // closing a tab keeps the others; Notes open means at most 2
    await b.click('.drawer .ctab .x', '');
    await b.waitFor(`document.querySelectorAll('.drawer .ctab').length === 2`);
    await b.click('.dock button.tab-notes');
    await b.waitFor(`document.querySelector('.notes-panel')`);
    await add('b.py');
    assert.match(
      await b.eval(`document.querySelector('.cpick .clim').textContent`),
      /2 files is the most while Notes is open/,
    );
    await b.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'Escape',
      code: 'Escape',
      windowsVirtualKeyCode: 27,
    });
    // a reload does not open the panel by itself
    await sleep(700);
    await b.goto(`${calls}/?file=file:a.py`, `document.querySelector('.card')`);
    await sleep(500);
    assert.equal(await b.eval(`!!document.querySelector('.drawer')`), false, 'closed after a reload');
    await b.click('.card .codebtn-head');
    await b.waitFor(`document.querySelector('.drawer .ln')`);
    await add('c.py');
    await b.waitFor(`document.querySelectorAll('.drawer .ctab').length === 2`);
    // closing the last tabs closes the panel
    await b.click('.drawer .ctab .x', '');
    await b.click('.drawer .ctab .x', '');
    await b.waitFor(`!document.querySelector('.drawer')`);
  },
);

test(
  '📝 notes: drag the header to move the panel; it snaps to the nearer side (a plain click does nothing)',
  { skip },
  async () => {
    await fresh(`${calls}/?file=file:a.py`, `document.querySelector('.card')`);
    const saved = async () => (await (await fetch(`${calls}/state`)).json()).project.notes;
    const mouse = (type: string, x: number, y: number) =>
      b.send('Input.dispatchMouseEvent', {
        type,
        x,
        y,
        button: 'left',
        buttons: type === 'mouseReleased' ? 0 : 1,
        clickCount: 1,
      });
    await b.click('.dock button.tab-notes');
    await b.waitFor(`document.querySelector('.notes-panel.side-right')`);
    const head = await b.eval(
      `(() => { const r = document.querySelector('.notes-panel h3').getBoundingClientRect(); return { x: r.x + 10, y: r.y + r.height / 2, w: innerWidth }; })()`,
    );
    // a plain click on the header changes nothing
    await mouse('mousePressed', head.x, head.y);
    await mouse('mouseReleased', head.x, head.y);
    await sleep(300);
    assert.ok(await b.eval(`!!document.querySelector('.notes-panel.side-right')`), 'still on the right');
    // drag it across to the left half: while dragging, the left edge is outlined and the panel follows the mouse
    await mouse('mousePressed', head.x, head.y);
    for (const x of [head.x - 100, head.x - 300, 120]) await mouse('mouseMoved', x, head.y);
    await b.waitFor(`document.querySelector('.notes-snap.left')`);
    assert.ok(
      await b.eval(`document.querySelector('.notes-panel').style.transform.includes('translateX(-')`),
      'it follows the mouse',
    );
    await mouse('mouseReleased', 120, head.y);
    await b.waitFor(`document.querySelector('.notes-panel.side-left') && !document.querySelector('.notes-snap')`);
    await sleep(700);
    assert.equal((await saved()).side, 'left', 'the new side is saved');
    // and back: dropping in the right half puts it on the right again
    const h2 = await b.eval(
      `(() => { const r = document.querySelector('.notes-panel h3').getBoundingClientRect(); return { x: r.x + 10, y: r.y + r.height / 2 }; })()`,
    );
    await mouse('mousePressed', h2.x, h2.y);
    for (const x of [h2.x + 200, h2.x + 700, head.w - 100]) await mouse('mouseMoved', x, h2.y);
    await b.waitFor(`document.querySelector('.notes-snap.right')`);
    await mouse('mouseReleased', head.w - 100, h2.y);
    await b.waitFor(`document.querySelector('.notes-panel.side-right')`);
    await sleep(700);
    assert.equal((await saved()).side, 'right');
    // a drag that ends on the same side leaves it there (and does not close or lose anything)
    await mouse('mousePressed', head.x, head.y);
    await mouse('mouseMoved', head.x - 30, head.y);
    await mouse('mouseReleased', head.x - 30, head.y);
    await sleep(300);
    assert.ok(await b.eval(`!!document.querySelector('.notes-panel.side-right')`));
  },
);

test(
  '🔄 Sync says what it is doing: spins, then reports "Already up to date" or exactly how many files are new, edited and removed',
  { skip },
  async () => {
    rmSync('test/.tmp-cap/syncmsg', { recursive: true, force: true });
    mkdirSync('test/.tmp-cap/syncmsg', { recursive: true });
    cpSync('test/fixtures/calls', 'test/.tmp-cap/syncmsg', { recursive: true });
    const { server, port } = await serve('test/.tmp-cap/syncmsg', 0, {}, true);
    servers.push(server);
    const url = `http://127.0.0.1:${port}`;
    const note = () => b.eval<string>(`document.querySelector('.sync-note')?.textContent ?? ''`);
    const press = () => realClick(`document.querySelector('nav button[title="Sync latest code"]')`);
    await fresh(`${url}/`, `document.querySelector('.tnode')`);
    // nothing changed: it spins while it works, then says so
    await press();
    await b.waitFor(`document.querySelector('.sync-btn.spin') && document.querySelector('.sync-btn').disabled`);
    assert.match(await note(), /Syncing/);
    await b.waitFor(`/Already up to date/.test(document.querySelector('.sync-note')?.textContent ?? '')`);
    assert.match(await note(), /^🐮 Already up to date!/);
    assert.equal(await b.eval(`document.querySelector('.sync-btn').disabled`), false, 'usable again');
    // one file edited
    writeFileSync(
      'test/.tmp-cap/syncmsg/a.py',
      'from b import mid\n\n\ndef top():\n    mid()\n    mid()\n\n\ndef helper():\n    return 1\n',
    );
    await press();
    await b.waitFor(`/Synced/.test(document.querySelector('.sync-note')?.textContent ?? '')`);
    assert.equal(await note(), '🐮 Synced! 1 edited');
    // one new file, one removed
    writeFileSync('test/.tmp-cap/syncmsg/brand_new.py', 'def extra():\n    return 1\n');
    rmSync('test/.tmp-cap/syncmsg/d.py');
    await press();
    await b.waitFor(`/new/.test(document.querySelector('.sync-note')?.textContent ?? '')`);
    assert.equal(await note(), '🐮 Synced! 1 new · 1 removed');
    // the message goes away by itself
    await b.waitFor(`!document.querySelector('.sync-note')`, 8000);
  },
);

test(
  '📝 notes: "Save in the project" writes the typed text to .codemap/notes in the project folder (and nothing from another site can)',
  { skip },
  async () => {
    const { readFileSync, existsSync } = await import('node:fs');
    rmSync('test/.tmp-cap/notesave', { recursive: true, force: true });
    mkdirSync('test/.tmp-cap/notesave', { recursive: true });
    cpSync('test/fixtures/calls', 'test/.tmp-cap/notesave', { recursive: true });
    const { server, port } = await serve('test/.tmp-cap/notesave', 0, {}, true);
    servers.push(server);
    const url = `http://127.0.0.1:${port}`;
    await fresh(`${url}/?file=file:a.py`, `document.querySelector('.card')`);
    await b.click('.dock button.tab-notes');
    await b.waitFor(`document.querySelector('.notes-panel textarea')`);
    await b.type('.notes-panel textarea', '# Plan\nsee **bold**');
    await b.click('.notes-dl > button');
    await b.click('.notes-menu button', 'Save this page in the project');
    await b.waitFor(`/Saved to/.test(document.querySelector('.notes-panel footer')?.textContent ?? '')`);
    assert.match(
      await b.eval(`document.querySelector('.notes-panel footer').textContent`),
      /✓ Saved to \.codemap\/notes\/notes\.md/,
    );
    // the file is on disk with exactly what was typed (the last keystrokes were sent first)
    assert.equal(readFileSync('test/.tmp-cap/notesave/.codemap/notes/notes.md', 'utf8'), '# Plan\nsee **bold**\n');
    assert.equal(readFileSync('test/.tmp-cap/notesave/.codemap/.gitignore', 'utf8'), '*\n');
    // another site (or anything not asking in JSON from here) is refused, and nothing new is written
    rmSync('test/.tmp-cap/notesave/.codemap', { recursive: true, force: true });
    const post = (headers: Record<string, string>) =>
      fetch(`${url}/notes/export`, { method: 'POST', body: '{}', headers });
    assert.equal((await post({ 'content-type': 'application/json', origin: 'http://evil.example' })).status, 403);
    assert.equal((await post({ 'content-type': 'text/plain' })).status, 415);
    assert.equal(existsSync('test/.tmp-cap/notesave/.codemap'), false, 'refused requests wrote nothing');
    assert.equal((await post({ 'content-type': 'application/json' })).status, 200, 'the page itself can');
  },
);

test(
  '🗂 code tabs: "Side by side" is off by default, shows the active file and one other in two columns, and is remembered',
  { skip },
  async () => {
    await fresh(`${calls}/?file=file:a.py`, `document.querySelector('.card')`);
    const saved = async () => (await (await fetch(`${calls}/state`)).json()).project.codeTabs;
    const panes = () =>
      b.eval<string[]>(
        `[...document.querySelectorAll('.drawer .pane')].map(p => p.querySelector('.dbody').textContent)`,
      );
    const shownTabs = () =>
      b.eval<string[]>(`[...document.querySelectorAll('.drawer .ctab.on > button:not(.x)')].map(x => x.textContent)`);
    const add = async (q: string) => {
      await b.click('.drawer .cplus');
      await b.waitFor(`document.querySelector('.cpick input')`);
      await b.type('.cpick input', q);
      await b.waitFor(`document.querySelector('.cpick .phit')`);
      await b.send('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key: 'Enter',
        code: 'Enter',
        windowsVirtualKeyCode: 13,
      });
    };
    await b.click('.card .codebtn-head');
    await b.waitFor(`document.querySelector('.drawer .ln')`);
    await add('c.py');
    await b.waitFor(`document.querySelectorAll('.drawer .ctab').length === 2`);
    await add('d.py');
    await b.waitFor(`document.querySelectorAll('.drawer .ctab').length === 3`);
    // off by default: one file on screen
    assert.equal(await b.eval(`document.querySelectorAll('.drawer .pane').length`), 1);
    assert.equal(await b.eval(`document.querySelector('.csplit input').checked`), false);
    // switch it on: the active file (d.py) and the one before it (c.py), left to right in tab order
    await b.click('.csplit');
    await b.waitFor(`document.querySelectorAll('.drawer .pane').length === 2`);
    await b.waitFor(
      `document.querySelectorAll('.drawer .dbody')[0].textContent.includes('def leaf') && document.querySelectorAll('.drawer .dbody')[1].textContent.includes('def ping')`,
    );
    assert.deepEqual(await shownTabs(), ['c.py', 'd.py']);
    assert.equal(
      await b.eval(`document.querySelectorAll('.drawer .pmap').length`),
      2,
      'each column can show its own file on the map',
    );
    // a tab that is not on screen: it becomes the active one, and the file that was active stays beside it
    await b.click('.drawer .ctab > button', 'a.py');
    await b.waitFor(`document.querySelectorAll('.drawer .dbody')[0].textContent.includes('from b import mid')`);
    assert.deepEqual(await shownTabs(), ['a.py', 'd.py']);
    assert.match((await panes())[1], /def ping/);
    // clicking in the other column moves the focus there (the blue mark), nothing is reloaded or lost
    await realClick(`document.querySelectorAll('.drawer .pane')[1].querySelector('header')`);
    await b.waitFor(`document.querySelectorAll('.drawer .pane')[1].classList.contains('focus')`);
    assert.deepEqual(await shownTabs(), ['a.py', 'd.py']);
    // the switch is remembered (saved on the server); the files are not, and the panel stays closed after a reload
    await sleep(700);
    assert.equal((await saved()).split, true);
    await b.goto(`${calls}/?file=file:a.py`, `document.querySelector('.card')`);
    await sleep(500);
    assert.equal(await b.eval(`!!document.querySelector('.drawer')`), false, 'closed after a reload');
    await b.click('.card .codebtn-head');
    await b.waitFor(`document.querySelector('.drawer .ln')`);
    await add('c.py');
    await add('d.py');
    await b.waitFor(`document.querySelectorAll('.drawer .ctab').length === 3`);
    await b.waitFor(`document.querySelectorAll('.drawer .pane').length === 2`); // the switch was still on
    assert.equal(await b.eval(`document.querySelector('.csplit input').checked`), true);
    // closing a file in one column: the other stays; down to one file there is one column (the switch stays on)
    await b.eval(`document.querySelectorAll('.drawer .pane')[0].querySelector('.start-x').click()`);
    await b.waitFor(`document.querySelectorAll('.drawer .ctab').length === 2`);
    assert.equal((await shownTabs()).length, 2, 'two files left, still side by side');
    await b.eval(`document.querySelectorAll('.drawer .pane')[0].querySelector('.start-x').click()`);
    await b.waitFor(
      `document.querySelectorAll('.drawer .ctab').length === 1 && document.querySelectorAll('.drawer .pane').length === 1`,
    );
    assert.equal(await b.eval(`document.querySelector('.csplit input').checked`), true, 'the switch is still on');
    // a window too narrow for two columns: the switch is unavailable and one file is shown
    await add('b.py');
    await b.waitFor(`document.querySelectorAll('.drawer .pane').length === 2`);
    await b.send('Emulation.setDeviceMetricsOverride', {
      width: 900,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false,
    });
    try {
      await b.waitFor(`document.querySelectorAll('.drawer .pane').length === 1`);
      assert.equal(await b.eval(`document.querySelector('.csplit input').disabled`), true);
    } finally {
      // back to the size every test here uses (clearing the override would give the real, smaller window)
      await b.send('Emulation.setDeviceMetricsOverride', {
        width: 1500,
        height: 950,
        deviceScaleFactor: 1,
        mobile: false,
      });
    }
    await b.waitFor(`document.querySelectorAll('.drawer .pane').length === 2`);
  },
);

test(
  'The search results close when you click anywhere else, also on the map (which keeps the box focused)',
  { skip },
  async () => {
    await fresh(`${calls}/?file=file:a.py`, `document.querySelector('.card')`);
    // the map's pan/zoom cancels the mouse-down, so the browser does not move the focus away from the box by itself
    await b.eval(
      `document.querySelector('.react-flow__pane').addEventListener('mousedown', (e) => e.preventDefault())`,
    );
    const open = () => b.eval<boolean>(`document.querySelector('.search .results') !== null`);
    const focused = () => b.eval<boolean>(`document.activeElement === document.querySelector('.search input')`);
    for (const target of ['.react-flow__pane', 'header h1']) {
      await realClick(`document.querySelector('.search input')`);
      await b.waitFor(`document.querySelector('.search .results')`);
      assert.equal(await open(), true, 'opens on click');
      await realClick(`document.querySelector('${target}')`);
      await b.waitFor(`document.querySelector('.search .results') === null`);
      assert.equal(await focused(), false, `the box is let go after a click on ${target}`);
    }
    // clicking inside the box (a result) still works: it is not closed by its own click
    await realClick(`document.querySelector('.search input')`);
    await b.type('.search input', 'mid');
    await b.waitFor(`document.querySelector('.search .hit')`);
    assert.equal(await b.eval(`document.querySelector('.search input').value`), 'mid');
  },
);

test('Notes: the Pages list and the Export menu close when you click anywhere else', { skip }, async () => {
  await fresh(`${calls}/?file=file:a.py`, `document.querySelector('.tnode, .card')`);
  await b.click('.tab-notes');
  await b.waitFor(`document.querySelector('.notes-panel textarea, aside.notes textarea')`);
  const here = (sel: string) => b.eval<boolean>(`document.querySelector('${sel}') !== null`);
  // the Pages list: stays open while you use it, closes on a click outside it (the map, the Notes text)
  for (const outside of ['.react-flow__pane', 'aside.notes textarea, .notes-panel textarea']) {
    await realClick(`document.querySelector('button[aria-label="All pages"]')`);
    await b.waitFor(`document.querySelector('.notes-list')`);
    await realClick(`document.querySelector('.notes-list input')`); // clicking inside it keeps it open
    await sleep(150);
    assert.equal(await here('.notes-list'), true, 'still open after a click inside');
    await realClick(`document.querySelector('${outside}')`);
    await b.waitFor(`document.querySelector('.notes-list') === null`);
  }
  // its own button still toggles it
  await realClick(`document.querySelector('button[aria-label="All pages"]')`);
  await b.waitFor(`document.querySelector('.notes-list')`);
  await realClick(`document.querySelector('button[aria-label="All pages"]')`);
  await b.waitFor(`document.querySelector('.notes-list') === null`);
  // the Export menu: the same
  await realClick(`document.querySelector('button[aria-label="Export notes"]')`);
  await b.waitFor(`document.querySelector('.notes-menu')`);
  await realClick(`document.querySelector('.react-flow__pane')`);
  await b.waitFor(`document.querySelector('.notes-menu') === null`);
});

test(
  '🗂 code panel: 🗺 from the API tab jumps to the map and keeps the panel; a plain tab change closes it',
  { skip },
  async () => {
    await fresh(`${calls}/?file=file:a.py`, `document.querySelector('.card')`);
    await b.click('nav button', 'API');
    await b.waitFor(`document.querySelector('.codebtn-head')`);
    await b.click('.codebtn-head');
    await b.waitFor(`document.querySelector('.drawer .ln')`);
    await b.click('.drawer .cmap');
    await b.waitFor(`document.querySelector('.card')`); // now on Relations
    await sleep(700);
    assert.equal(await b.eval(`!!document.querySelector('.drawer')`), true, 'the panel stayed open after 🗺');
    // …and from here an ordinary move to another tab closes it
    await b.click('nav button', 'API');
    await b.waitFor(`!document.querySelector('.drawer')`);
  },
);

test(
  'The Welcome card stops above the round buttons (Notes, AI, Diff, Git) instead of sitting on them',
  { skip },
  async () => {
    await fresh(`${calls}/`, `document.querySelector('.start')`);
    const gap = async () =>
      b.eval<number>(`(() => {
      const card = document.querySelector('.start').getBoundingClientRect();
      const top = Math.min(...[...document.querySelectorAll('.dock button')].map((x) => x.getBoundingClientRect().top));
      return top - card.bottom; // positive: clear of the buttons
    })()`);
    assert.equal(await b.eval(`document.querySelectorAll('.dock button').length >= 4`), true, 'the buttons are there');
    assert.equal((await gap()) >= 0, true, 'a normal window');
    // a short window: the card gets shorter (and scrolls inside) rather than reaching the buttons
    await b.send('Emulation.setDeviceMetricsOverride', {
      width: 1500,
      height: 700,
      deviceScaleFactor: 1,
      mobile: false,
    });
    try {
      await sleep(300);
      assert.equal((await gap()) >= 0, true, 'a short window');
    } finally {
      await b.send('Emulation.setDeviceMetricsOverride', {
        width: 1500,
        height: 950,
        deviceScaleFactor: 1,
        mobile: false,
      });
    }
  },
);

test(
  'Impact: the answer box sits in the top-right corner, clear of the buttons, the trail, Notes and the code panel, and has a ✕',
  { skip },
  async () => {
    await fresh(`${dead}/`, `document.querySelector('.tnode')`);
    await b.type('.search input', 'blast used.py');
    await b.waitFor(`document.querySelector('.results .hit.ask')`);
    await b.key('Enter');
    await b.waitFor(`document.querySelector('.impact-banner') && document.querySelector('.inode.k-target')`);
    const box = (sel: string) =>
      b.eval<{ l: number; r: number; t: number; b: number } | null>(
        `(() => { const e = document.querySelector('${sel}'); if (!e) return null; const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; })()`,
      );
    const W = 1500;
    let ban = (await box('.impact-banner'))!;
    assert.equal(ban.r <= W - 10 && ban.l > W / 2, true, 'in the right half, inside the window');
    // under the whole row of buttons and the trail: nothing of the row is covered
    const rowBottom = await b.eval<number>(
      `Math.max(...[...document.querySelectorAll('.trail, .trail *, .pageswitch, .tools button')].map(e => e.getBoundingClientRect().bottom).filter(v => v < 120))`,
    );
    assert.equal(ban.t >= rowBottom, true, `below the buttons and the trail (${ban.t} vs ${rowBottom})`);
    // Notes open: the box moves left of the panel
    await b.click('.dock button.tab-notes');
    await b.waitFor(`document.querySelector('.notes-panel')`);
    await sleep(400);
    const notes = (await box('.notes-panel'))!;
    ban = (await box('.impact-banner'))!;
    assert.equal(ban.r <= notes.l, true, `clear of Notes (${ban.r} vs ${notes.l})`);
    await b.click('.dock button.tab-notes');
    // the code panel open: the same
    await b.click('.inode button, .inode .codebtn-head');
    await b.waitFor(`document.querySelector('.drawer')`);
    await sleep(400);
    const drawer = (await box('.drawer'))!;
    ban = (await box('.impact-banner'))!;
    assert.equal(ban.r <= drawer.l, true, `clear of the code panel (${ban.r} vs ${drawer.l})`);
    await b.eval(`document.querySelector('.drawer .start-x')?.click()`);
    // ✕ closes the box; asking again brings it back; the box's text is just the sentence
    assert.doesNotMatch(await b.eval<string>(`document.querySelector('.impact-banner').innerText`), /✕/);
    await b.click('.impact-banner .impact-x');
    await b.waitFor(`!document.querySelector('.impact-banner')`);
    await b.type('.search input', 'blast main.py');
    await b.waitFor(`document.querySelector('.results .hit.ask')`);
    await b.key('Enter');
    await b.waitFor(`document.querySelector('.impact-banner')`);
  },
);

test(
  '🗂 side by side: drag the line between the two files, it keeps room for both, double-click resets, and it is remembered',
  { skip },
  async () => {
    await fresh(`${calls}/?file=file:a.py`, `document.querySelector('.card')`);
    const add = async (q: string) => {
      await b.click('.drawer .cplus');
      await b.waitFor(`document.querySelector('.cpick input')`);
      await b.type('.cpick input', q);
      await b.waitFor(`document.querySelector('.cpick .phit')`);
      await b.send('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key: 'Enter',
        code: 'Enter',
        windowsVirtualKeyCode: 13,
      });
    };
    const widths = () =>
      b.eval<{ a: number; b: number; share: number }>(`(() => {
        const p = [...document.querySelectorAll('.drawer .pane')].map(x => x.getBoundingClientRect().width);
        return { a: p[0], b: p[1], share: Number(document.querySelector('.pane-grip').getAttribute('aria-valuenow')) };
      })()`);
    const gripPoint = () =>
      b.eval<{ x: number; y: number }>(
        `(() => { const r = document.querySelector('.pane-grip').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 200 }; })()`,
      );
    const drag = async (dx: number) => {
      const p = await gripPoint();
      const m = (type: string, x: number) =>
        b.send('Input.dispatchMouseEvent', {
          type,
          x,
          y: p.y,
          button: 'left',
          buttons: type === 'mouseReleased' ? 0 : 1,
          clickCount: 1,
        });
      await m('mouseMoved', p.x);
      await m('mousePressed', p.x);
      for (let i = 1; i <= 8; i++) await m('mouseMoved', p.x + (dx * i) / 8);
      await m('mouseReleased', p.x + dx);
      await sleep(150);
    };
    const pressKey = (key: string, code: number) =>
      b.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, windowsVirtualKeyCode: code });
    await b.click('.card .codebtn-head');
    await b.waitFor(`document.querySelector('.drawer .ln')`);
    // one file: no line to drag
    assert.equal(await b.eval(`!!document.querySelector('.pane-grip')`), false, 'nothing to drag with one file');
    await add('c.py');
    await b.waitFor(`document.querySelectorAll('.drawer .ctab').length === 2`);
    await b.click('.csplit');
    await b.waitFor(`document.querySelectorAll('.drawer .pane').length === 2 && document.querySelector('.pane-grip')`);
    // equal halves to begin with
    let w = await widths();
    assert.equal(Math.abs(w.a - w.b) <= 4, true, `equal to begin with (${w.a} / ${w.b})`);
    assert.equal(w.share, 50);
    // drag it right: the left file grows by about as much as the right one shrinks
    await drag(120);
    let w2 = await widths();
    assert.equal(w2.a - w.a > 90 && w.b - w2.b > 90, true, `moved right (${w.a}->${w2.a}, ${w.b}->${w2.b})`);
    assert.equal(w2.share > 50, true);
    // far past either end: each file keeps its room
    await drag(2000);
    w2 = await widths();
    assert.equal(w2.b >= 230, true, `the right file keeps room (${w2.b})`);
    await drag(-4000);
    w2 = await widths();
    assert.equal(w2.a >= 230, true, `the left file keeps room (${w2.a})`);
    // the keyboard: arrows move it, Home puts it back to halves
    await b.eval(`document.querySelector('.pane-grip').focus()`);
    const before = (await widths()).share;
    await pressKey('ArrowRight', 39);
    assert.equal((await widths()).share > before, true, 'ArrowRight moves it right');
    await pressKey('Home', 36);
    assert.equal((await widths()).share, 50, 'Home: halves');
    // remembered: dragged, then after a reload and opening two files again it is where it was
    await drag(-100);
    const kept = (await widths()).share;
    assert.equal(kept < 50, true);
    assert.equal(await b.eval(`localStorage.getItem('codemap.splitShare') !== null`), true, 'saved in this browser');
    await b.goto(`${calls}/?file=file:a.py`, `document.querySelector('.card')`);
    await b.click('.card .codebtn-head');
    await b.waitFor(`document.querySelector('.drawer .ln')`);
    await add('c.py');
    await b.waitFor(`document.querySelectorAll('.drawer .pane').length === 2 && document.querySelector('.pane-grip')`);
    assert.equal((await widths()).share, kept, 'back where it was after a reload');
    // double-click: equal halves again, and nothing is kept any more
    const p = await gripPoint();
    await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', clickCount: 2 });
    await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', clickCount: 2 });
    await sleep(200);
    w = await widths();
    assert.equal(w.share, 50, 'double-click resets');
    assert.equal(Math.abs(w.a - w.b) <= 4, true);
    assert.equal(await b.eval(`localStorage.getItem('codemap.splitShare')`), null, 'the reset is remembered too');
  },
);

test(
  'Markdown opens in the code panel drawn (Preview) with a Raw switch; text files open as plain text; settings files are not offered',
  { skip },
  async () => {
    await fresh(`${docs}/?file=file:README.md`, `document.querySelector('.card')`);
    await b.click('.card button[title="Open the whole file"]');
    await b.waitFor(`document.querySelector('.drawer .md-preview')`);
    const h = await b.eval<string>(`document.querySelector('.drawer .md-preview h1').innerText`);
    assert.equal(h, 'The docs project', 'the heading is drawn, without the # sign');
    const html = await b.eval<string>(`document.querySelector('.drawer .md-preview').innerHTML`);
    assert.match(html, /<em>markdown<\/em>/, 'italic is drawn');
    assert.match(html, /<code>code span<\/code>/, 'a code span is drawn');
    assert.equal((html.match(/<li>/g) ?? []).length, 2, 'the two bullets are a list');
    assert.equal(await b.eval(`!!document.querySelector('.drawer .code')`), false, 'no line-number view in Preview');

    await b.click('.drawer .md-seg button', 'Raw');
    await b.waitFor(`document.querySelector('.drawer .code .ln')`);
    const md = await b.eval<string>(`document.querySelector('.drawer .code').innerText`);
    assert.match(md, /# The docs project/, 'Raw shows the text as written');
    assert.match(md, /Some \*markdown\* text with a `code span`\./);
    assert.match(md, /- second point/);
    await b.click('.drawer .md-seg button', 'Preview');
    await b.waitFor(`document.querySelector('.drawer .md-preview')`);
    const questions = await b.eval<string>(
      `(document.querySelector('.drawer .dactions') || { innerText: '' }).innerText`,
    );
    assert.doesNotMatch(questions, /What breaks|Path to/, 'a document has no callers to ask about');

    await fresh(`${docs}/?file=file:notes/todo.txt`, `document.querySelector('.card')`);
    await b.click('.card button[title="Open the whole file"]');
    await b.waitFor(`document.querySelector('.drawer .code .ln')`);
    assert.match(
      await b.eval<string>(`document.querySelector('.drawer .code').innerText`),
      /Call the printer person\./,
    );
    assert.equal(
      await b.eval(`!!document.querySelector('.drawer .md-seg')`),
      false,
      'a text file has no Preview switch',
    );

    // a real-world README: tables, numbered lists and quotes are drawn; raw HTML and images are not run or fetched; only web links are links
    await fresh(`${docs}/?file=file:GUIDE.md`, `document.querySelector('.card')`);
    await b.click('.card button[title="Open the whole file"]');
    await b.waitFor(`document.querySelector('.drawer .md-preview table')`);
    const cells = await b.eval<string[]>(
      `[...document.querySelectorAll('.drawer .md-preview td, .drawer .md-preview th')].map(x => x.innerText.trim())`,
    );
    assert.deepEqual(cells, ['Command', 'What it does', 'blast', 'what breaks', 'dead', 'unused code']);
    assert.equal(await b.eval(`document.querySelectorAll('.drawer .md-preview ol li').length`), 2, 'numbered list');
    assert.equal(await b.eval(`!!document.querySelector('.drawer .md-preview blockquote')`), true, 'quote');
    assert.equal(
      await b.eval(`!!document.querySelector('.drawer .md-preview img, .drawer .md-preview script')`),
      false,
      'no image fetched, no script',
    );
    assert.match(
      await b.eval<string>(`document.querySelector('.drawer .md-preview').innerText`),
      /<script>alert\(1\)<\/script>/,
      'raw HTML is shown as text',
    );
    const links = await b.eval<string[]>(
      `[...document.querySelectorAll('.drawer .md-preview a')].map(a => a.getAttribute('href') + '|' + (a.getAttribute('target') || ''))`,
    );
    assert.ok(links.includes('https://example.com|_blank'), `web link opens in a new tab: ${links}`);
    assert.ok(!links.some((l) => /javascript:/i.test(l)), 'a javascript: link is not a link');
    assert.ok(links.includes('#|'), 'a relative link goes nowhere');

    // a settings file shows in the tree like any file, but its content is never fetched into the page
    await fresh(`${docs}/?file=file:config.yaml`, `document.querySelector('.card')`);
    await b.click('.card button[title="Open the whole file"]');
    await b.waitFor(`document.querySelector('.drawer')`);
    await sleep(600);
    assert.doesNotMatch(await b.eval<string>(`document.querySelector('.drawer').innerText`), /not-for-the-code-panel/);
  },
);

test(
  'The fold button at the bottom right hides Notes, AI, Compare, Repo and Center all, shows them again, and remembers it',
  { skip },
  async () => {
    await fresh(`${calls}/?file=file:a.py`, `document.querySelector('.card')`);
    const shown = (sel: string) =>
      b.eval<boolean>(
        `(() => { const e = document.querySelector('${sel}'); return !!e && e.getBoundingClientRect().width > 0; })()`,
      );
    const box = (sel: string) =>
      b.eval<{ l: number; r: number; t: number; b: number }>(
        `(() => { const r = document.querySelector('${sel}').getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; })()`,
      );
    for (const s of ['.dock', '.center-btn', '.dock-toggle']) assert.equal(await shown(s), true, `${s} is there`);
    // layout: the fold button is bottom-right, the compass is to its left on the same row, the buttons stand above
    const t = await box('.dock-toggle'),
      c = await box('.center-btn'),
      n = await box('.dock .tab-notes');
    assert.ok(c.r <= t.l, 'Center all sits left of the fold button');
    assert.ok(Math.abs(c.b - t.b) <= 2, 'on the same row');
    assert.ok(n.r <= c.l, 'Notes sits left of Center all');
    assert.ok(Math.abs(n.b - t.b) <= 2, 'on the same row too');
    for (const s of ['.tab-ai', '.tab-changes', '.tab-open']) {
      const x = await box(`.dock .${s.slice(1)}`);
      assert.ok(Math.abs(x.r - t.r) <= 2 && x.b <= t.t, `${s} stands in the column above the fold button`);
    }
    assert.equal(await b.eval(`document.querySelector('.dock-toggle').title`), 'Hide these buttons');

    await b.click('.dock-toggle');
    await b.waitFor(`document.querySelector('main.dock-off')`);
    assert.equal(await shown('.dock'), false, 'Notes, AI, Compare and Repo are hidden');
    assert.equal(await shown('.center-btn'), false, 'Center all is hidden too');
    assert.equal(await shown('.dock-toggle'), true, 'the fold button stays so they can come back');
    assert.equal(await b.eval(`document.querySelector('.dock-toggle').title`), 'Show the buttons');

    // remembered: the server has it, and a fresh page opens folded
    await sleep(1200);
    await b.goto(`${calls}/?file=file:a.py`, `document.querySelector('.card')`);
    assert.equal(await shown('.dock'), false, 'still folded after a reload');

    await b.click('.dock-toggle');
    await b.waitFor(`!document.querySelector('main.dock-off')`);
    for (const s of ['.dock', '.center-btn']) assert.equal(await shown(s), true, `${s} is back`);
    await sleep(1200);
  },
);

test(
  'The Welcome card ends part-way through the 2nd "Lots of files lean on these" row (faded): the rest scrolls, and it grows when a list above is opened',
  { skip },
  async () => {
    await fresh(`${calls}/`, `document.querySelector('.start')`);
    await sleep(400);
    const m = () =>
      b.eval<{
        client: number;
        scroll: number;
        hubTop: number;
        hubBottom: number;
        repoBottom: number;
        fade: boolean;
      }>(`(() => {
        const c = document.querySelector('.start'), h = document.querySelectorAll('.start .hub')[1], r = document.querySelector('.start .repo');
        const cb = c.getBoundingClientRect();
        return { client: c.clientHeight, scroll: c.scrollHeight, hubTop: h.getBoundingClientRect().top - cb.top, hubBottom: h.getBoundingClientRect().bottom - cb.top, repoBottom: r.getBoundingClientRect().bottom - cb.top, fade: c.classList.contains('more-below') };
      })()`);
    const a = await m();
    assert.ok(a.hubTop < a.client - 10, 'the 2nd file row starts inside the card');
    assert.ok(a.hubBottom > a.client, 'but it is cut off at the bottom (greyed by the fade)');
    assert.ok(a.scroll > a.client + 100, 'the rest (more files, Link a repo...) scrolls');
    assert.equal(a.fade, true, 'the fade shows while there is more below');

    // opening the commands list above makes the card taller, so the same cut stays
    await b.click('.start .more-btn', 'more');
    await sleep(300);
    const g = await m();
    assert.ok(g.client > a.client, 'the card grew with the list');
    assert.ok(g.hubBottom > g.client, 'still cut through the 2nd file row');

    // scroll to the end: "Link a repo" is in view and the fade goes
    await b.eval(`document.querySelector('.start').scrollTop = 99999`);
    await sleep(300);
    const e = await m();
    assert.equal(e.fade, false, 'no fade at the end');
    assert.ok(e.repoBottom <= e.client + 2, 'the "Link a repo" button is in view now');
  },
);

test(
  'Clicking a line lights it and the two boxes it joins (the other lines fade); clicking it again, or the background, puts it back',
  { skip },
  async () => {
    await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.card .row.flatrow')`);
    await clickRow('items');
    await clickRow('bp');
    await b.waitFor(
      `document.querySelectorAll('.react-flow__node').length === 3 && document.querySelectorAll('.react-flow__edge').length === 2`,
    );
    await sleep(1500); // let the draw-in animation and the camera settle
    // a real click on the line itself (not on a row): find a point on its path that nothing else covers
    const spot = await b.eval<{ x: number; y: number; id: string; source: string; target: string } | null>(`(() => {
      for (const g of document.querySelectorAll('.react-flow__edge')) {
        const p = g.querySelector('path.react-flow__edge-path'), m = p.getScreenCTM(), len = p.getTotalLength();
        for (let t = 0.2; t < 0.9; t += 0.05) {
          const q = p.getPointAtLength(len * t), x = m.a * q.x + m.c * q.y + m.e, y = m.b * q.x + m.d * q.y + m.f;
          if (g.contains(document.elementFromPoint(x, y))) return { x, y, id: g.getAttribute('data-id'), source: g.dataset.source || '', target: g.dataset.target || '' };
        }
      }
      return null;
    })()`);
    assert.ok(spot, 'there is a spot on a line that can be clicked');
    const press = async (x: number, y: number) => {
      await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    };
    await press(spot.x, spot.y);
    await b.waitFor(`document.querySelectorAll('.react-flow__node.peek').length === 2`);
    const lit = await b.eval<number[]>(
      `[...document.querySelectorAll('.react-flow__edge-path')].map(p => Number(getComputedStyle(p).opacity))`,
    );
    assert.equal(lit.filter((o) => o === 1).length, 1, `one line lit: ${lit}`);
    assert.equal(lit.filter((o) => o < 0.5).length, 1, `the other fades: ${lit}`);
    const thick = await b.eval<number>(
      `Math.max(...[...document.querySelectorAll('.react-flow__edge-path')].map(p => parseFloat(p.style.strokeWidth) || 0))`,
    );
    assert.ok(thick >= 4, 'the clicked line is thicker');

    await press(spot.x, spot.y); // again: back to normal
    await b.waitFor(`document.querySelectorAll('.react-flow__node.peek').length === 0`);
    // a click on a box header must still work (the line's click area sits behind the boxes)
    assert.equal(await b.eval(`document.querySelectorAll('.react-flow__node').length`), 3);

    await press(spot.x, spot.y);
    await b.waitFor(`document.querySelectorAll('.react-flow__node.peek').length === 2`);
    await b.eval(`document.querySelector('.react-flow__pane').click()`); // the background
    await b.waitFor(`document.querySelectorAll('.react-flow__node.peek').length === 0`);
  },
);

test(
  'Center all and the other round buttons stay visible with the code panel open, and with the Notes panel too',
  { skip },
  async () => {
    await fresh(`${calls}/?file=file:a.py`, `document.querySelector('.card')`);
    const seen = (sel: string) =>
      b.eval<boolean>(
        `(() => { const e = document.querySelector('${sel}'); if (!e) return false; const r = e.getBoundingClientRect(); if (!r.width) return false; const t = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!t && (t === e || e.contains(t)); })()`,
      );
    const all = async (when: string) => {
      for (const s of ['.center-btn', '.dock-toggle', '.dock .tab-notes', '.dock .tab-ai'])
        assert.equal(await seen(s), true, `${s} is in view and not covered (${when})`);
      const g = await b.eval<{ n: number; c: number }>(
        `(() => ({ n: document.querySelector('.dock .tab-notes').getBoundingClientRect().right, c: document.querySelector('.center-btn').getBoundingClientRect().left }))()`,
      );
      assert.ok(g.n <= g.c, `Notes sits left of Center all (${when})`);
    };
    await all('no panel');
    await b.click('.card button[title="Open the whole file"]');
    await b.waitFor(`document.querySelector('.drawer .code .ln')`);
    await sleep(500);
    await all('code panel only');
    await b.click('.dock button.tab-notes');
    await b.waitFor(`document.querySelector('.notes-panel')`);
    await sleep(500);
    await all('code panel and Notes');
  },
);

test(
  'Tidy up fits the boxes clear of the round buttons (the strip at the right), also in a narrow window where the boxes fill the width',
  { skip },
  async () => {
    await b.send('Emulation.setDeviceMetricsOverride', {
      width: 640,
      height: 760,
      deviceScaleFactor: 1,
      mobile: false,
    });
    try {
      await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.card .row.flatrow')`);
      await clickRow('items');
      await clickRow('bp');
      await b.waitFor(`document.querySelectorAll('.react-flow__node').length === 3`);
      await b.click('.canvas-bar .tidy');
      await sleep(1800); // the boxes slide, then the camera fits them
      const m = await b.eval<{ right: number; view: number; hits: string[] }>(`(() => {
        const R = (e) => e.getBoundingClientRect();
        const btns = [...document.querySelectorAll('.dock button, .center-btn, .dock-toggle')];
        const hits = [];
        let right = 0;
        for (const n of document.querySelectorAll('.react-flow__node')) {
          const a = R(n);
          right = Math.max(right, a.right);
          for (const x of btns) { const c = R(x); if (a.left < c.right && c.left < a.right && a.top < c.bottom && c.top < a.bottom) hits.push(n.dataset.id + ' / ' + (x.className || x.getAttribute('aria-label'))); }
        }
        return { right, view: R(document.querySelector('.react-flow')).right, hits };
      })()`);
      assert.deepEqual(m.hits, [], 'no box sits under a round button');
      assert.ok(
        m.right <= m.view - 70,
        `the boxes stop short of the button strip: right edge ${m.right}, window ${m.view}`,
      );
    } finally {
      await b.send('Emulation.clearDeviceMetricsOverride');
    }
  },
);

test(
  'API page, many endpoints: groups first (name, count, methods); a click opens the group as a tab with its callers and handlers; tabs can be closed; a search pick opens its group',
  { skip },
  async () => {
    await fresh(`${manyapi}/?tab=api&start=0`, `document.querySelector('.apigroup')`);
    const groups = () =>
      b.eval<string[]>(
        `[...document.querySelectorAll('.apigroup')].map(g => g.querySelector('.gname').textContent + '=' + g.querySelector('.gcount').textContent)`,
      );
    const tabs = () =>
      b.eval<string[]>(
        `[...document.querySelectorAll('.apitab')].map(t => t.innerText.replace(/\\s+/g, ' ').replace(/ ×$/, '').trim())`,
      );
    assert.deepEqual(await groups(), [
      '/billing=6',
      '/items=6',
      '/orders=6',
      '/reports=6',
      '/users=6',
      'No matching route=1',
    ]);
    assert.match(
      await b.eval<string>(`document.querySelector('.apigroup').innerText`),
      /GET 3[\s\S]*DELETE[\s\S]*POST[\s\S]*PUT/,
      'the methods are shown on the group',
    );
    assert.equal(await b.eval(`document.querySelectorAll('.apinode').length`), 0, 'nothing but groups at first');
    assert.deepEqual(await tabs(), ['All groups 6']);
    const open = (name: string) =>
      b.eval(
        `[...document.querySelectorAll('.apigroup')].find(g => g.textContent.includes(${JSON.stringify(name)})).click()`,
      );
    await open('/orders');
    await b.waitFor(`document.querySelectorAll('.apinode').length >= 12`);
    assert.deepEqual(await tabs(), ['All groups 6', '/orders 6']);
    assert.equal(
      await b.eval(`document.querySelectorAll('.apigroup').length`),
      0,
      'the group page is replaced by the group',
    );
    const titles = await b.eval<string[]>(`[...document.querySelectorAll('.apinode .t')].map(t => t.textContent)`);
    assert.ok(
      titles.some((t) => /POST\s*\/$/.test(t)),
      titles.join(' | '),
    );
    assert.ok(
      titles.some((t) => /list_orders/.test(t)),
      'its handlers are drawn',
    );
    assert.ok(
      titles.some((t) => /client\.ts/.test(t)),
      'and who calls it',
    );
    assert.ok(!titles.some((t) => /\/users/.test(t)), 'other groups are not drawn');
    assert.ok(!titles.some((t) => /\/api/.test(t)), 'the start every route shares (/api) is left out of the boxes');
    // back to all groups, open a second one: both tabs stay
    await b.click('.apitab', 'All groups');
    await b.waitFor(`document.querySelectorAll('.apigroup').length === 6`);
    await open('/users');
    await b.waitFor(
      `document.querySelector('.apitab.on')?.textContent.includes('/users') && document.querySelectorAll('.apinode').length >= 12`,
    );
    assert.deepEqual(await tabs(), ['All groups 6', '/orders 6', '/users 6']);
    // closing the tab on show goes back to all groups
    await b.click('.apitab.on .x');
    await b.waitFor(`document.querySelectorAll('.apigroup').length === 6`);
    assert.deepEqual(await tabs(), ['All groups 6', '/orders 6']);
    // a pick from the search box opens the group the endpoint is in
    await b.type('.search input', 'DELETE /api/billing');
    await b.waitFor(`document.querySelector('.results .hit')`);
    await b.key('Enter');
    await b.waitFor(
      `document.querySelector('.apitab.on')?.textContent.includes('/billing') && [...document.querySelectorAll('.apinode .t')].some(t => t.textContent.includes('DELETE'))`,
    );
    assert.deepEqual(await tabs(), ['All groups 6', '/orders 6', '/billing 6']);
  },
);

test(
  'API page boxes are short: file names (the whole path on hover), a count of callers instead of a path, columns beside what they are wired to, and the legend is behind a ?',
  { skip },
  async () => {
    await fresh(`${manyapi}/?tab=api&start=0`, `document.querySelector('.apigroup')`);
    await b.eval(`[...document.querySelectorAll('.apigroup')].find(g => g.textContent.includes('/orders')).click()`);
    await b.waitFor(`document.querySelectorAll('.apinode').length >= 12`);
    await sleep(500);
    // a box by what it shows: an endpoint is its method and its path ("GET/orders"), the others their title
    const box = (text: string) =>
      `[...document.querySelectorAll('.apinode')].find(n => n.querySelector('.t').textContent.trim() === ${JSON.stringify(text)})`;
    // a caller: the file name only, the path in the tooltip; no language word
    assert.equal(await b.eval(`${box('client.ts')}.querySelector('.s')`), null, 'no "typescript" line');
    assert.match(await b.eval<string>(`${box('client.ts')}.title`), /^web\/client\.ts/);
    // a handler: its name, and the file name (not the folder) under it, the path in the tooltip
    assert.equal(await b.eval(`${box('list_orders')}.querySelector('.s').textContent`), 'server.py');
    assert.match(await b.eval<string>(`${box('list_orders')}.title`), /^svc\/server\.py/);
    // an endpoint: no path line, a count of callers, the whole path in the tooltip
    assert.equal(await b.eval(`${box('GET/')}.querySelector('.s').textContent`), '1 caller');
    assert.equal(await b.eval(`${box('DELETE/{}')}.querySelector('.s')`), null, 'nothing is said when nobody calls it');
    assert.match(await b.eval<string>(`${box('POST/')}.title`), /^\/api\/orders/);
    // each handler sits beside its endpoint (not stacked from the top)
    const tops = await b.eval<number[]>(
      `[${box('GET/{}')}, ${box('get_orders')}].map(n => Math.round(n.getBoundingClientRect().top))`,
    );
    assert.ok(Math.abs(tops[0] - tops[1]) <= 8, `endpoint and handler are level: ${tops}`);
    // long file and handler names stay on one line with an ellipsis; an endpoint's path may wrap, but only at / or -
    assert.deepEqual(
      await b.eval(
        `(() => { const s = getComputedStyle(${box('list_orders')}.querySelector('.t')); return [s.textOverflow, s.whiteSpace]; })()`,
      ),
      ['ellipsis', 'nowrap'],
    );
    assert.equal(await b.eval(`getComputedStyle(${box('GET/')}.querySelector('.t')).wordBreak`), 'normal');
    // the legend is behind a ?
    assert.equal(await b.eval(`!!document.querySelector('.apihelp')`), false);
    await b.click('.apihelp-btn');
    assert.match(
      await b.eval<string>(`document.querySelector('.apihelp').innerText`),
      /Solid line[\s\S]*inferred[\s\S]*Red dashed box/,
    );
    await b.click('.apihelp-btn');
    assert.equal(await b.eval(`!!document.querySelector('.apihelp')`), false);
  },
);

test(
  'API page, a big group tab: a header per resource (with its count) that folds its endpoints; the rest are under "Other endpoints"',
  { skip },
  async () => {
    await fresh(`${subres}/?tab=api&start=0`, `document.querySelector('.apigroup')`);
    await b.eval(`[...document.querySelectorAll('.apigroup')].find(g => g.textContent.includes('/auth')).click()`);
    await b.waitFor(`document.querySelectorAll('.subhead').length > 0`);
    const heads = () =>
      b.eval<string[]>(
        `[...document.querySelectorAll('.subhead')].map(h => h.querySelector('.sname').textContent + '=' + h.querySelector('.scount').textContent)`,
      );
    assert.deepEqual(await heads(), ['/me=3', '/permissions=2', '/roles=6', 'Other endpoints=5']);
    const shown = () => b.eval<number>(`document.querySelectorAll('.apinode.ep').length`);
    assert.equal(await shown(), 16, 'all 16 endpoints of /auth show');
    // a header folds its endpoints (and the callers and handlers wired only to them)
    await b.eval(`[...document.querySelectorAll('.subhead')].find(h => h.textContent.includes('/roles')).click()`);
    await b.waitFor(`document.querySelectorAll('.apinode.ep').length === 10`);
    assert.equal(
      await b.eval(`[...document.querySelectorAll('.apinode .t')].some(t => t.textContent.includes('assign'))`),
      false,
      'the /roles endpoints are gone',
    );
    assert.deepEqual(await heads(), ['/me=3', '/permissions=2', '/roles=6', 'Other endpoints=5'], 'the header stays');
    await b.eval(`[...document.querySelectorAll('.subhead')].find(h => h.textContent.includes('/roles')).click()`);
    await b.waitFor(`document.querySelectorAll('.apinode.ep').length === 16`);
    // a small tab has no headers
    await b.click('.apitab', 'All groups');
    await b.eval(`[...document.querySelectorAll('.apigroup')].find(g => g.textContent.includes('/items')).click()`);
    await b.waitFor(`document.querySelectorAll('.apinode.ep').length === 3`);
    assert.equal(await b.eval(`document.querySelectorAll('.subhead').length`), 0);
  },
);
