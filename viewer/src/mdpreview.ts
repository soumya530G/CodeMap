import MarkdownIt from 'markdown-it';

/**
 * Markdown drawn on the page, for the code panel (a .md file) and for Notes. Safe for text we did not write: raw HTML is shown as text
 * (not run), images are not fetched (they would load addresses from the text), and only http(s) links are real links (opened in a new tab).
 * Notes add two things the code panel does not: `[[path:line]]` links to code, and `- [ ]` / `- [x]` checklists.
 */
function make(notes: boolean) {
  const md = new MarkdownIt({ html: false, linkify: false }).disable('image');

  const openLink =
    md.renderer.rules.link_open ?? ((tokens, i, options, _env, self) => self.renderToken(tokens, i, options));
  md.renderer.rules.link_open = (tokens, i, options, env, self) => {
    const t = tokens[i];
    const href = String(t.attrGet('href') ?? '');
    if (/^https?:\/\//i.test(href)) {
      t.attrSet('target', '_blank');
      t.attrSet('rel', 'noopener noreferrer');
    } else t.attrSet('href', '#'); // a relative link to another file goes nowhere in here
    return openLink(tokens, i, options, env, self);
  };
  if (!notes) return md;

  // [[path/to/file.ts:12]] -> a link the Notes panel turns into "open that file at that line"
  md.inline.ruler.before('link', 'note_ref', (state, silent) => {
    const s = state.src,
      p = state.pos;
    if (s.charCodeAt(p) !== 0x5b || s.charCodeAt(p + 1) !== 0x5b) return false;
    const end = s.indexOf(']]', p + 2);
    if (end < 0) return false;
    const m = /^([^\]\n]+?)(?::(\d+))?$/.exec(s.slice(p + 2, end));
    if (!m) return false;
    if (!silent) state.push('note_ref', '', 0).meta = { path: m[1], line: m[2] };
    state.pos = end + 2;
    return true;
  });
  md.renderer.rules.note_ref = (tokens, i) => {
    const { path, line } = tokens[i].meta as { path: string; line?: string };
    const e = md.utils.escapeHtml;
    return `<a class="note-ref" href="#" data-path="${e(path)}"${line ? ` data-line="${line}"` : ''}>${e(path)}${line ? `:${line}` : ''}</a>`;
  };

  // - [ ] todo / - [x] done
  md.core.ruler.push('tasks', (state) => {
    const t = state.tokens;
    for (let i = 2; i < t.length; i++) {
      if (t[i].type !== 'inline' || t[i - 1].type !== 'paragraph_open' || t[i - 2].type !== 'list_item_open') continue;
      const first = t[i].children?.[0];
      const m = first?.type === 'text' ? /^\[( |x|X)\]\s+/.exec(first.content) : null;
      if (!first || !m) continue;
      first.content = first.content.slice(m[0].length);
      t[i - 2].attrJoin('class', 'task');
      const box = new state.Token('html_inline', '', 0);
      box.content = `<span class="chk${m[1] === ' ' ? '' : ' on'}" aria-hidden="true"></span>`;
      t[i].children!.unshift(box);
    }
  });
  return md;
}

const plain = make(false),
  withNotes = make(true);

/** A Markdown file in the code panel. */
export const renderPreview = (text: string): string => plain.render(text);
/** A page of Notes. */
export const renderNotePreview = (text: string): string => withNotes.render(text);
