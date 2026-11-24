// End-to-end UI tests: real server + real (headless) Chromium. Skipped automatically if no Chromium is installed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import type { Server } from 'node:http';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { serve } from '../src/serve.js';
import { Browser, findChromium } from './helpers/browser.js';

const chromium = findChromium();
const skip = chromium ? false : 'no Chromium found';
let b: Browser; let api = ''; let prefix = ''; let gopkg = ''; let methods = ''; let ov = ''; let many = ''; const servers: Server[] = [];

const HOME = resolve('test/.tmp-home-ui');                 // where the servers keep saved state during these tests (never your real one)
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
before(async () => {
  if (skip) return;
  process.env.CODEMAP_HOME = HOME; rmSync(HOME, { recursive: true, force: true });
  execSync('npx vite build viewer', { stdio: 'ignore' });              // the server serves viewer/dist
  for (const [dir, set] of [['test/fixtures/api', (u: string) => (api = u)], ['test/fixtures/prefix', (u: string) => (prefix = u)], ['test/fixtures/gopkg', (u: string) => (gopkg = u)], ['test/fixtures/methods', (u: string) => (methods = u)], ['test/fixtures/overview', (u: string) => (ov = u)], ['test/fixtures/many', (u: string) => (many = u)]] as const) {
    const { server, port } = await serve(dir, 0, {}, true);
    servers.push(server); set(`http://127.0.0.1:${port}`);
  }
  b = await Browser.launch(chromium!);
});
after(async () => { await b?.close(); servers.forEach(s => s.close()); delete process.env.CODEMAP_HOME; rmSync(HOME, { recursive: true, force: true }); rmSync('test/.tmp-state-ui', { recursive: true, force: true }); });

/**
 * Load a page with nothing remembered: browser storage and the server's saved state are wiped first. We visit a blank 404 page of
 * the same site (not the app), so nothing can save state in the gap between wiping and loading.
 */
async function fresh(url: string, ready?: string) {
  await b.goto(new URL('/__blank', url).href, 'document.body');
  await b.eval('localStorage.clear()');
  rmSync(HOME, { recursive: true, force: true });
  await b.goto(url, ready);
}
const activeTab = () => b.eval<string>(`document.querySelector('nav button.on')?.textContent ?? ''`);
const search = async (q: string) => { await b.type('.search input', q); await b.waitFor(`document.querySelector('.results .hit')`); await b.key('Enter'); };

test('opens on the Tree tab and shows the project (regression: blank page without ?tab=)', { skip }, async () => {
  await fresh(`${api}/`);
  assert.match(await activeTab(), /Tree/);
  assert.ok(await b.eval<number>(`document.querySelectorAll('.tnode').length`) > 3);
  assert.ok(await b.eval<string>(`document.body.innerText`).then(t => t.includes('svc')));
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
  const dimmed = await b.eval<number>(`[...document.querySelectorAll('.react-flow__node')].filter(n => n.style.opacity === '0.18').length`);
  assert.ok(dimmed > 5, `expected most nodes dimmed, got ${dimmed}`);
});

test('tree filter: hiding a language removes its files', { skip }, async () => {
  await fresh(`${api}/`);
  const hasPy = `[...document.querySelectorAll('.fname')].some(t => t.textContent.endsWith('.py'))`;
  assert.equal(await b.eval(hasPy), true);
  await b.click('.filters > button'); await b.click('.chip', 'Python');
  await b.waitFor(`!(${hasPy})`);
  assert.match(await b.eval<string>(`document.querySelector('.filters > button').textContent`), /\(1\)/);   // badge shows 1 active filter
});

test('api filter: hiding GET removes GET endpoints', { skip }, async () => {
  await fresh(`${api}/?tab=api`, `document.querySelector('.apinode')`);
  const getBadges = `[...document.querySelectorAll('.apinode .badge')].filter(x => x.textContent === 'GET').length`;
  assert.ok(await b.eval<number>(getBadges) > 0);
  await b.click('.filters > button'); await b.click('.chip', 'GET');
  await b.waitFor(`${getBadges} === 0`);
  assert.ok(await b.eval<number>(`document.querySelectorAll('.apinode .badge').length`) > 0, 'other methods remain');
});

test('relations: debug panel explains the file; third-party filter hides package imports', { skip }, async () => {
  await fresh(`${api}/?file=file:web/client.ts`, `document.querySelector('.card')`);
  await b.click('.open-all', 'ⓘ');
  await b.waitFor(`document.querySelector('.dbg')`);
  assert.match(await b.eval<string>(`document.querySelector('.dbg').innerText`), /axios/);
  const axiosRow = `[...document.querySelectorAll('.card .row .from')].some(x => x.textContent.includes('axios'))`;   // flat list: the package name is on the row
  assert.equal(await b.eval(axiosRow), true);
  await b.click('.filters > button'); await b.click('.chip', 'third-party');
  await b.waitFor(`!(${axiosRow})`);
});

test('relations: "imported by" opens the importing file with an arrow into this box', { skip }, async () => {
  await fresh(`${prefix}/?file=file:py/routers/items.py`, `document.querySelector('.card')`);
  await b.click('.filters > button'); await b.click('.opt', 'Used by');      // optional section: off by default
  await b.click('.toggle', 'Used by');
  await b.click('.row.user');
  await b.waitFor(`document.querySelectorAll('.react-flow__node').length === 2 && document.querySelectorAll('.react-flow__edge').length === 1`);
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
  await b.waitFor(hasHelper);                                                        // a.go calls helper() defined in b.go
  assert.match(await b.eval<string>(`[...document.querySelectorAll('.card .row')].find(r => r.textContent.includes('helper')).title`), /same Go package/);
  await b.click('.filters > button'); await b.click('.chip', 'same-package');
  await b.waitFor(`!(${hasHelper})`);
});

