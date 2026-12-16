import { useEffect, useMemo, useRef, useState } from 'react';
import type { Index } from './data';
import type { SavedNotes } from '../../src/state.js';
import notesImg from './icons-img/notes.png';
import binImg from './icons-img/bin.png';
import { flush } from './state';
import { notesToMarkdown } from '../../src/shared/markdown.js';
import { renderNotePreview } from './mdpreview';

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
  const [trash, setTrash] = useState<{ page: SavedNotes['pages'][number]; at: number } | undefined>();
  const [renaming, setRenaming] = useState<string>();
  const [menu, setMenu] = useState(false);
  const [drag, setDrag] = useState<{ dx: number; to: 'left' | 'right' } | null>(null); // moving the whole panel by its header
  const [list, setList] = useState(false); // the Pages list (every page, open or closed)
  const [find, setFind] = useState('');
  const [saved, setSaved] = useState<{ text: string; bad?: boolean }>(); // what the last save into the project said
  const area = useRef<HTMLTextAreaElement>(null);
  const aside = useRef<HTMLElement>(null);
  const visible = notes.pages.filter((p) => !p.closed);
  const page = visible.find((p) => p.id === notes.active) ?? visible[0]; // undefined: every page is closed
  const html = useMemo(() => (preview && page ? renderNotePreview(page.text) : ''), [preview, page?.text]);

  // a click anywhere else closes the Pages list and the Export menu (the list's own button and the list itself do not count)
  useEffect(() => {
    if (!list && !menu) return;
    const h = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (list && !t?.closest('.notes-list, button[aria-label="All pages"]')) setList(false);
      if (menu && !t?.closest('.notes-dl')) setMenu(false);
    };
    document.addEventListener('pointerdown', h, true);
    return () => document.removeEventListener('pointerdown', h, true);
  }, [list, menu]);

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
  const setText = (text: string) =>
    page && set({ pages: notes.pages.map((p) => (p.id === page.id ? { ...p, text } : p)) });
  const addPage = () => {
    if (notes.pages.length >= MAX_PAGES) return;
    const id = newId(notes.pages);
    set({ pages: [...notes.pages, { id, title: `Page ${notes.pages.length + 1}`, text: '' }], active: id });
    setPreview(false);
  };
  /** ✕ on a tab: the page leaves the strip but is kept (it stays in the Pages list). */
  const closePage = (id: string) => {
    const at = visible.findIndex((p) => p.id === id);
    const rest = visible.filter((p) => p.id !== id);
    set({
      pages: notes.pages.map((p) => (p.id === id ? { ...p, closed: true } : p)),
      active: notes.active === id ? (rest[Math.min(at, rest.length - 1)]?.id ?? '') : notes.active,
    });
  };
  const openPage = (id: string) => {
    set({ pages: notes.pages.map((p) => (p.id === id ? { ...p, closed: undefined } : p)), active: id });
    setList(false);
    setPreview(false);
  };
  /** 🗑 in the Pages list: the only way to delete a page (with a short Undo). */
  const removePage = (id: string) => {
    const at = notes.pages.findIndex((p) => p.id === id);
    const rest = notes.pages.filter((p) => p.id !== id);
    setTrash({ page: notes.pages[at], at });
    set({ pages: rest, active: notes.active === id ? (rest.find((p) => !p.closed)?.id ?? '') : notes.active });
  };
  const undo = () => {
    if (!trash || notes.pages.length >= MAX_PAGES) return;
    const pages = [...notes.pages];
    pages.splice(Math.min(trash.at, pages.length), 0, trash.page);
    set({ pages, active: trash.page.closed ? notes.active : trash.page.id });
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
  /** Drag the header: the panel follows the mouse, and on release it snaps to the nearer side. A plain click does nothing. */
  const moveStart = (e: React.PointerEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest('button,input') || e.button !== 0) return;
    const x0 = e.clientX,
      el = e.currentTarget,
      host = aside.current?.parentElement;
    if (!host) return;
    el.setPointerCapture(e.pointerId);
    let last: { dx: number; to: 'left' | 'right' } | null = null;
    const move = (m: PointerEvent) => {
      const dx = m.clientX - x0;
      if (!last && Math.abs(dx) < 5) return; // not a drag yet
      const r = host.getBoundingClientRect();
      last = { dx, to: m.clientX < r.left + r.width / 2 ? 'left' : 'right' };
      setDrag(last);
    };
    const end = (m: PointerEvent) => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      setDrag(null);
      if (last && m.type === 'pointerup' && last.to !== side) set({ side: last.to });
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  };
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
    else if (page) download(`codemap-${slug(page.title)}.md`, notesToMarkdown([page]));
  };
  /** Ask the server to write the saved notes into <project>/.codemap/notes/ (it builds the file name itself). */
  const saveInProject = async (all: boolean) => {
    setMenu(false);
    await flush(); // the server writes what it has saved, so make sure it has the latest text
    try {
      const r = await fetch('/notes/export', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(all || !page ? {} : { page: page.id }),
      });
      const j = await r.json().catch(() => ({}));
      setSaved(
        r.ok ? { text: `✓ Saved to ${j.path}` } : { text: j.error ?? `Could not save (HTTP ${r.status}).`, bad: true },
      );
    } catch {
      setSaved({ text: 'Could not reach the CodeMap server.', bad: true });
    }
  };
  useEffect(() => {
    if (!saved) return;
    const t = setTimeout(() => setSaved(undefined), 8000);
    return () => clearTimeout(t);
  }, [saved]);

  return (
    <>
      {drag && (
        <div
          className={`notes-snap ${drag.to}`}
          style={notes.width ? { width: notes.width } : undefined}
          aria-hidden="true"
        />
      )}
      <aside
        className={`notes-panel side-${side} ${drag ? 'moving' : ''}`}
        aria-label="Notes"
        ref={aside}
        style={{
          ...(notes.width ? { width: notes.width } : {}),
          ...(drag ? { transform: `translateX(${drag.dx}px)` } : {}),
        }}
      >
        <div
          className="notes-grip"
          role="separator"
          aria-label="Resize notes"
          onPointerDown={grip}
          onDoubleClick={() => set({ width: undefined })}
        />
        <header onPointerDown={moveStart} title="Drag to move to the other side">
          <img className="notes-ico" src={notesImg} alt="" />
          <h3>Notes</h3>
          <button
            className={`nbtn ${list ? 'on' : ''}`}
            onClick={() => (setList(!list), setFind(''))}
            title="All pages"
            aria-label="All pages"
          >
            📁
          </button>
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
          {visible.map((p) =>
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
                className={`notes-tab ${p.id === page?.id ? 'on' : ''}`}
                role="tab"
                aria-selected={p.id === page?.id}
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
                  onClick={() => closePage(p.id)}
                  aria-label={`Close ${p.title}`}
                  title="Close (it stays in All pages)"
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
        {list && (
          <div className="notes-list" role="dialog" aria-label="All pages">
            <input
              autoFocus
              value={find}
              placeholder={`Find in ${notes.pages.length} page${notes.pages.length === 1 ? '' : 's'}…`}
              aria-label="Find a page"
              onChange={(e) => setFind(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && setList(false)}
            />
            <div className="notes-rows">
              {notes.pages
                .filter(
                  (p) => !find.trim() || `${p.title}\n${p.text}`.toLowerCase().includes(find.trim().toLowerCase()),
                )
                .map((p) => (
                  <div key={p.id} className={`notes-row ${p.closed ? 'closed' : ''}`}>
                    <button className="open" onClick={() => openPage(p.id)} title="Open this page">
                      <b>{p.title}</b>
                      <small>{p.text.trim().split('\n')[0].slice(0, 60) || 'Empty'}</small>
                    </button>
                    {p.closed && <span className="state">closed</span>}
                    <button
                      className="del"
                      onClick={() => removePage(p.id)}
                      aria-label={`Delete ${p.title}`}
                      title="Delete this page"
                    >
                      <span
                        className="bin"
                        style={{ WebkitMaskImage: `url(${binImg})`, maskImage: `url(${binImg})` }}
                        aria-hidden="true"
                      />
                    </button>
                  </div>
                ))}
              {notes.pages.length === 0 && <div className="none">No pages yet. Press ＋ to start one.</div>}
            </div>
          </div>
        )}
        {trash && (
          <div className="notes-undo" role="status">
            Page "{trash.page.title}" deleted
            <button onClick={undo}>Undo</button>
          </div>
        )}
        <div className={`notes-tools ${page ? '' : 'off'}`}>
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
          <button
            onClick={attach}
            aria-label="Link to the file I am looking at"
            title="Link to the file I am looking at"
          >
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
        {!page ? (
          <div className="notes-body notes-empty">
            Every page is closed.
            <br />
            Press ＋ for a new one, or 📁 to open one you saved.
          </div>
        ) : preview ? (
          <div
            className="notes-body notes-rendered md-preview"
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
          <span className={saved?.bad ? 'bad' : ''} role="status" title={saved?.text}>
            {saved?.text ?? '✓ Saved'}
          </span>
          <span className="sp" />
          <span className="notes-dl">
            <button onClick={() => setMenu(!menu)} aria-label="Export notes" aria-expanded={menu}>
              ⬇ Export ▾
            </button>
            {menu && (
              <span className="notes-menu">
                <button onClick={() => dl(false)} disabled={!page}>
                  Download this page
                </button>
                {notes.pages.length > 1 && <button onClick={() => dl(true)}>Download all pages</button>}
                <button
                  onClick={() => saveInProject(false)}
                  disabled={!page}
                  title="Into the project's .codemap/notes folder"
                >
                  Save this page in the project
                </button>
                {notes.pages.length > 1 && (
                  <button onClick={() => saveInProject(true)} title="Into the project's .codemap/notes folder">
                    Save all pages in the project
                  </button>
                )}
              </span>
            )}
          </span>
        </footer>
      </aside>
    </>
  );
}
