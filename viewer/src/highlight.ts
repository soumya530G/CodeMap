import hljs from 'highlight.js/lib/core';
import python from 'highlight.js/lib/languages/python';
import go from 'highlight.js/lib/languages/go';
import javascript from 'highlight.js/lib/languages/javascript';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import css from 'highlight.js/lib/languages/css';

hljs.registerLanguage('python', python);
hljs.registerLanguage('go', go);
hljs.registerLanguage('javascript', javascript);
hljs.registerLanguage('typescript', typescript);
hljs.registerLanguage('xml', xml);
hljs.registerLanguage('css', css);

// codemap's language names -> highlight.js's
const NAME: Record<string, string> = {
  python: 'python',
  go: 'go',
  javascript: 'javascript',
  typescript: 'typescript',
  tsx: 'typescript',
  html: 'xml',
  css: 'css',
};

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Syntax-highlight code and return ONE HTML string per input line.
 * highlight.js colours a whole block; a comment or string that spans lines would leave a <span> open across a line break, so each
 * line closes the spans that are open at its end and reopens them at the start of the next. Lines can then be rendered separately.
 */
export function highlightLines(lines: string[], lang?: string): string[] {
  const name = lang ? NAME[lang] : undefined;
  if (!name) return lines.map(esc);
  let html: string;
  try {
    html = hljs.highlight(lines.join('\n'), { language: name, ignoreIllegals: true }).value;
  } catch {
    return lines.map(esc);
  }

  const out: string[] = [];
  const open: string[] = []; // currently open <span ...> tags, outermost first
  let cur = '';
  for (const part of html.split(/(<span[^>]*>|<\/span>)/)) {
    if (part.startsWith('<span')) {
      open.push(part);
      cur += part;
    } else if (part === '</span>') {
      open.pop();
      cur += part;
    } else {
      const pieces = part.split('\n');
      pieces.forEach((piece, i) => {
        if (i > 0) {
          out.push(cur + '</span>'.repeat(open.length));
          cur = open.join('');
        }
        cur += piece;
      });
    }
  }
  out.push(cur + '</span>'.repeat(open.length));
  return out.length === lines.length ? out : lines.map(esc); // never show wrong lines: if anything went odd, fall back to plain text
}
