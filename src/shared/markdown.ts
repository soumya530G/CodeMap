/**
 * A tiny Markdown renderer for the Notes panel: headings (#, ##, ###), bold, italic, `code`, fenced code, bullet lists, checklists,
 * http(s) links, and [[path:line]] references to code. Everything is HTML-escaped first, so pasted text can never run.
 */
export const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function inline(raw: string): string {
  // `code` spans are cut out first so nothing inside them is formatted
  return raw
    .split(/(`[^`\n]+`)/g)
    .map((part, i) => {
      if (i % 2) return `<code>${esc(part.slice(1, -1))}</code>`;
      return esc(part)
        .replace(
          /\[\[([^\]\n]+?)(?::(\d+))?\]\]/g,
          (_m, path: string, line?: string) =>
            `<a class="note-ref" href="#" data-path="${path}"${line ? ` data-line="${line}"` : ''}>${path}${line ? `:${line}` : ''}</a>`,
        )
        .replace(
          /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g,
          '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>',
        )
        .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
        .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
    })
    .join('');
}

export function renderMarkdown(text: string): string {
  const out: string[] = [];
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let list: string[] | null = null;
  let para: string[] = [];
  const flushPara = () => {
    if (para.length) out.push(`<p>${para.map(inline).join('<br>')}</p>`);
    para = [];
  };
  const flushList = () => {
    if (list) out.push(`<ul>${list.join('')}</ul>`);
    list = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^```/.test(l)) {
      flushPara();
      flushList();
      const code: string[] = [];
      for (i++; i < lines.length && !/^```/.test(lines[i]); i++) code.push(lines[i]);
      out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
      continue;
    }
    const h = /^(#{1,3})\s+(.*)$/.exec(l);
    if (h) {
      flushPara();
      flushList();
      out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`);
      continue;
    }
    const li = /^\s*[-*]\s+(?:\[( |x|X)\]\s+)?(.*)$/.exec(l);
    if (li) {
      flushPara();
      (list ??= []).push(
        li[1] === undefined
          ? `<li>${inline(li[2])}</li>`
          : `<li class="task"><span class="chk${li[1] === ' ' ? '' : ' on'}" aria-hidden="true"></span>${inline(li[2])}</li>`,
      );
      continue;
    }
    flushList();
    if (l.trim() === '') flushPara();
    else para.push(l);
  }
  flushPara();
  flushList();
  return out.join('');
}

/** Markdown download of one or more pages: a heading per page, then exactly what was typed. */
export function notesToMarkdown(pages: { title: string; text: string }[]): string {
  return pages.length === 1
    ? pages[0].text.replace(/\s*$/, '\n')
    : pages.map((p) => `# ${p.title}\n${p.text.trim() ? `\n${p.text.replace(/\s*$/, '')}\n` : ''}`).join('\n---\n\n');
}
