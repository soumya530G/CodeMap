import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { colorOf, type Index } from './data';
import { highlightLines } from './highlight';
import { buildItems, search } from './search';
import { useCodeTabs, keyOf } from './codetabs';
import { MapIcon } from './icons';
import { isMarkdown, isTextDoc } from '../../src/shared/textdoc.js';
import { renderPreview } from './mdpreview';

/** What to show: a symbol (or a whole file), and optionally the place that uses it. */
export interface CodeInfo {
  fileId: string;
  symbolId?: string; // sym:path#Name  (omit for a whole file)
  callerId?: string; // the file that uses it ...
  callLines?: number[]; // ... and the lines where it does
  failLine?: number; // an error trace failed on this line: show it marked (and, for module-level code, start around it)
  package?: string; // a package/library: nothing of it lives in the project, so only where `fileId` (the user) uses it is shown
}

interface Source {
  path: string;
  abs: string;
  total: number;
  from: number;
  to: number;
  truncated: boolean;
  lines: string[];
}

/** Fetch a slice of a file from the server. Re-runs when the arguments change; errors become a friendly message. */
function useSource(path: string | undefined, from: number, to: number, all = false) {
  const [state, setState] = useState<{
    data?: Source;
    error?: string;
    tooBig?: { sizeKB: number; limitKB: number; abs: string };
  }>({});
  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    setState({});
    fetch(`/source?path=${encodeURIComponent(path)}${all ? '&all=1' : `&from=${from}&to=${to}`}`)
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (r.status === 413 && j.tooBig) return { tooBig: { sizeKB: j.sizeKB, limitKB: j.limitKB, abs: j.abs } };
        if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
        return { data: j as Source };
      })
      .then((s) => {
        if (!cancelled) setState(s);
      })
      .catch((e) => {
        if (!cancelled) setState({ error: String(e.message ?? e) });
      });
    return () => {
      cancelled = true;
    };
  }, [path, from, to, all]);
  return state;
}

const MAX_SHOWN = 400; // the server's window limit

const ROW = 20; // px per line in the long-file view (fixed, so we know which lines are on screen)
const VIRTUAL_FROM = 500; // files longer than this draw only the lines you can see

/** Highlighted lines with a line-number gutter. `mark` lines get a tint; `focus` lines (the call) a stronger one. A long file draws only what is on screen. */
function Code({
  src,
  lang,
  mark,
  focus,
  scrollTo,
}: {
  src: Source;
  lang?: string;
  mark?: [number, number];
  focus?: number[];
  scrollTo?: number;
}) {
  const html = useMemo(() => highlightLines(src.lines, lang), [src, lang]);
  const cls = (n: number) =>
    focus?.includes(n) ? 'ln focus' : mark && n >= mark[0] && n <= mark[1] ? 'ln mark' : 'ln';
  const box = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0),
    [height, setHeight] = useState(600);
  const virtual = html.length > VIRTUAL_FROM;
  useLayoutEffect(() => {
    // a long file opens at the line you asked about
    const el = box.current;
    if (!el) return;
    setHeight(el.clientHeight);
    if (scrollTo) el.scrollTop = Math.max(0, (scrollTo - src.from - 3) * ROW);
    setTop(el.scrollTop);
  }, [virtual, src, scrollTo]);
  if (!virtual)
    return (
      <div className="code" role="region" aria-label="source code">
        {html.map((h, i) => {
          const n = src.from + i;
          return (
            <div key={n} className={cls(n)}>
              <span className="no">{n}</span>
              <span className="src" dangerouslySetInnerHTML={{ __html: h || ' ' }} />
            </div>
          );
        })}
      </div>
    );
  const first = Math.max(0, Math.floor(top / ROW) - 30),
    last = Math.min(html.length, Math.ceil((top + height) / ROW) + 30);
  return (
    <div
      className="code virtual"
      role="region"
      aria-label="source code"
      ref={box}
      onScroll={(e) => setTop(e.currentTarget.scrollTop)}
    >
      <div style={{ height: html.length * ROW, position: 'relative', minWidth: 'max-content' }}>
        {html.slice(first, last).map((h, i) => {
          const n = src.from + first + i;
          return (
            <div
              key={n}
              className={cls(n)}
              style={{ position: 'absolute', top: (first + i) * ROW, left: 0, right: 0, height: ROW }}
            >
              <span className="no">{n}</span>
              <span className="src" dangerouslySetInnerHTML={{ __html: h || ' ' }} />
            </div>
          );
        })}
      </div>
    </div>
  );
}