test('boxes are calm by default: no "What\'s inside" or "Used by" unless you tick them', { skip }, async () => {
  await fresh(`${prefix}/?file=file:py/routers/items.py`, `document.querySelector('.card')`);
  const optional = `[...document.querySelectorAll('.card .toggle')].filter(t => /inside|Used by/.test(t.textContent)).length`;
  assert.equal(await b.eval(optional), 0);
  await b.click('.filters > button');
  await b.click('.opt', "What's inside"); await b.click('.opt', 'Used by');
  await b.waitFor(`${optional} === 2`);
});

test("What's inside lists things in the order they are written in the file (not alphabetically)", { skip }, async () => {
  await fresh(`${methods}/?file=file:ts/lib.ts`, `document.querySelector('.card')`);
  await b.click('.filters > button'); await b.click('.opt', "What's inside");
  await b.click('.toggle', "What's inside");
  await b.waitFor(`document.querySelector('.card .row.def')`);
  // lib.ts: helper (line 1), Widget (2), Widget.make (4), Widget.run (5). Alphabetical would start with "Widget".
  assert.deepEqual(await b.eval<string[]>(`[...document.querySelectorAll('.card .row.def .name')].map(x => x.textContent)`), ['helper', 'Widget', 'Widget.make', 'Widget.run']);
});

test('boxes list what a file uses as one flat list in file order; "Group by source file" regroups them', { skip }, async () => {
  await fresh(`${gopkg}/?file=file:a.go`, `document.querySelector('.card .row.flatrow')`);
  assert.equal(await b.eval<number>(`document.querySelectorAll('.card .grp-head').length`), 0, 'flat by default');
  const names = await b.eval<string[]>(`[...document.querySelectorAll('.card .row.flatrow .name')].map(x => x.textContent.replace('best guess', ''))`);
  assert.deepEqual(names.slice(0, 3), ['helper', 'Config', 'maxRetries'], `file order, got ${names}`);   // a.go uses them on lines 12, 13, 14
  assert.match(await b.eval<string>(`document.querySelector('.card .sect').textContent`), /^Uses \d+ things? from 1 file$/);   // the summary line
  await b.click('.filters > button'); await b.click('.opt', 'Group by source file');
  await b.waitFor(`document.querySelectorAll('.card .grp-head').length >= 1 && !document.querySelector('.card .row.flatrow')`);
});

test('rows stay short: no file name on clickable rows (it is in the tooltip), unless you tick "Which file each one comes from"', { skip }, async () => {
  await fresh(`${gopkg}/?file=file:a.go`, `document.querySelector('.card .row.flatrow')`);
  const first = `document.querySelector('.card .row.flatrow')`;
  assert.match(await b.eval<string>(`${first}.querySelector('.from').textContent`), /^line \d+$/);          // just where it is in this file
  assert.match(await b.eval<string>(`${first}.title`), /^From b\.go/);                                       // where it leads, on hover
  await b.click('.filters > button'); await b.click('.opt', 'Which file each one comes from');
  await b.waitFor(`/b\\.go · line \\d+/.test(${first}.querySelector('.from').textContent)`);
});

test('rows you cannot click through (packages) still say where they come from', { skip }, async () => {
  await fresh(`${api}/?file=file:web/client.ts`, `document.querySelector('.card .row.flatrow')`);
  assert.ok(await b.eval<boolean>(`[...document.querySelectorAll('.card .row.flatrow .from')].some(x => x.textContent.includes('📦 axios'))`));
});

test('boxes can be closed one by one, and "Clear all" empties the canvas', { skip }, async () => {
  await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.card')`);
  await b.click('.open-all', 'open all');                                      // main.py + the two files it uses
  const nodes = `document.querySelectorAll('.react-flow__node').length`;
  await b.waitFor(`${nodes} === 3`);
  const before = await b.eval<number>(nodes);
  await b.click('.card .open-all.close');                                      // ✕ on the first box
  await b.waitFor(`${nodes} === ${before - 1}`);
  await b.click('.clear-all');
  await b.waitFor(`${nodes} === 0 && document.querySelector('.msg')`);
  assert.match(await b.eval<string>(`document.querySelector('.msg').innerText`), /All clear/);
  assert.equal(await b.eval(`!!document.querySelector('.clear-all')`), false, 'button hides when there is nothing to clear');
});

