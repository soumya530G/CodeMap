import test from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown, notesToMarkdown } from '../src/shared/markdown.js';
import { sanitize } from '../src/state.js';

test('markdown: headings, bold, italic, code, lists, checklists, fences', () => {
  const h = renderMarkdown(
    '# Title\n## Two\n### Three\nplain **bold** and *it* and `x < y`\n- a\n- [x] done\n- [ ] todo\n```\n<b>raw</b>\n```',
  );
  assert.match(h, /<h1>Title<\/h1><h2>Two<\/h2><h3>Three<\/h3>/);
  assert.match(h, /<strong>bold<\/strong>/);
  assert.match(h, /<em>it<\/em>/);
  assert.match(h, /<code>x &lt; y<\/code>/);
  assert.match(h, /<li>a<\/li>/);
  assert.match(h, /<li class="task"><span class="chk on"[^>]*><\/span>done<\/li>/);
  assert.match(h, /<li class="task"><span class="chk"[^>]*><\/span>todo<\/li>/);
  assert.match(h, /<pre><code>&lt;b&gt;raw&lt;\/b&gt;<\/code><\/pre>/);
});

test('markdown: pasted HTML and scripts never run; only http(s) links; code refs become links', () => {
  const h = renderMarkdown(
    '<img src=x onerror=alert(1)> <script>alert(1)</script> [bad](javascript:alert(1)) [ok](https://a.dev/x) see [[web/src/api.ts:12]]',
  );
  assert.doesNotMatch(h, /<img|<script/);
  assert.doesNotMatch(h, /href="javascript/);
  assert.match(h, /<a href="https:\/\/a\.dev\/x" target="_blank" rel="noopener noreferrer">ok<\/a>/);
  assert.match(
    h,
    /<a class="note-ref" href="#" data-path="web\/src\/api\.ts" data-line="12">web\/src\/api\.ts:12<\/a>/,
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
