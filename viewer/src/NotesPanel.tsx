import { useEffect, useMemo, useRef, useState } from 'react';
import type { Index } from './data';
import type { SavedNotes } from '../../src/state.js';
import { renderMarkdown, notesToMarkdown } from '../../src/shared/markdown.js';

export const MAX_PAGES = 20;
const MIN_W = 280;
export const newNotes = (): SavedNotes => ({
  pages: [{ id: 'p1', title: 'Notes', text: '' }],
  active: 'p1',
  open: true,
});
const newId = (pages: { id: string }[]) => {
  let n = pages.length + 1;
  while (pages.some((p) => p.id === `p${n}`)) n++;
  return `p${n}`;
};

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'notes';

/**
 * Notes: pages of Markdown that stay open beside whatever tab you are on. Saved as you type (the parent keeps the state and sends it
 * to the server). `current` is the file you are looking at, for the 📎 button; `onOpenPath` jumps to a file named in a [[path:line]] link.
 */
export function NotesPanel({
  idx,
  notes,
  onChange,
  current,
  onOpenPath,
}: {
  idx: Index;
  notes: SavedNotes;
  onChange: (n: SavedNotes) => void;
  current?: string;
  onOpenPath: (path: string) => void;
}) {
  const [preview, setPreview] = useState(false);
  const [trash, setTrash] = useState<{ page: SavedNotes['pages'][number]; at: number; filler?: string } | undefined>();
  const [renaming, setRenaming] = useState<string>();
  const [menu, setMenu] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const aside = useRef<HTMLElement>(null);
  const page = notes.pages.find((p) => p.id === notes.active) ?? notes.pages[0];
  const html = useMemo(() => (preview && page ? renderMarkdown(page.text) : ''), [preview, page?.text]);

  // ready to type as soon as the panel opens (and when you switch page or go back to Edit)
  useEffect(() => {
    if (!preview) area.current?.focus();
  }, [preview, page?.id]);
  useEffect(() => {
    if (!trash) return;
    const t = setTimeout(() => setTrash(undefined), 10_000);
    return () => clearTimeout(t);
  }, [trash]);

  const set = (patch: Partial<SavedNotes>) => onChange({ ...notes, ...patch });
  const setText = (text: string) => set({ pages: notes.pages.map((p) => (p.id === page.id ? { ...p, text } : p)) });
  const addPage = () => {
    if (notes.pages.length >= MAX_PAGES) return;
    const id = newId(notes.pages);
    set({ pages: [...notes.pages, { id, title: `Page ${notes.pages.length + 1}`, text: '' }], active: id });
    setPreview(false);
  };
  const removePage = (id: string) => {
    const at = notes.pages.findIndex((p) => p.id === id);
    const rest = notes.pages.filter((p) => p.id !== id);
    let filler: string | undefined; // the blank page made because the last one was deleted
    if (!rest.length) {
      filler = newId(notes.pages);
      rest.push({ id: filler, title: 'Notes', text: '' });
    }
    setTrash({ page: notes.pages[at], at, filler });
    set({ pages: rest, active: notes.active === id ? rest[Math.max(0, at - 1)].id : notes.active });
  };
  const undo = () => {
    if (!trash) return;
    const pages = notes.pages.filter((p) => p.id !== trash.filler);
    if (pages.length >= MAX_PAGES) return;
    pages.splice(Math.min(trash.at, pages.length), 0, trash.page);
    set({ pages, active: trash.page.id });
    setTrash(undefined);
  };
  const rename = (id: string, title: string) =>
    set({ pages: notes.pages.map((p) => (p.id === id ? { ...p, title: title.trim().slice(0, 80) || p.title } : p)) });

  /** Edit the selection: wrap it (bold, italic, code) or prefix its lines (headings, lists). */
  const wrap = (before: string, after = before, hint = 'text') => {
    const el = area.current;
    if (!el) return;
    const { selectionStart: a, selectionEnd: b, value } = el;
    const mid = value.slice(a, b) || hint;
    setText(value.slice(0, a) + before + mid + after + value.slice(b));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(a + before.length, a + before.length + mid.length);
    });
  };
  const prefix = (p: string) => {
    const el = area.current;
    if (!el) return;
    const { selectionStart: a, selectionEnd: b, value } = el;
    const from = value.lastIndexOf('\n', a - 1) + 1;
    const to = value.indexOf('\n', b) < 0 ? value.length : value.indexOf('\n', b);
    const block = value
      .slice(from, to)
      .split('\n')
      .map((l) => p + l.replace(/^(#{1,3} |- \[[ x]\] |- )/, ''))
      .join('\n');
    setText(value.slice(0, from) + block + value.slice(to));
    requestAnimationFrame(() => el.focus());
  };
  const attach = () => {
    const ref = current ? `[[${current}]]` : '[[path/to/file]]';
    wrap(ref, '', '');
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    if (e.key === 'b') (e.preventDefault(), wrap('**'));
    else if (e.key === 'i') (e.preventDefault(), wrap('*'));
  };
  const clickRef = (e: React.MouseEvent) => {
    const a = (e.target as HTMLElement).closest('a.note-ref') as HTMLElement | null;
    if (!a) return;
    e.preventDefault();
    onOpenPath(a.dataset.path ?? '');
  };

  // drag the left (or right, when swapped) edge to resize; double-click resets
  const side = notes.side ?? 'right';
  const grip = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const x0 = e.clientX,
      w0 = aside.current?.offsetWidth ?? 420,
      el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) =>
      set({
        width: Math.round(
          Math.min(Math.max(w0 + (side === 'right' ? x0 - m.clientX : m.clientX - x0), MIN_W), window.innerWidth * 0.7),
        ),
      });
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  const dl = (all: boolean) => {
    setMenu(false);
    if (all) download('codemap-notes.md', notesToMarkdown(notes.pages));
    else download(`codemap-${slug(page.title)}.md`, notesToMarkdown([page]));
  };

  return (
    <aside
      className={`notes-panel side-${side}`}
      aria-label="Notes"
      ref={aside}
      style={notes.width ? { width: notes.width } : undefined}
    >
      <div
        className="notes-grip"
        role="separator"
        aria-label="Resize notes"
        onPointerDown={grip}
        onDoubleClick={() => set({ width: undefined })}
      />
      <header>
        <span aria-hidden="true">📝</span>
        <h3>Notes</h3>
        <button
          className="nbtn"
          onClick={() => set({ side: side === 'right' ? 'left' : 'right' })}
          title="Move to the other side"
          aria-label="Swap sides"
        >
          ⇄
        </button>
        <button className="nbtn" onClick={() => set({ open: false })} title="Close notes" aria-label="Close notes">
          ✕
        </button>
      </header>
      <div className="notes-tabs" role="tablist">
        {notes.pages.map((p) =>
          renaming === p.id ? (
            <input
              key={p.id}
              className="notes-rename"
              autoFocus
              defaultValue={p.title}
              maxLength={80}
              aria-label="Page name"
              onBlur={(e) => (rename(p.id, e.target.value), setRenaming(undefined))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                if (e.key === 'Escape') setRenaming(undefined);
              }}
            />
          ) : (
            <span
              key={p.id}
              className={`notes-tab ${p.id === page.id ? 'on' : ''}`}
              role="tab"
              aria-selected={p.id === page.id}
            >
              <button
                onClick={() => set({ active: p.id })}
                onDoubleClick={() => setRenaming(p.id)}
                title="Double-click to rename"
              >
                {p.title}
              </button>
              <button
                className="x"
                onClick={() => removePage(p.id)}
                aria-label={`Delete ${p.title}`}
                title="Delete page"
              >
                ✕
              </button>
            </span>
          ),
        )}
        <button
          className="notes-plus"
          onClick={addPage}
          disabled={notes.pages.length >= MAX_PAGES}
          aria-label="New page"
          title={notes.pages.length >= MAX_PAGES ? 'That is the most pages' : 'New page'}
        >
          ＋
        </button>
      </div>
      {trash && (
        <div className="notes-undo" role="status">
          Page "{trash.page.title}" deleted
          <button onClick={undo}>Undo</button>
        </div>
      )}
      <div className="notes-tools">
        <button onClick={() => wrap('**')} title="Bold (Ctrl+B)" aria-label="Bold">
          <b>B</b>
        </button>
        <button onClick={() => wrap('*')} title="Italic (Ctrl+I)" aria-label="Italic">
          <i>I</i>
        </button>
        <button onClick={() => prefix('# ')} aria-label="Heading 1" title="Heading 1">
          H1
        </button>
        <button onClick={() => prefix('## ')} aria-label="Heading 2" title="Heading 2">
          H2
        </button>
        <button onClick={() => prefix('### ')} aria-label="Heading 3" title="Heading 3">
          H3
        </button>
        <button onClick={() => prefix('- ')} aria-label="Bullet list" title="Bullet list">
          •
        </button>
        <button onClick={() => prefix('- [ ] ')} aria-label="Checklist" title="Checklist">
          ☑
        </button>
        <button onClick={() => wrap('`')} aria-label="Code" title="Code">
          {'</>'}
        </button>
        <button onClick={() => wrap('[', '](https://)', 'text')} aria-label="Link" title="Link">
          🔗
        </button>
        <button onClick={attach} aria-label="Link to the file I am looking at" title="Link to the file I am looking at">
          📎
        </button>
        <span className="sp" />
        <span className="notes-seg">
          <button className={preview ? '' : 'on'} onClick={() => setPreview(false)}>
            Edit
          </button>
          <button className={preview ? 'on' : ''} onClick={() => setPreview(true)}>
            Preview
          </button>
        </span>
      </div>
      {preview ? (
        <div
          className="notes-body notes-rendered"
          onClick={clickRef}
          dangerouslySetInnerHTML={{ __html: html || '<p class="muted">Nothing here yet.</p>' }}
        />
      ) : (
        <textarea
          ref={area}
          className="notes-body notes-edit"
          value={page.text}
          maxLength={200_000}
          placeholder={
            'Write anything. Markdown works: # heading, **bold**, - list, - [ ] task.\nUse 📎 to link the file you are looking at.'
          }
          aria-label="Note text"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
          spellCheck={false}
        />
      )}
      <footer>
        <span>✓ Saved</span>
        <span className="sp" />
        <span className="notes-dl">
          <button
            onClick={() => (notes.pages.length > 1 ? setMenu(!menu) : dl(false))}
            aria-label="Download as Markdown"
          >
            ⬇ Download .md{notes.pages.length > 1 ? ' ▾' : ''}
          </button>
          {menu && (
            <span className="notes-menu">
              <button onClick={() => dl(false)}>This page</button>
              <button onClick={() => dl(true)}>All pages</button>
            </span>
          )}
        </span>
      </footer>
    </aside>
  );
}