test('Tidy up lines boxes into columns without overlap, even after they were dragged on top of each other', { skip }, async () => {
  await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.card')`);
  await b.click('.open-all', 'open all');
  const nodes = `document.querySelectorAll('.react-flow__node').length`;
  await b.waitFor(`${nodes} === 3`);
  const rectsJs = `[...document.querySelectorAll('.react-flow__node')].map(n => { const r = n.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })`;
  type R = { x: number; y: number; w: number; h: number };
  const overlaps = (rs: R[]) => rs.some((a, i) => rs.slice(i + 1).some(c => a.x < c.x + c.w - 1 && c.x < a.x + a.w - 1 && a.y < c.y + c.h - 1 && c.y < a.y + a.h - 1));
  await b.waitFor(`(() => { const rs = ${rectsJs}; return !rs.some((a, i) => rs.slice(i + 1).some(c => a.x < c.x + c.w - 1 && c.x < a.x + a.w - 1 && a.y < c.y + c.h - 1 && c.y < a.y + a.h - 1)); })()`, 4000);   // the canvas makes room by itself
  await b.eval(`new Promise(r => setTimeout(r, 900))`);                                  // let the layout settle before we grab a header
  assert.equal(overlaps(await b.eval<R[]>(rectsJs)), false, 'neat before we mess it up');

  // really drag box #2's header onto box #1's header (React Flow's own drag handling moves the box)
  const head = (i: number) => b.eval<{ x: number; y: number }>(`(() => { const r = document.querySelectorAll('.react-flow__node')[${i}].querySelector('.card-head').getBoundingClientRect(); return { x: r.x + 120, y: r.y + r.height / 2 }; })()`);   // title area (the far-left edge of a header can sit under an arrow's click area)
  const from = await head(1), to = await head(0);
  await b.drag(from.x, from.y, to.x + 30, to.y + 20);
  assert.equal(overlaps(await b.eval<R[]>(rectsJs)), true, 'the drag put two boxes on top of each other');

  await b.click('.tidy');
  await b.waitFor(`document.querySelector('.react-flow.tidying') === null`, 4000);       // slide animation finished
  const after = await b.eval<R[]>(rectsJs);
  assert.equal(after.length, 3);
  assert.equal(overlaps(after), false, `still overlapping: ${JSON.stringify(after)}`);
  assert.ok(new Set(after.map(r => Math.round(r.x))).size >= 2, 'at least two columns');
});

test('arrows never sit on top of a box header (their invisible click area is off)', { skip }, async () => {
  await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.card')`);
  await b.click('.open-all', 'open all');
  await b.waitFor(`document.querySelectorAll('.react-flow__node').length === 3`);
  await b.eval(`new Promise(r => setTimeout(r, 600))`);
  const hit = await b.eval<string>(`(() => { const n = document.querySelectorAll('.react-flow__node')[1]; const r = n.querySelector('.card-head').getBoundingClientRect();
    const e = document.elementFromPoint(r.x + 20, r.y + r.height / 2); return e && n.contains(e) ? 'box' : (e?.getAttribute('class') ?? 'nothing'); })()`);
  assert.equal(hit, 'box');
});

test('Start here: a first visit shows a friendly summary with a best-guess starting file', { skip }, async () => {
  await fresh(`${api}/`, `document.querySelector('.start')`);
  const text = await b.eval<string>(`document.querySelector('.start').innerText`);
  assert.match(text, /Welcome to\s+api/);
  assert.match(text, /\d+ code files? in \d+ folders/);
  assert.match(text, /Where to begin/);
  assert.match(text, /gosvc\/main\.go/);                                                  // it has the main() function
  assert.match(text, /API endpoints?/);
  assert.ok(await b.eval<number>(`document.querySelectorAll('.start-btn.primary').length`) === 1, 'one obvious next step');
});

test('Start here: the starting-file button opens that file in Relations and the panel goes away', { skip }, async () => {
  await fresh(`${api}/`, `document.querySelector('.start')`);
  await b.click('.start-btn.primary');
  await b.waitFor(`document.querySelector('.card')`);
  assert.match(await activeTab(), /Relations/);
  assert.match(await b.eval<string>(`document.querySelector('.card .card-head b').textContent`), /main\.go/);
  await b.click('nav button', 'Tree');
  assert.equal(await b.eval(`!!document.querySelector('.start')`), false, 'stays closed once you have used it');
});

test('Start here: "Explore on my own" is remembered for the project, and 🏠 Start brings it back', { skip }, async () => {
  await fresh(`${api}/`, `document.querySelector('.start')`);
  await b.click('.start-own');
  await b.waitFor(`!document.querySelector('.start')`);
  await sleep(500);
  await b.goto(`${api}/`);                                                                // reload: still closed
  await b.eval(`new Promise(r => setTimeout(r, 500))`);
  assert.equal(await b.eval(`!!document.querySelector('.start')`), false);
  await b.click('nav button', '🏠');
  await b.waitFor(`document.querySelector('.start')`);
});

test('Start here: not shown when a link already points somewhere (deep links, ?tab=)', { skip }, async () => {
  await fresh(`${api}/?file=file:gosvc/main.go`, `document.querySelector('.card')`);
  assert.equal(await b.eval(`!!document.querySelector('.start')`), false);
  await fresh(`${api}/?tab=api`, `document.querySelector('.apinode')`);
  assert.equal(await b.eval(`!!document.querySelector('.start')`), false);
});

test('Start here: the API button opens the API tab; the empty Relations page offers a way back to it', { skip }, async () => {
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
});

const clickCode = (rowText: string, scope = '.card .row') =>
  b.eval(`(() => { const r = [...document.querySelectorAll(${JSON.stringify(scope)})].find(x => x.textContent.includes(${JSON.stringify(rowText)})); if (!r) return false; r.querySelector('.codebtn').click(); return true; })()`);

