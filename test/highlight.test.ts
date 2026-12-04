import { test } from 'node:test';
import assert from 'node:assert/strict';
import { highlightLines } from '../viewer/src/highlight.js';

const stripTags = (s: string) =>
  s
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'");
const balanced = (s: string) => (s.match(/<span/g) ?? []).length === (s.match(/<\/span>/g) ?? []).length;

test('highlight: one HTML line per input line, and the text is unchanged', () => {
  const code = ['def add(a, b):', '    """add two numbers', '    over two lines"""', '    return a + b  # sum'];
  const out = highlightLines(code, 'python');
  assert.equal(out.length, code.length);
  out.forEach((h, i) => assert.equal(stripTags(h), code[i]));
  assert.ok(out[0].includes('hljs-keyword'), 'def is a keyword');
});

test('highlight: a multi-line comment or string stays coloured on every line, with balanced tags per line', () => {
  const code = ['/* first', '   second', '   third */', 'const x = `a', 'b`;'];
  const out = highlightLines(code, 'javascript');
  assert.equal(out.length, 5);
  assert.ok(out.every(balanced), JSON.stringify(out));
  assert.ok(out[1].includes('hljs-comment'), 'the middle comment line is still a comment');
  assert.ok(out[4].includes('hljs-string'), 'the second line of the template string is still a string');
});

test('highlight: html in code is escaped, unknown languages fall back to plain escaped text', () => {
  assert.equal(highlightLines(['<b>&</b>'], undefined)[0], '&lt;b&gt;&amp;&lt;/b&gt;');
  assert.equal(highlightLines(['x < y'], 'cobol')[0], 'x &lt; y');
  const html = highlightLines(['<div class="a">hi</div>'], 'html');
  assert.equal(stripTags(html[0]), '<div class="a">hi</div>');
});

test('highlight: Go and CSS work, and empty input is fine', () => {
  assert.ok(highlightLines(['func main() {}'], 'go')[0].includes('hljs-keyword'));
  assert.ok(highlightLines(['.a { color: red; }'], 'css')[0].includes('hljs-'));
  assert.deepEqual(highlightLines([], 'go'), []);
});
