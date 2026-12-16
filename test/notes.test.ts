import test from 'node:test';
import assert from 'node:assert/strict';
import { notesToMarkdown } from '../src/shared/markdown.js';
import { renderNotePreview } from '../viewer/src/mdpreview.js';
import { sanitize } from '../src/state.js';

test('notes preview: headings, bold, italic, code, lists, checklists, fences, tables', () => {
  const h = renderNotePreview(
    '# Title\n## Two\n### Three\nplain **bold** and *it* and `x < y`\n- a\n- [x] done\n- [ ] todo\n```\n<b>raw</b>\n```\n\n| a | b |\n| - | - |\n| 1 | 2 |\n',
  );
  assert.match(h, /<h1>Title<\/h1>\s*<h2>Two<\/h2>\s*<h3>Three<\/h3>/);
  assert.match(h, /<strong>bold<\/strong>/);
  assert.match(h, /<em>it<\/em>/);
  assert.match(h, /<code>x &lt; y<\/code>/);
  assert.match(h, /<li>a<\/li>/);
  assert.match(h, /<li class="task"><span class="chk on"[^>]*><\/span>done<\/li>/);
  assert.match(h, /<li class="task"><span class="chk"[^>]*><\/span>todo<\/li>/);
  assert.match(h, /<pre><code>&lt;b&gt;raw&lt;\/b&gt;\s*<\/code><\/pre>/);
  assert.match(h, /<table>[\s\S]*<th>a<\/th>[\s\S]*<td>2<\/td>[\s\S]*<\/table>/, 'a table is drawn');
});

test('notes preview: pasted HTML and scripts never run; only http(s) links; code refs become links', () => {
  const h = renderNotePreview(
    '<img src=x onerror=alert(1)> <script>alert(1)</script> [bad](javascript:alert(1)) [ok](https://a.dev/x) see [[web/src/api.ts:12]] and [[plain/file.py]]',
  );
  assert.doesNotMatch(h, /<img|<script/);
  assert.doesNotMatch(h, /href="javascript/);
  assert.match(h, /<a href="https:\/\/a\.dev\/x" target="_blank" rel="noopener noreferrer">ok<\/a>/);
  assert.match(
    h,
    /<a class="note-ref" href="#" data-path="web\/src\/api\.ts" data-line="12">web\/src\/api\.ts:12<\/a>/,
  );
  assert.match(
    h,
    /<a class="note-ref" href="#" data-path="plain\/file\.py">plain\/file\.py<\/a>/,
    'a reference without a line',
  );
});

test('markdown download: one page is exactly what was typed; several get a heading each', () => {
  assert.equal(notesToMarkdown([{ title: 'A', text: '# Hi\nthere' }]), '# Hi\nthere\n');
  const all = notesToMarkdown([
    { title: 'A', text: 'one' },
    { title: 'B', text: 'two' },
  ]);
  assert.equal(all, '# A\n\none\n\n---\n\n# B\n\ntwo\n');
});

test('markdown download: an empty page is just its heading', () => {
  assert.equal(
    notesToMarkdown([
      { title: 'A', text: 'one' },
      { title: 'B', text: '' },
    ]),
    '# A\n\none\n\n---\n\n# B\n',
  );
});

test('closed pages are kept, and the page showing is always an open one', () => {
  const n = sanitize({
    project: {
      notes: {
        pages: [
          { id: 'a', title: 'A', text: 'x', closed: true },
          { id: 'b', title: 'B', text: 'y' },
        ],
        active: 'a',
        open: true,
      },
    },
  }) as any;
  assert.equal(n.project.notes.pages[0].closed, true);
  assert.equal(n.project.notes.pages[1].closed, undefined);
  assert.equal(n.project.notes.active, 'b', 'a closed page cannot be the shown one');
  const allClosed = sanitize({
    project: { notes: { pages: [{ id: 'a', title: 'A', text: '', closed: true }], active: 'a', open: true } },
  }) as any;
  assert.equal(allClosed.project.notes.active, '');
  assert.equal(
    typeof sanitize({
      project: { notes: { pages: [{ id: 'a', title: 'A', text: '', closed: 'yes' }], active: 'a', open: true } },
    }),
    'string',
  );
});

test('notes are validated: limits, unique ids, active falls back, width is clamped', () => {
  const ok = sanitize({
    project: {
      notes: { pages: [{ id: 'a', title: 'T', text: 'x' }], active: 'zzz', open: true, width: 99999, side: 'left' },
    },
  }) as any;
  assert.equal(ok.project.notes.active, 'a');
  assert.equal(ok.project.notes.width, 4000);
  assert.equal(ok.project.notes.side, 'left');
  const bad = (notes: unknown) => typeof sanitize({ project: { notes } }) === 'string';
  const page = (id: string) => ({ id, title: 't', text: '' });
  assert.ok(
    bad({ pages: Array.from({ length: 21 }, (_, i) => page('p' + i)), active: 'p0', open: true }),
    'too many pages',
  );
  assert.ok(bad({ pages: [page('a'), page('a')], active: 'a', open: true }), 'duplicate id');
  assert.ok(
    bad({ pages: [{ id: 'a', title: 't', text: 'x'.repeat(200_001) }], active: 'a', open: true }),
    'page too long',
  );
  assert.ok(bad({ pages: [{ id: 'a b', title: 't', text: '' }], active: 'a', open: true }), 'bad id');
  assert.ok(bad({ pages: [], active: '', open: 'yes' }), 'open must be a boolean');
});

test('saved code tabs are validated: at most 3 files, only file and symbol ids, active stays in range', () => {
  const ok = sanitize({
    project: {
      codeTabs: {
        tabs: [{ fileId: 'file:a.py' }, { fileId: 'file:b.py', symbolId: 'sym:b.py#f', junk: 1 }],
        active: 9,
      },
    },
  }) as { project: { codeTabs: { tabs: unknown[]; active: number } } };
  assert.deepEqual(ok.project.codeTabs.tabs, [
    { fileId: 'file:a.py' },
    { fileId: 'file:b.py', symbolId: 'sym:b.py#f' },
  ]);
  assert.equal(ok.project.codeTabs.active, 1, 'active is pulled back into range');
  const bad = (codeTabs: unknown) => typeof sanitize({ project: { codeTabs } }) === 'string';
  assert.ok(bad({ tabs: Array.from({ length: 4 }, (_, i) => ({ fileId: `file:${i}` })), active: 0 }), 'too many');
  assert.ok(bad({ tabs: [{ fileId: 5 }], active: 0 }), 'fileId must be a string');
  assert.ok(bad('nope'), 'must be an object');
});

test('saved side-by-side state: the switch and the partner file are kept only when they make sense', () => {
  const get = (codeTabs: unknown) =>
    (sanitize({ project: { codeTabs } }) as { project: { codeTabs: { split?: boolean; partner?: number } } }).project
      .codeTabs;
  const tabs = [{ fileId: 'file:a.py' }, { fileId: 'file:b.py' }, { fileId: 'file:c.py' }];
  assert.deepEqual(
    {
      split: get({ tabs, active: 0, split: true, partner: 2 }).split,
      partner: get({ tabs, active: 0, split: true, partner: 2 }).partner,
    },
    { split: true, partner: 2 },
  );
  assert.equal(get({ tabs, active: 0 }).split, undefined, 'off by default, nothing stored');
  assert.equal(
    get({ tabs, active: 0, split: true, partner: 7 }).partner,
    undefined,
    'a partner out of range is dropped',
  );
  assert.equal(
    get({ tabs, active: 1, split: true, partner: 1 }).partner,
    undefined,
    'the active file is not its own partner',
  );
  assert.ok(
    typeof sanitize({ project: { codeTabs: { tabs, active: 0, split: 'yes' } } }) === 'string',
    'split must be true or false',
  );
});

import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  existsSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exportNotes, fileSlug, ExportError } from '../src/notesexport.js';