test('Code drawer: </> on a row shows the highlighted definition next to the line that uses it', { skip }, async () => {
  await fresh(`${gopkg}/?file=file:a.go`, `document.querySelector('.card .row.flatrow')`);
  assert.equal(await clickCode('helper'), true);
  await b.waitFor(`document.querySelector('.drawer .code .src')`);
  const head = await b.eval<string>(`document.querySelector('.drawer header').innerText`);
  assert.match(head, /helper/); assert.match(head, /b\.go/); assert.match(head, /lines 12–12/);
  await b.waitFor(`document.querySelectorAll('.drawer .code').length === 2`);                              // call site + definition
  const text = await b.eval<string>(`document.querySelector('.drawer .dbody').innerText`);
  assert.match(text, /Where it's called\s*a\.go/); assert.match(text, /What it does\s*b\.go/);      // each section says which file it is from
  assert.match(await b.eval<string>(`document.querySelector('.drawer .ln.focus').innerText`), /helper\(1\)/);   // the exact calling line in a.go
  assert.match(await b.eval<string>(`[...document.querySelectorAll('.drawer .code')].pop().innerText`), /func helper\(n int\)/);
  assert.ok(await b.eval<number>(`document.querySelectorAll('.drawer .hljs-keyword').length`) > 0, 'syntax highlighted');
});

test('Code drawer: closes with Esc or ✕; "Show the whole file" widens it and marks the function', { skip }, async () => {
  await fresh(`${gopkg}/?file=file:a.go`, `document.querySelector('.card .row.flatrow')`);
  await clickCode('helper');
  await b.waitFor(`document.querySelectorAll('.drawer .code').length === 2`);
  const defLines = `[...document.querySelectorAll('.drawer .code')].pop().querySelectorAll('.ln').length`;
  assert.equal(await b.eval(defLines), 1, 'just the one-line function');
  await b.click('.drawer .chip-link', 'whole file');
  await b.waitFor(`${defLines} > 5`);
  assert.ok(await b.eval<number>(`document.querySelectorAll('.drawer .ln.mark').length`) >= 1, 'the function is still marked inside the file');
  await b.click('.drawer .chip-link', 'Just this one');
  await b.waitFor(`${defLines} === 1`);
  await b.key('Escape');
  await b.waitFor(`!document.querySelector('.drawer')`);
  await clickCode('helper'); await b.waitFor(`document.querySelector('.drawer')`);
  await b.click('.drawer .start-x'); await b.waitFor(`!document.querySelector('.drawer')`);
});

test('Code drawer: "What\'s inside" rows open the code of a class with its whole body', { skip }, async () => {
  await fresh(`${methods}/?file=file:ts/lib.ts`, `document.querySelector('.card')`);
  await b.click('.filters > button'); await b.click('.opt', "What's inside");
  await b.click('.toggle', "What's inside");
  await b.waitFor(`document.querySelector('.card .row.def')`);
  assert.equal(await clickCode('Widget', '.card .row.def'), true);                                           // first match: the class itself
  await b.waitFor(`document.querySelector('.drawer .code .src')`);
  assert.match(await b.eval<string>(`document.querySelector('.drawer header').innerText`), /lines 2–7/);
  assert.equal(await b.eval(`document.querySelectorAll('.drawer .code .ln').length`), 6);
  assert.equal(await b.eval(`!!document.querySelector('.drawer .dbody h4') && /Where it's called/.test(document.querySelector('.drawer .dbody').innerText)`), false, 'no call site when it was not opened from a caller');
  assert.ok(await b.eval<string>(`document.querySelector('.drawer footer a').getAttribute('href')`).then(h => /^vscode:\/\/file\/.*\/ts\/lib\.ts:2$/.test(h)), 'open in editor link');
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
  await b.eval(`const f = window.fetch; window.fetch = (u, ...r) => String(u).startsWith('/source') ? Promise.resolve(new Response(JSON.stringify({ error: 'not a code file of this project' }), { status: 404 })) : f(u, ...r)`);
  await clickCode('helper');
  await b.waitFor(`document.querySelector('.drawer .code-problem')`);
  assert.match(await b.eval<string>(`document.querySelector('.drawer .code-problem').innerText`), /Couldn't read this file[\s\S]*↻/);
});


// ───────────────────────── trail ─────────────────────────
const stops = `[...document.querySelectorAll('.trail .stop')].map(x => x.textContent)`;
const clickRow = (text: string) => b.eval(`[...document.querySelectorAll('.card .row.flatrow')].find(r => r.textContent.includes(${JSON.stringify(text)})).click()`);

test('Trail: records the path you click through, and "open all" is not a step', { skip }, async () => {
  await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.trail .stop')`);
  assert.deepEqual(await b.eval(stops), ['main.py']);
  await b.click('.open-all', 'open all');                                                 // two files opened at once...
  await b.waitFor(`document.querySelectorAll('.react-flow__node').length === 3`);
  assert.deepEqual(await b.eval(stops), ['main.py'], '...but you did not follow either');
  await b.click('.clear-all');
  await b.waitFor(`document.querySelectorAll('.trail .stop').length === 0`);              // (clear also forgets the trail)
  await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.trail .stop')`);
  await clickRow('items');
  await b.waitFor(`document.querySelectorAll('.trail .stop').length === 2`);
  assert.deepEqual(await b.eval(stops), ['main.py', 'items.py']);
  assert.match(await b.eval<string>(`document.querySelector('.trail .stop.cur').textContent`), /items\.py/);
});

test('Trail: back and forward (buttons and Alt+arrows) move between stops and mark that box', { skip }, async () => {
  await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.trail .stop')`);
  await clickRow('items'); await b.waitFor(`document.querySelectorAll('.trail .stop').length === 2`);
  const cur = `document.querySelector('.trail .stop.cur').textContent`;
  const marked = `document.querySelector('.react-flow__node.selected')?.textContent ?? ''`;
  await b.click('.trail .tool.tiny', '‹');
  await b.waitFor(`/main\.py/.test(${cur})`);
  await b.waitFor(`/main\.py/.test(${marked})`);                                       // the box has the yellow halo
  assert.equal(await b.eval(`document.querySelectorAll('.trail .tool.tiny')[0].disabled`), true, 'nothing before the first stop');
  await b.click('.trail .tool.tiny', '›');
  await b.waitFor(`/items\.py/.test(${cur})`);
  await b.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true }))`);
  await b.waitFor(`/main\.py/.test(${cur})`);
  await b.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true }))`);
  await b.waitFor(`/items\.py/.test(${cur})`);
});