const mb = (kb: number) => (kb < 1024 ? `${kb} KB` : `${(kb / 1024).toFixed(kb >= 10240 ? 0 : 1)} MB`);
/** A file over the limit is not shown on the web page: say so plainly, with the way out. */
const TooBig = ({ size }: { size: { sizeKB: number; limitKB: number; abs: string } }) => (
  <div className="code-problem">
    📏 This file is {mb(size.sizeKB)}, too big to show here (files up to {mb(size.limitKB)} are shown in full).
    <br />
    <a className="chip-link" href={`vscode://file/${size.abs.replace(/\\/g, '/')}`}>
      Open it in your editor
    </a>
    <small>
      {' '}
      To show bigger files, start CodeMap with <code>--max-file-kb {Math.ceil(size.sizeKB / 100) * 100}</code> (it also
      decides which files CodeMap reads).
    </small>
  </div>
);

const Problem = ({ msg }: { msg: string }) => (
  <div className="code-problem">
    😕 Couldn't read this file
    <br />
    <small>{msg}. If you've moved or renamed it, press the Sync latest code button.</small>
  </div>
);

/** "Path to…": pick the other end of the path (a function or a file) from a short search. */
function PathPicker({ idx, onPick, onCancel }: { idx: Index; onPick: (id: string) => void; onCancel: () => void }) {
  const items = useMemo(() => buildItems(idx.g).filter((i) => i.kind === 'symbol' || i.kind === 'file'), [idx]);
  const [q, setQ] = useState('');
  const hits = useMemo(() => search(items, q, 8), [items, q]);
  return (
    <div className="picker">
      <input
        autoFocus
        value={q}
        placeholder="Path to which function or file?"
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && hits[0]) onPick(hits[0].id);
          else if (e.key === 'Escape') {
            e.stopPropagation();
            onCancel();
          }
        }}
      />
      {q.trim() && (
        <div className="picker-hits">
          {hits.length === 0 && <div className="none">Nothing matches “{q}”.</div>}
          {hits.map((h) => (
            <div key={h.id} className="phit" onMouseDown={() => onPick(h.id)}>
              <b>{h.label}</b>
              <small>{h.sub}</small>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** The open files as tabs, with a ＋ to open another one (search by name) and 🗺 to show the active one on the map. */
function TabStrip({ idx }: { idx: Index }) {
  const ct = useCodeTabs();
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState('');
  const items = useMemo(() => buildItems(idx.g).filter((i) => i.kind === 'symbol' || i.kind === 'file'), [idx]);
  const [q, setQ] = useState('');
  const hits = useMemo(() => search(items, q, 8), [items, q]);
  const label = (t: { fileId: string; symbolId?: string }) => {
    const n = idx.byId.get(t.symbolId ?? t.fileId);
    return n?.name ?? t.fileId;
  };
  // a click anywhere else closes the picker (its own box and the ＋ button do not count)
  useEffect(() => {
    if (!adding) return;
    const h = (e: PointerEvent) => {
      if (!(e.target as Element | null)?.closest('.cpick, .cplus')) {
        setAdding(false);
        setQ('');
        setNote('');
      }
    };
    document.addEventListener('pointerdown', h, true);
    return () => document.removeEventListener('pointerdown', h, true);
  }, [adding]);
  const pick = (id: string) => {
    const n = idx.byId.get(id);
    if (!n?.path) return;
    const info = n.kind === 'symbol' ? { fileId: `file:${n.path}`, symbolId: n.id } : { fileId: n.id };
    if (ct.addTab(info)) {
      setAdding(false);
      setQ('');
      setNote('');
    } else
      setNote(
        `${ct.max} files is the most${ct.max === 2 ? ' while Notes is open' : ''}. Close a tab${ct.max === 2 ? ' or Notes' : ''} to open more.`,
      );
  };
  return (
    <div className="ctabs" role="tablist">
      {ct.tabs.map((t, i) => (
        <span
          key={keyOf(t)}
          className={`ctab ${ct.shown.includes(i) ? 'on' : ''} ${i === ct.active ? 'cur' : ''}`}
          role="tab"
          aria-selected={i === ct.active}
        >
          <button onClick={() => ct.activate(i)} title={idx.byId.get(t.fileId)?.path}>
            {label(t)}
          </button>
          <button className="x" onClick={() => ct.closeTab(i)} aria-label={`Close ${label(t)}`} title="Close">
            ✕
          </button>
        </span>
      ))}
      <button
        className="cplus"
        onClick={() => {
          setAdding(!adding);
          setNote('');
        }}
        aria-label="Open another file"
        title="Open another file here"
      >
        ＋
      </button>
      <span className="csp" />
      {!(ct.split && ct.canSplit && ct.shown.length > 1) && (
        <button
          className="cmap"
          onClick={() => ct.code && ct.showOnMap(ct.code.fileId)}
          aria-label="Show this file on the map"
          title="Show this file on the map"
        >
          <MapIcon />
        </button>
      )}
      <label
        className={`csplit ${ct.canSplit ? '' : 'off'}`}
        title={ct.canSplit ? 'Two files next to each other' : 'The window is too narrow for two columns'}
      >
        <input
          type="checkbox"
          role="switch"
          checked={ct.split && ct.canSplit}
          disabled={!ct.canSplit}
          onChange={(e) => ct.setSplit(e.target.checked)}
        />
        <span className="sw" aria-hidden="true" />
        Side by side
      </label>
      {adding && (
        <div className="cpick">
          <input
            autoFocus
            value={q}
            placeholder="Find a file or function…"
            onChange={(e) => (setQ(e.target.value), setNote(''))}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && hits[0]) pick(hits[0].id);
              else if (e.key === 'Escape') {
                e.stopPropagation();
                setAdding(false);
              }
            }}
          />
          {q.trim() && (
            <div className="picker-hits">
              {hits.length === 0 && <div className="none">Nothing matches “{q}”.</div>}
              {hits.map((h) => (
                <div key={h.id} className="phit" onMouseDown={() => pick(h.id)}>
                  <b>{h.label}</b>
                  <small>{h.sub}</small>
                </div>
              ))}
            </div>
          )}
          {note && <div className="clim">{note}</div>}
        </div>
      )}
    </div>
  );
}

/** One file in the code panel: what it is, what it does, where it is used. Shown once, or twice when the panel is side by side. */
function CodePane({
  idx,
  info,
  onClose,
  onBlast,
  onPath,
  twoColumns,
  focused,
  onFocus,
  showWide,
  isWide,
  onWide,
  style,
}: {
  style?: React.CSSProperties;
  idx: Index;
  info: CodeInfo;
  onClose: () => void;
  onBlast?: (id: string) => void;
  onPath?: (from: string, to: string) => void;
  twoColumns: boolean;
  focused: boolean;
  onFocus: () => void;
  showWide: boolean;
  isWide: boolean;
  onWide: () => void;
}) {
  const ct = useCodeTabs();
  const [picking, setPicking] = useState(false);
  const subject = info.symbolId ?? info.fileId; // what the two questions are about
  const file = idx.byId.get(info.fileId)!;
  const sym = info.symbolId ? idx.byId.get(info.symbolId) : undefined;
  const caller = info.callerId ? idx.byId.get(info.callerId) : undefined;
  const [whole, setWhole] = useState(false);
  const [raw, setRaw] = useState(false); // a Markdown file opens drawn (preview); "Raw" shows the text as written

  useEffect(() => {
    setWhole(false);
    setRaw(false);
    setPicking(false);
  }, [info.fileId, info.symbolId, info.failLine]);

  // what it does: the definition's own lines; "the whole file" (and a file opened with </>) is read in full and drawn lazily
  const start = sym?.line ?? (info.failLine ? Math.max(1, info.failLine - 12) : 1);
  const end = sym?.endLine ?? (sym ? start + 40 : info.failLine ? start + 50 : MAX_SHOWN);
  const entire = whole || !sym;
  const defFrom = start;
  const defTo = Math.min(end, start + MAX_SHOWN - 1);
  const pkg = info.package;
  const def = useSource(pkg ? undefined : file.path, defFrom, defTo, entire && !pkg);
  const cutOff = !entire && sym?.endLine !== undefined && sym.endLine - start + 1 > MAX_SHOWN;

  // where it's called: a few lines around up to three of the places that use it
  const sites = (info.callLines ?? []).filter((l) => l > 0).slice(0, pkg ? 4 : 3);
  const callLinesKey = sites.join(',');

  const title = pkg ? `📦 ${pkg}` : (sym?.name ?? file.name);
  const where = pkg ? `used in ${file.name}` : sym ? `${file.name} · lines ${start}–${end}` : `${file.name}`;
  const openInEditor = def.data ? `vscode://file/${def.data.abs.replace(/\\/g, '/')}:${start}` : undefined;

  return (
    <section
      className={`pane ${twoColumns ? 'two' : ''} ${focused ? 'focus' : ''}`}
      style={style}
      onMouseDown={onFocus}
    >
      <header>
        <div className="dt">
          <span className="dot" style={{ background: colorOf(file) }} />
          <b>{title}</b>
          {pkg ? <span className="kind">package</span> : sym?.symKind && <span className="kind">{sym.symKind}</span>}
        </div>
        {twoColumns && (
          <button
            className="cmap pmap"
            onClick={() => ct.showOnMap(info.fileId)}
            aria-label="Show this file on the map"
            title="Show this file on the map"
          >
            <MapIcon />
          </button>
        )}
        {showWide && (
          <button
            className="drawer-wide"
            onClick={onWide}
            title={isWide ? 'Back to the usual width' : 'Fit the width to the code'}
            aria-label={isWide ? 'Narrow the code panel' : 'Fit the code panel to the code'}
          >
            {isWide ? '⤡' : '⤢'}
          </button>
        )}
        <button className="start-x" onClick={onClose} title="Close this file (Esc)">
          ✕
        </button>
        <div className="dw" title={file.path}>
          {where}
        </div>
      </header>

      {!pkg &&
        !isTextDoc(file.path ?? '') &&
        (onBlast || onPath) && ( // (a document has no callers or callees to ask about)
          <div className="dactions">
            {onBlast && (
              <button
                className="chip-link"
                onClick={() => onBlast(subject)}
                title="Everything that depends on this, step by step"
              >
                💥 What breaks if I change this?
              </button>
            )}
            {onPath && (
              <button
                className="chip-link"
                onClick={() => setPicking((p) => !p)}
                title="The shortest chain of uses from this to another function or file"
              >
                🧭 Path to…
              </button>
            )}
            {picking && onPath && (
              <PathPicker
                idx={idx}
                onCancel={() => setPicking(false)}
                onPick={(to) => {
                  setPicking(false);
                  onPath(subject, to);
                }}
              />
            )}
          </div>
        )}
      <div className="dbody">
        {caller && sites.length > 0 && (
          <>
            <h4>
              {pkg ? "Where it's used" : "Where it's called"} <small>{caller.name}</small>
            </h4>
            {sites.map((l) => (
              <CallSite key={`${callLinesKey}:${l}`} path={caller.path} line={l} lang={caller.lang} />
            ))}
          </>
        )}
        {pkg && sites.length === 0 && (
          <div className="code-note">
            I couldn't pin this to exact lines. Open {file.name} and look for “{pkg}”.
          </div>
        )}

        {!pkg && (
          <>
            <h4>
              {info.failLine ? '🧯 It failed here' : sym ? 'What it does' : 'The file'}
              {isMarkdown(file.path ?? '') && (
                <span className="md-seg" role="group" aria-label="How to show this file">
                  <button
                    className={raw ? '' : 'on'}
                    onClick={() => setRaw(false)}
                    title="Drawn, with headings and lists"
                  >
                    Preview
                  </button>
                  <button
                    className={raw ? 'on' : ''}
                    onClick={() => setRaw(true)}
                    title="The text as written, with line numbers"
                  >
                    Raw
                  </button>
                </span>
              )}
              <small>
                {file.name}
                {info.failLine
                  ? ` · line ${info.failLine}`
                  : entire && def.data
                    ? ` · the whole file, ${def.data.total.toLocaleString('en-US')} lines`
                    : ''}
              </small>
            </h4>
            {def.tooBig ? (
              <TooBig size={def.tooBig} />
            ) : def.error ? (
              <Problem msg={def.error} />
            ) : !def.data ? (
              <div className="code-loading">Loading…</div>
            ) : isMarkdown(file.path ?? '') && !raw ? (
              <div
                className="notes-rendered md-preview"
                onClick={(e) => {
                  if ((e.target as HTMLElement).closest('a[href="#"]')) e.preventDefault(); // [[file:line]] references go nowhere here
                }}
                dangerouslySetInnerHTML={{ __html: renderPreview(def.data.lines.join('\n')) }}
              />
            ) : (
              <Code
                src={def.data}
                lang={file.lang}
                mark={whole && sym ? [start, end] : undefined}
                focus={info.failLine ? [info.failLine] : undefined}
                scrollTo={entire ? (sym?.line ?? info.failLine) : undefined}
              />
            )}
            {cutOff && (
              <div className="code-note">
                This one is {end - start + 1} lines long, so I'm showing the first {MAX_SHOWN}. Open it in your editor
                to read the rest.
              </div>
            )}
          </>
        )}
      </div>

      <footer>
        {openInEditor && (
          <a className="chip-link" href={openInEditor} title="Open this spot in VS Code">
            Open in editor
          </a>
        )}
        {sym && (
          <button className="chip-link" onClick={() => setWhole((w) => !w)}>
            {whole ? 'Just this one' : 'Show the whole file'}
          </button>
        )}
      </footer>
    </section>
  );
}

export function CodeDrawer({
  idx,
  info,
  onClose,
  onBlast,
  onPath,
}: {
  idx: Index;
  info: CodeInfo;
  onClose: () => void;
  onBlast?: (id: string) => void;
  onPath?: (from: string, to: string) => void;
}) {
  const ct = useCodeTabs();
  // the files on screen: the open tabs (one, or two side by side); with no tabs kept by the app, just the one we were given
  const shown = ct.tabs.length ? ct.shown : [];
  const twoColumns = shown.length > 1;
  const closeOne = ct.tabs.length ? () => ct.closeTab(ct.active) : onClose;
  // the panel's width: drag its left edge, or ⤢ for a wide one (remembered in this browser; double-click the edge to put it back)
  const MIN_W = 360,
    MAX_FRAC = 0.8;
  /** The width that shows the longest line without scrolling sideways (never more than 80% of the window). */
  const fit = () => {
    const a = aside.current,
      cap = Math.round(window.innerWidth * MAX_FRAC);
    if (!a) return cap;
    const chrome =
      a.offsetWidth -
      Math.min(...[...a.querySelectorAll<HTMLElement>('.code')].map((c) => c.clientWidth), a.offsetWidth); // what is not code: padding, the scrollbar
    const need = Math.max(0, ...[...a.querySelectorAll<HTMLElement>('.code')].map((c) => c.scrollWidth)) + chrome + 12;
    return need > a.offsetWidth + 4 ? Math.min(need, cap) : cap; // everything already fits: just give it more room
  };
  const [w, setW] = useState<number | undefined>(() => {
    try {
      const v = Number(localStorage.getItem('codemap.drawerW'));
      return v >= MIN_W ? v : undefined;
    } catch {
      return undefined;
    }
  });
  const aside = useRef<HTMLElement>(null);
  const setWidth = (v: number | undefined) => {
    const next = v === undefined ? undefined : Math.round(Math.min(Math.max(v, MIN_W), window.innerWidth * 0.85));
    setW(next);
    try {
      next === undefined
        ? localStorage.removeItem('codemap.drawerW')
        : localStorage.setItem('codemap.drawerW', String(next));
    } catch {
      /* not remembered */
    }
  };
  useEffect(() => {
    // (side by side wants more room by default; the CSS that keeps other things clear of the panel reads this variable)
    const root = document.documentElement.style;
    const eff = w ?? (twoColumns ? Math.round(Math.min(900, window.innerWidth * 0.7)) : undefined);
    if (eff) root.setProperty('--drawer-w', `${Math.min(eff, window.innerWidth * 0.85)}px`);
    else root.removeProperty('--drawer-w');
    return () => {
      root.removeProperty('--drawer-w');
    };
  }, [w, twoColumns]);
  const grip = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const x0 = e.clientX,
      w0 = aside.current?.offsetWidth ?? 560,
      el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) => setWidth(w0 + (x0 - m.clientX));
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };
  const isWide = !!w;

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !/^(INPUT|TEXTAREA)$/.test((e.target as HTMLElement)?.tagName)) closeOne();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [closeOne]);
  const panes = shown.length ? shown.map((i) => ({ i, info: ct.tabs[i] })) : [{ i: 0, info }];
  // side by side: where the line between the two files is (the left file's share of the width; remembered in this browser)
  const MIN_PANE = 240; // px each file keeps
  const area = useRef<HTMLDivElement>(null);
  const [share, setShare] = useState<number>(() => {
    try {
      const v = Number(localStorage.getItem('codemap.splitShare'));
      return v > 0.1 && v < 0.9 ? v : 0.5;
    } catch {
      return 0.5;
    }
  });
  const setSplitShare = (v: number, remember = true) => {
    const w = area.current?.offsetWidth || 0;
    const lo = w ? Math.min(MIN_PANE / w, 0.5) : 0.2;
    const next = Math.min(Math.max(v, lo), 1 - lo);
    setShare(next);
    if (remember)
      try {
        next === 0.5
          ? localStorage.removeItem('codemap.splitShare')
          : localStorage.setItem('codemap.splitShare', String(next));
      } catch {
        /* not remembered */
      }
  };
  const splitGrip = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const el = e.currentTarget,
      box = area.current!.getBoundingClientRect();
    el.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) => setSplitShare((m.clientX - box.left) / box.width);
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };
  return (
    <aside className={`drawer ${twoColumns ? 'split' : ''}`} aria-label="Code" ref={aside}>
      <div
        className="drawer-grip"
        role="separator"
        aria-orientation="vertical"
        aria-label="Drag to resize the code panel"
        title="Drag to resize · double-click to reset"
        tabIndex={0}
        onPointerDown={grip}
        onDoubleClick={() => setWidth(undefined)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault();
            setWidth((aside.current?.offsetWidth ?? 560) + (e.key === 'ArrowLeft' ? 40 : -40));
          }
        }}
      />
      <TabStrip idx={idx} />
      <div className="panes" ref={area}>
        {panes.map((p, n) => (
          <CodePane
            key={keyOf(p.info)}
            idx={idx}
            info={p.info}
            onClose={ct.tabs.length ? () => ct.closeTab(p.i) : onClose}
            onBlast={onBlast}
            onPath={onPath}
            twoColumns={twoColumns}
            focused={twoColumns && p.i === ct.active}
            onFocus={() => ct.tabs.length && p.i !== ct.active && ct.activate(p.i)}
            showWide={n === panes.length - 1}
            isWide={isWide}
            onWide={() => setWidth(isWide ? undefined : fit())}
            style={twoColumns && n === 0 ? { flex: 'none', width: `${share * 100}%` } : undefined}
          />
        ))}
        {twoColumns && (
          <div
            className="pane-grip"
            role="separator"
            aria-orientation="vertical"
            aria-label="Drag to change how the two files share the panel"
            aria-valuemin={20}
            aria-valuemax={80}
            aria-valuenow={Math.round(share * 100)}
            title="Drag to resize · double-click for equal halves"
            tabIndex={0}
            style={{ left: `calc(${share * 100}% - 5px)` }}
            onPointerDown={splitGrip}
            onDoubleClick={() => setSplitShare(0.5)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                e.preventDefault();
                setSplitShare(share + (e.key === 'ArrowLeft' ? -0.04 : 0.04));
              } else if (e.key === 'Home' || e.key === 'Enter') setSplitShare(0.5);
            }}
          />
        )}
      </div>
    </aside>
  );
}

/** A few lines around one place that uses the symbol, with the using line highlighted. */
function CallSite({ path, line, lang }: { path?: string; line: number; lang?: string }) {
  const from = Math.max(1, line - 2);
  const s = useSource(path, from, line + 2);
  if (s.error) return <Problem msg={s.error} />;
  if (!s.data) return <div className="code-loading">Loading…</div>;
  return <Code src={s.data} lang={lang} focus={[line]} />;
}