const sample = {
  pages: [
    { id: 'a', title: 'Checkout flow', text: '# Plan\nsee **bold**' },
    { id: 'b', title: 'Ideas', text: 'cache it' },
  ],
  active: 'a',
  open: true,
};

test('file names are safe: letters, digits, dashes; never empty; never a name Windows refuses', () => {
  assert.equal(fileSlug('Checkout flow!'), 'checkout-flow');
  assert.equal(fileSlug('../../etc/passwd'), 'etc-passwd');
  assert.equal(fileSlug('   '), 'notes');
  assert.equal(fileSlug('con'), 'con-notes');
  assert.equal(fileSlug('LPT1'), 'lpt1-notes');
  assert.ok(fileSlug('x'.repeat(200)).length <= 60);
});

test('notes are saved into .codemap/notes in the project: the content is exact, and .gitignore keeps it out of git', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cm-notes-'));
  try {
    const one = exportNotes(dir, sample, 'a');
    assert.equal(one.path, '.codemap/notes/checkout-flow.md');
    assert.equal(readFileSync(one.abs, 'utf8'), '# Plan\nsee **bold**\n');
    assert.equal(
      readFileSync(join(dir, '.codemap', '.gitignore'), 'utf8'),
      '*\n',
      'ignored by git unless that file is deleted',
    );
    const all = exportNotes(dir, sample);
    assert.equal(all.path, '.codemap/notes/all-notes.md');
    assert.equal(
      readFileSync(all.abs, 'utf8'),
      '# Checkout flow\n\n# Plan\nsee **bold**\n\n---\n\n# Ideas\n\ncache it\n',
    );
    // saving again replaces the file (no tmp files left behind), and a deleted .gitignore is not put back
    rmSync(join(dir, '.codemap', '.gitignore'));
    exportNotes(dir, { ...sample, pages: [{ id: 'a', title: 'Checkout flow', text: 'new' }] }, 'a');
    assert.equal(readFileSync(one.abs, 'utf8'), 'new\n');
    assert.equal(existsSync(join(dir, '.codemap', '.gitignore')), false);
    assert.deepEqual(readdirSync(join(dir, '.codemap', 'notes')).sort(), ['all-notes.md', 'checkout-flow.md']);
    assert.throws(() => exportNotes(dir, sample, 'zzz'), ExportError);
    assert.throws(() => exportNotes(dir, { ...sample, pages: [] }), ExportError);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test(
  'notes are never written through a link that leads out of the project',
  { skip: process.platform === 'win32' },
  () => {
    const dir = mkdtempSync(join(tmpdir(), 'cm-notes-'));
    const outside = mkdtempSync(join(tmpdir(), 'cm-outside-'));
    try {
      symlinkSync(outside, join(dir, '.codemap'));
      assert.throws(() => exportNotes(dir, sample, 'a'), /not a plain folder/);
      assert.deepEqual(readdirSync(outside), [], 'nothing was written outside');
      rmSync(join(dir, '.codemap'));
      mkdirSync(join(dir, '.codemap'));
      symlinkSync(outside, join(dir, '.codemap', 'notes'));
      assert.throws(() => exportNotes(dir, sample, 'a'), /not a plain folder/);
      assert.deepEqual(readdirSync(outside), []);
      rmSync(join(dir, '.codemap', 'notes'));
      mkdirSync(join(dir, '.codemap', 'notes'));
      writeFileSync(join(outside, 'target.md'), 'precious');
      symlinkSync(join(outside, 'target.md'), join(dir, '.codemap', 'notes', 'checkout-flow.md'));
      assert.throws(() => exportNotes(dir, sample, 'a'), /link/);
      assert.equal(
        readFileSync(join(outside, 'target.md'), 'utf8'),
        'precious',
        'the file behind the link is untouched',
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  },
);

import { dataHome, configHome, readState, mergeState, hashOf } from '../src/state.js';

test('your project data lives in the XDG data folder; older files in the config folder are still read, and a save moves them over', () => {
  const root = mkdtempSync(join(tmpdir(), 'cm-xdg-'));
  const saved = { c: process.env.CODEMAP_HOME, cfg: process.env.XDG_CONFIG_HOME, data: process.env.XDG_DATA_HOME };
  try {
    delete process.env.CODEMAP_HOME;
    process.env.XDG_CONFIG_HOME = join(root, 'cfg');
    process.env.XDG_DATA_HOME = join(root, 'data');
    if (process.platform !== 'win32') {
      assert.equal(configHome(), join(root, 'cfg', 'codemap'));
      assert.equal(dataHome(), join(root, 'data', 'codemap'));
    }
    const project = join(root, 'proj');
    mkdirSync(project);
    const name = `${hashOf(project)}.json`;
    // a file from an older version, in the config folder
    mkdirSync(join(configHome(), 'projects'), { recursive: true });
    writeFileSync(
      join(configHome(), 'projects', name),
      JSON.stringify({ path: project, project: { explored: ['file:a.py'], startDismissed: true } }),
    );
    assert.deepEqual(readState(project).project.explored, ['file:a.py'], 'the older file is still read');
    // the first save carries it over: the new file has the old data plus the change, and the old file is left alone
    mergeState(project, {
      global: {},
      project: { notes: { pages: [{ id: 'p1', title: 'N', text: 'hello' }], active: 'p1', open: true } },
    });
    const fresh = JSON.parse(readFileSync(join(dataHome(), 'projects', name), 'utf8')).project;
    assert.equal(fresh.notes.pages[0].text, 'hello');
    assert.deepEqual(fresh.explored, ['file:a.py'], 'nothing from before was lost');
    assert.equal(
      JSON.parse(readFileSync(join(configHome(), 'projects', name), 'utf8')).project.notes,
      undefined,
      'the old file is not touched',
    );
    assert.equal(readState(project).project.notes?.pages[0].text, 'hello', 'the newer file wins from now on');
    // settings that follow you everywhere stay in the config folder
    mergeState(project, { global: { dockHidden: true }, project: {} });
    assert.equal(JSON.parse(readFileSync(join(configHome(), 'settings.json'), 'utf8')).global.dockHidden, true);
    assert.equal(existsSync(join(dataHome(), 'settings.json')), false);
  } finally {
    for (const [k, v] of [
      ['CODEMAP_HOME', saved.c],
      ['XDG_CONFIG_HOME', saved.cfg],
      ['XDG_DATA_HOME', saved.data],
    ] as const)
      v === undefined ? delete process.env[k] : (process.env[k] = v);
    rmSync(root, { recursive: true, force: true });
  }
});