test('Trail: a stop whose box you closed reopens when you click it; going back then somewhere new drops the old forward steps', { skip }, async () => {
  await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.trail .stop')`);
  await clickRow('items'); await b.waitFor(`document.querySelectorAll('.trail .stop').length === 2`);
  await b.eval(`[...document.querySelectorAll('.react-flow__node')].find(n => n.textContent.includes('items.py') && n.querySelector('.card-head b')?.textContent === 'items.py').querySelector('.open-all.close').click()`);
  await b.waitFor(`document.querySelectorAll('.react-flow__node').length === 1`);
  await b.click('.trail .stop', 'items.py');                                              // the stop is still there; the box comes back
  await b.waitFor(`document.querySelectorAll('.react-flow__node').length === 2`);
  await b.click('.trail .stop', 'main.py');                                               // back to the start...
  await b.waitFor(`/main\.py/.test(document.querySelector('.trail .stop.cur').textContent)`);
  await clickRow('bp');                                                                   // ...and somewhere new
  await b.waitFor(`document.querySelectorAll('.trail .stop').length === 2 && ${stops}[1].includes('bp.py')`);
  const after = await b.eval<string[]>(stops);
  assert.equal(after[0], 'main.py'); assert.ok(after[1].includes('bp'), after[1]);                  // a clicked symbol shows its name, with the file small
  assert.ok(!after.some(t => t.includes('items')), 'items.py was a forward step: gone');
});

// ───────────────────────── explored progress ─────────────────────────
const pill = `(document.querySelector('.prog .num')?.textContent ?? '')`;

test('Progress: the header pill counts the code files you have opened, once each, and not other files', { skip }, async () => {
  await fresh(`${ov}/?file=file:js/app.js`, `document.querySelector('.card')`);
  await b.waitFor(`${pill}.includes('1 / 7')`);
  await sleep(500);
  await b.goto(`${ov}/?file=file:js/app.js`, `document.querySelector('.card')`);        // reload: remembered, and opening it again doesn't double count
  await b.waitFor(`${pill}.includes('1 / 7')`);
  await fresh(`${ov}/?file=file:docs/readme.md`, `document.querySelector('.card')`);
  await b.eval(`new Promise(r => setTimeout(r, 400))`);
  assert.ok((await b.eval<string>(pill)).includes('0 / 7'));                                  // a markdown file is not code
});

test('Progress: explored files and folders get rings in the tree', { skip }, async () => {
  await fresh(`${ov}/?file=file:js/app.js`, `document.querySelector('.card')`);
  await b.click('.open-all', 'open all');                                                // opens other.js and util.js too: 3 of the 4 files in js/
  await b.waitFor(`${pill}.includes('3 / 7')`);
  await b.click('nav button', 'Tree');
  await b.waitFor(`document.querySelectorAll('.tnode.explored').length === 3`);
  assert.equal(await b.eval(`[...document.querySelectorAll('.tnode .ring title')].some(t => t.textContent === '3 of 4 files explored')`), true, 'the js folder shows a ring: 3 of its 4 files');
  assert.equal(await b.eval(`[...document.querySelectorAll('.tnode .ring title')].some(t => t.textContent === '3 of 7 files explored')`), true, 'and the whole project: 3 of 7');
  assert.equal(await b.eval(`!!document.querySelector('.tnode .ring.full')`), false, 'not complete yet (3 of 4)');
});

test('Progress: finishing a folder celebrates once (toast + gold ring); start over resets', { skip }, async () => {
  await fresh(`${ov}/?file=file:js/app.js`, `document.querySelector('.card')`);
  await b.click('.open-all', 'open all'); await b.waitFor(`${pill}.includes('3 / 7')`);
  assert.equal(await b.eval(`!!document.querySelector('.toast')`), false, 'no party yet');
  await search('third.js');                                                              // the last file of js/
  await b.waitFor(`document.querySelector('.toast')`);
  assert.match(await b.eval<string>(`document.querySelector('.toast').innerText`), /explored every file in js\//);
  await b.click('nav button', 'Tree');
  await b.waitFor(`document.querySelector('.tnode .ring.full')`);
  await sleep(500);
  await b.goto(`${ov}/?file=file:js/util.js`, `document.querySelector('.card')`);       // revisit: already celebrated
  await b.eval(`new Promise(r => setTimeout(r, 500))`);
  assert.equal(await b.eval(`!!document.querySelector('.toast')`), false, 'celebrated once only');
  await b.click('nav button', '🏠');
  await b.waitFor(`document.querySelector('.start .linklike')`);
  await b.click('.start .linklike', 'start over');
  await b.waitFor(`${pill}.includes('0 / 7')`);
});

// ───────────────────────── motion ─────────────────────────
test('Motion: tree children slide out of the folder you open', { skip }, async () => {
  await fresh(`${ov}/`, `document.querySelector('.tnode')`);
  await b.click('.start-own');
  const before = await b.eval<number>(`document.querySelectorAll('.tnode').length`);
  await b.clickSvg('.tnode', 'tool');                                                    // cmd/tool starts folded (it is two levels down)
  await b.waitFor(`document.querySelectorAll('.tnode').length > ${before}`);
  assert.ok(await b.eval<number>(`document.querySelectorAll('.tin.enter').length`) >= 1, 'new nodes carry the enter animation');
  assert.equal(await b.eval(`getComputedStyle(document.querySelector('.tin.enter')).animationName`), 'tree-in');
});

test('Motion: a new arrow draws itself in and then settles into its normal look; the camera brings the new box into view', { skip }, async () => {
  await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.card .row.flatrow')`);
  await b.eval(`new Promise(r => setTimeout(r, 800))`);
  await clickRow('items');
  await b.waitFor(`document.querySelector('.react-flow__edge.draw')`, 3000);          // drawing
  await b.waitFor(`!document.querySelector('.react-flow__edge.draw')`, 3000);          // done: class removed again
  assert.equal(await b.eval(`document.querySelectorAll('.react-flow__edge').length`), 1);
  // the camera glided so the new box is fully on screen
  await b.waitFor(`(() => { const n = [...document.querySelectorAll('.react-flow__node')].find(x => x.querySelector('.card-head b')?.textContent === 'items.py'); const r = n.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 60 && r.bottom <= innerHeight; })()`, 4000);
});

test('Motion: nothing animates when the system asks for reduced motion', { skip }, async () => {
  await b.emulate([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  try {
    await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.card .row.flatrow')`);
    assert.equal(await b.eval(`getComputedStyle(document.querySelector('.card')).animationName`), 'none');
    await clickRow('items');
    await b.waitFor(`document.querySelectorAll('.react-flow__edge').length === 1`);
    assert.equal(await b.eval(`(() => { const p = document.querySelector('.react-flow__edge .react-flow__edge-path'); return getComputedStyle(p).animationName; })()`), 'none');
    await fresh(`${ov}/`, `document.querySelector('.start')`);
    assert.equal(await b.eval(`getComputedStyle(document.querySelector('.start')).animationName`), 'none');
  } finally { await b.emulate([]); }
});


// ───────────────────────── round 2: feedback from first real use ─────────────────────────
const rowNames = `[...document.querySelectorAll('.card .row.flatrow .name')].map(x => x.textContent)`;

test('Rows are fully readable: clickable rows are not dimmed (the tree-link style used to leak onto them)', { skip }, async () => {
  await fresh(`${many}/?file=file:a.py`, `document.querySelector('.card .row.flatrow')`);
  assert.equal(await b.eval(`getComputedStyle(document.querySelector('.card .row.link')).opacity`), '1');
  assert.equal(await b.eval(`getComputedStyle(document.querySelector('.card .row.link .name')).color === getComputedStyle(document.querySelector('.card')).color`), true, 'names use the normal text colour');
});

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
  await b.click('.filters > button'); await b.click('.opt', 'Group by source file');
  await b.waitFor(`document.querySelectorAll('.card .grp-rows .row').length === 4`);
  await b.click('.card .grp-rows .more');
  await b.waitFor(`document.querySelectorAll('.card .grp-rows .row').length === 7`);
  await b.click('.card .grp-rows .more');
  await b.waitFor(`document.querySelectorAll('.card .grp-rows .row').length === 4`);
});

test('Built-in libraries are one collapsible group that opens underneath and folds back', { skip }, async () => {
  await fresh(`${many}/?file=file:a.py`, `document.querySelector('.card .row.flatrow')`);
  const std = `document.querySelectorAll('.card .stdgrp .grp-rows .row').length`;
  assert.match(await b.eval<string>(`document.querySelector('.card .stdgrp .grp-head').innerText`), /Built-in libraries\s*2/);
  assert.equal(await b.eval(std), 0, 'folded by default');
  await b.click('.card .stdgrp .grp-head');
  await b.waitFor(`${std} === 2`);
  assert.deepEqual(await b.eval(`[...document.querySelectorAll('.card .stdgrp .grp-rows .name')].map(x => x.textContent).sort()`), ['os', 'sys']);
  await b.click('.card .stdgrp .grp-head');
  await b.waitFor(`${std} === 0`);                                                   // and back again
  assert.equal(await b.eval(`${rowNames}.length`), 4, 'built-ins never mix into the main list');
});

test('Every row carries a kind tag (func, class, var; Go: struct, const)', { skip }, async () => {
  await fresh(`${many}/?file=file:a.py`, `document.querySelector('.card .row.flatrow')`);
  await b.click('.card .more');
  await b.waitFor(`${rowNames}.length === 7`);
  const tags = await b.eval<Record<string, string>>(`Object.fromEntries([...document.querySelectorAll('.card .row.flatrow')].map(r => [r.querySelector('.name').textContent, r.querySelector('.tag')?.textContent ?? '']))`);
  assert.deepEqual(tags, { f1: 'func', f2: 'func', f3: 'func', f4: 'func', f5: 'func', C: 'class', X: 'var' });
  await fresh(`${gopkg}/?file=file:a.go`, `document.querySelector('.card .row.flatrow')`);
  const go = await b.eval<Record<string, string>>(`Object.fromEntries([...document.querySelectorAll('.card .row.flatrow')].map(r => [r.querySelector('.name').textContent, r.querySelector('.tag')?.textContent ?? '']))`);
  assert.equal(go.helper, 'func'); assert.equal(go.Config, 'struct'); assert.equal(go.maxRetries, 'const');
});

test('Clicking a row highlights the box it leads to and its arrow (others quieten); clicking empty canvas clears it; hover previews', { skip }, async () => {
  await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.card .row.flatrow')`);
  const selected = `document.querySelector('.react-flow__node.selected .card-head b')?.textContent ?? ''`;
  const widths = `[...document.querySelectorAll('.react-flow__edge .react-flow__edge-path')].map(p => p.style.strokeWidth)`;
  await clickRow('items'); await b.waitFor(`${selected} === 'items.py'`);
  await clickRow('bp');    await b.waitFor(`${selected} === 'bp.py'`);
  assert.equal(await b.eval(`document.querySelectorAll('.react-flow__node.selected').length`), 1, 'only the box you are on has the halo (not also the one you clicked in)');
  await b.waitFor(`${widths}.length === 2`);
  const w = await b.eval<string[]>(widths);
  assert.equal(w.filter(x => x === '4.5px' || x === '4.5').length, 1, `exactly one arrow lit: ${w}`);
  assert.ok(await b.eval<boolean>(`[...document.querySelectorAll('.react-flow__edge .react-flow__edge-path')].some(p => p.style.opacity === '0.22')`), 'the other arrow is quietened');
  await clickRow('items');                                                              // that box is already open: it still gets highlighted
  await b.waitFor(`${selected} === 'items.py'`);
  await b.eval(`document.querySelector('.react-flow__pane').click()`);                // empty canvas clears the highlight
  await b.waitFor(`![...document.querySelectorAll('.react-flow__edge .react-flow__edge-path')].some(p => p.style.opacity === '0.22')`);
  // hovering a row previews its box
  await b.eval(`[...document.querySelectorAll('.card .row.flatrow')].find(r => r.textContent.includes('bp')).dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))`);
  await b.waitFor(`document.querySelector('.react-flow__node.peek .card-head b')?.textContent === 'bp.py'`);
  await b.eval(`[...document.querySelectorAll('.card .row.flatrow')].find(r => r.textContent.includes('bp')).dispatchEvent(new MouseEvent('mouseout', { bubbles: true }))`);
  await b.waitFor(`!document.querySelector('.react-flow__node.peek')`);
});

test('Arrows are static: solid for sure matches, dashed for best guesses', { skip }, async () => {
  await fresh(`${methods}/?file=file:ts/main.ts`, `document.querySelector('.card .row.flatrow')`);
  const dash = (name: string) => b.eval<string>(`(() => { const row = [...document.querySelectorAll('.card .row.flatrow')].find(r => r.querySelector('.name').textContent === ${JSON.stringify(name)}); row.click(); return 'clicked'; })()`);
  await dash('helper'); await dash('Widget.run');                                       // Widget.run is a "best guess" (typed-variable call)
  await b.waitFor(`document.querySelectorAll('.react-flow__edge').length === 2`);
  await b.eval(`new Promise(r => setTimeout(r, 1200))`);                                // let the draw-in animation finish
  assert.equal(await b.eval(`!!document.querySelector('.react-flow__edge.animated')`), false, 'nothing moves');
  const styles = await b.eval<string[]>(`[...document.querySelectorAll('.react-flow__edge .react-flow__edge-path')].map(p => p.style.strokeDasharray || 'solid')`);
  assert.equal(styles.filter(x => x === 'solid').length, 1, String(styles));
  assert.equal(styles.filter(x => x !== 'solid').length, 1, String(styles));
});

test('Switching colour mode keeps every box, arrow and trail stop (and recolours them)', { skip }, async () => {
  await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.card .row.flatrow')`);
  await clickRow('items'); await clickRow('bp');
  await b.waitFor(`document.querySelectorAll('.react-flow__node').length === 3 && document.querySelectorAll('.react-flow__edge').length === 2`);
  const colors = `[...document.querySelectorAll('.react-flow__node .card-head')].map(h => h.style.background)`;
  const strokes = `[...document.querySelectorAll('.react-flow__edge .react-flow__edge-path')].map(p => p.style.stroke)`;
  const before = { head: await b.eval<string[]>(colors), stroke: await b.eval<string[]>(strokes), trail: await b.eval<string[]>(stops) };
  await b.click('.colour-btn');                                                        // -> a colour for every file
  await b.waitFor(`document.querySelector('.colour-btn').dataset.mode === 'file'`);
  assert.equal(await b.eval(`document.querySelectorAll('.react-flow__node').length`), 3, 'no box was lost');
  assert.equal(await b.eval(`document.querySelectorAll('.react-flow__edge').length`), 2, 'no arrow was lost');
  assert.deepEqual(await b.eval(stops), before.trail, 'the trail is untouched');
  assert.notDeepEqual(await b.eval(colors), before.head, 'boxes were recoloured');
  assert.notDeepEqual(await b.eval(strokes), before.stroke, 'arrows were recoloured');
});

test('The toolbar and trail fold away behind a small chevron, remembered, and the trail keeps recording while hidden', { skip }, async () => {
  await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.canvas-bar .tidy')`);
  await b.click('.canvas-bar .fold');
  await b.waitFor(`!document.querySelector('.canvas-bar .tidy') && !document.querySelector('.trail')`);
  await clickRow('items');                                                              // still works, and is still a step
  await b.waitFor(`document.querySelectorAll('.react-flow__node').length === 2`);
  await sleep(500);
  await b.goto(`${prefix}/?file=file:py/main.py`, `document.querySelector('.card')`);   // reload: still folded
  await b.eval(`new Promise(r => setTimeout(r, 400))`);
  assert.equal(await b.eval(`!!document.querySelector('.canvas-bar .tidy')`), false);
  await b.click('.canvas-bar .fold');
  await b.waitFor(`document.querySelector('.canvas-bar .tidy') && document.querySelector('.trail')`);
});

test('The project name is not next to the logo any more: it is in the tab title and the progress pill', { skip }, async () => {
  await fresh(`${api}/`, `document.querySelector('.prog')`);
  assert.equal(await b.eval(`!!document.querySelector('header .root')`), false);
  assert.match(await b.eval<string>(`document.title`), /codemap · api/);
  assert.equal(await b.eval(`document.querySelector('.prog .pname').textContent`), 'api');
  assert.match(await b.eval<string>(`document.querySelector('.prog').title`), /files read/);
});


// ───────────────────────── saved state lives with the server, per project ─────────────────────────
test('Saved state: your progress survives the server coming back on a different port', { skip }, async () => {
  await fresh(`${ov}/?file=file:js/app.js`, `document.querySelector('.card')`);
  await b.waitFor(`${pill}.includes('1 / 7')`);
  await sleep(500);
  const again = await serve('test/fixtures/overview', 0, {}, true);                    // same project, a brand-new port = a brand-new browser origin
  servers.push(again.server);
  await b.goto(`http://127.0.0.1:${again.port}/`, `document.querySelector('.tnode')`);
  await b.waitFor(`${pill}.includes('1 / 7')`);
});

test('Saved state: two projects with the same folder name do not share progress', { skip }, async () => {
  rmSync('test/.tmp-state-ui', { recursive: true, force: true });
  for (const side of ['a', 'b']) { mkdirSync(`test/.tmp-state-ui/${side}`, { recursive: true }); cpSync('test/fixtures/overview', `test/.tmp-state-ui/${side}/proj`, { recursive: true }); }
  const A = await serve('test/.tmp-state-ui/a/proj', 0, {}, true), B = await serve('test/.tmp-state-ui/b/proj', 0, {}, true);
  servers.push(A.server, B.server);
  await fresh(`http://127.0.0.1:${A.port}/?file=file:js/app.js`, `document.querySelector('.card')`);
  await b.waitFor(`${pill}.includes('1 / 7')`);
  await sleep(500);
  await b.goto(`http://127.0.0.1:${B.port}/`, `document.querySelector('.tnode')`);        // also called "proj", but a different folder
  await b.eval(`new Promise(r => setTimeout(r, 400))`);
  assert.ok((await b.eval<string>(pill)).includes('0 / 7'), 'the other "proj" starts from zero');
});

test('Saved state: colour mode follows you to other projects; filters belong to the project', { skip }, async () => {
  await fresh(`${api}/`, `document.querySelector('.prog')`);
  await b.click('.colour-btn');                                                          // -> a colour for every file
  await b.click('.filters > button'); await b.click('.chip', 'Python');                  // hide Python files in THIS project's tree
  await sleep(500);
  await b.goto(`${ov}/`, `document.querySelector('.prog')`);                           // a different project
  assert.equal(await b.eval(`document.querySelector('.colour-btn').dataset.mode`), 'file', 'the colour mode came along');
  assert.equal(await b.eval(`document.querySelector('.filters > button').textContent.includes('(')`), false, 'but the Python filter did not');
  await b.goto(`${api}/`, `document.querySelector('.prog')`);                          // back in the first one: its filter is still there
  assert.match(await b.eval<string>(`document.querySelector('.filters > button').textContent`), /\(1\)/);
});

test('Saved state: what older versions kept in the browser is imported once, not lost', { skip }, async () => {
  await b.goto(new URL('/__blank', ov).href, 'document.body');
  rmSync(HOME, { recursive: true, force: true });
  await b.eval(`localStorage.clear(); localStorage.setItem('explored:overview', JSON.stringify(['file:js/app.js', 'file:js/util.js'])); localStorage.setItem('colorMode', 'file'); localStorage.setItem('start:overview', '1')`);
  await b.goto(`${ov}/`, `document.querySelector('.prog')`);
  await b.waitFor(`${pill}.includes('2 / 7')`);
  assert.equal(await b.eval(`document.querySelector('.colour-btn').dataset.mode`), 'file');
  assert.equal(await b.eval(`!!document.querySelector('.start')`), false, 'the Start card stays dismissed');
  await sleep(500);
  const saved = (await (await fetch(`${ov}/state`)).json()) as any;                      // now it lives on the server
  assert.deepEqual(saved.project.explored.sort(), ['file:js/app.js', 'file:js/util.js']);
  assert.equal(saved.global.colorMode, 'file');
});

test('Tidy up, Clear all and colours are emoji buttons whose tooltips say what they do', { skip }, async () => {
  await fresh(`${prefix}/?file=file:py/main.py`, `document.querySelector('.canvas-bar .tidy')`);
  const info = (sel: string) => b.eval<{ text: string; title: string; label: string }>(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return { text: e.textContent.trim(), title: e.title, label: e.getAttribute('aria-label') }; })()`);
  const tidy = await info('.tidy'), clear = await info('.clear-all');
  assert.equal(tidy.text, '✨'); assert.match(tidy.title, /^Tidy up: .*arrows/); assert.equal(tidy.label, 'Tidy up');
  assert.equal(clear.text, '🧹'); assert.match(clear.title, /^Clear all: /); assert.equal(clear.label, 'Clear all');
  // colours: the tooltip describes the current mode and what a click does, and follows the state
  assert.equal((await info('.colour-btn')).text, '🎨');
  assert.match((await info('.colour-btn')).title, /one colour for each kind of file[\s\S]*Click for a different colour for every file/);
  await b.click('.colour-btn');
  await b.waitFor(`document.querySelector('.colour-btn').title.startsWith('Colours: a different colour for every file')`);
  // no words left in the header buttons that used to have them
  assert.equal(await b.eval(`/by type|per file|Tidy up|Clear all/.test([...document.querySelectorAll('nav button, .canvas-bar .tool')].map(x => x.textContent).join(' '))`), false);
});
