import { useEffect, useMemo, useState } from 'react';
import { colorOf, type Index } from './data';
import { highlightLines } from './highlight';
import { buildItems, search } from './search';

/** What to show: a symbol (or a whole file), and optionally the place that uses it. */
export interface CodeInfo {
  fileId: string;
  symbolId?: string;          // sym:path#Name  (omit for a whole file)
  callerId?: string;          // the file that uses it ...
  callLines?: number[];       // ... and the lines where it does
  failLine?: number;          // an error trace failed on this line: show it marked (and, for module-level code, start around it)
  package?: string;           // a package/library: nothing of it lives in the project, so only where `fileId` (the user) uses it is shown
}

interface Source { path: string; abs: string; total: number; from: number; to: number; truncated: boolean; lines: string[] }

/** Fetch a slice of a file from the server. Re-runs when the arguments change; errors become a friendly message. */
function useSource(path: string | undefined, from: number, to: number) {
  const [state, setState] = useState<{ data?: Source; error?: string }>({});
  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    setState({});
    fetch(`/source?path=${encodeURIComponent(path)}&from=${from}&to=${to}`)
      .then(async r => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`); return j as Source; })
      .then(data => { if (!cancelled) setState({ data }); })
      .catch(e => { if (!cancelled) setState({ error: String(e.message ?? e) }); });
    return () => { cancelled = true; };
  }, [path, from, to]);
  return state;
}

const MAX_SHOWN = 400;   // the server's window limit

/** Highlighted lines with a line-number gutter. `mark` lines get a tint; `focus` lines (the call) a stronger one. */
function Code({ src, lang, mark, focus }: { src: Source; lang?: string; mark?: [number, number]; focus?: number[] }) {
  const html = useMemo(() => highlightLines(src.lines, lang), [src, lang]);
  return (
    <div className="code" role="region" aria-label="source code">
      {html.map((h, i) => {
        const n = src.from + i;
        const cls = focus?.includes(n) ? 'ln focus' : mark && n >= mark[0] && n <= mark[1] ? 'ln mark' : 'ln';
        return <div key={n} className={cls}><span className="no">{n}</span><span className="src" dangerouslySetInnerHTML={{ __html: h || ' ' }} /></div>;
      })}
    </div>
  );
}

const Problem = ({ msg }: { msg: string }) => (
  <div className="code-problem">😕 Couldn't read this file<br /><small>{msg}. If you've moved or renamed it, press the Sync latest code button.</small></div>
);

/** "Path to…": pick the other end of the path (a function or a file) from a short search. */
function PathPicker({ idx, onPick, onCancel }: { idx: Index; onPick: (id: string) => void; onCancel: () => void }) {
  const items = useMemo(() => buildItems(idx.g).filter(i => i.kind === 'symbol' || i.kind === 'file'), [idx]);
  const [q, setQ] = useState('');
  const hits = useMemo(() => search(items, q, 8), [items, q]);
  return (
    <div className="picker">
      <input autoFocus value={q} placeholder="Path to which function or file?" onChange={e => setQ(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && hits[0]) onPick(hits[0].id); else if (e.key === 'Escape') { e.stopPropagation(); onCancel(); } }} />
      {q.trim() && (
        <div className="picker-hits">
          {hits.length === 0 && <div className="none">Nothing matches “{q}”.</div>}
          {hits.map(h => <div key={h.id} className="phit" onMouseDown={() => onPick(h.id)}><b>{h.label}</b><small>{h.sub}</small></div>)}
        </div>
      )}
    </div>
  );
}

export function CodeDrawer({ idx, info, onClose, onBlast, onPath }: { idx: Index; info: CodeInfo; onClose: () => void; onBlast?: (id: string) => void; onPath?: (from: string, to: string) => void }) {
  const [picking, setPicking] = useState(false);
  const subject = info.symbolId ?? info.fileId;                              // what the two questions are about
  const file = idx.byId.get(info.fileId)!;
  const sym = info.symbolId ? idx.byId.get(info.symbolId) : undefined;
  const caller = info.callerId ? idx.byId.get(info.callerId) : undefined;
  const [whole, setWhole] = useState(false);

  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape' && !/^(INPUT|TEXTAREA)$/.test((e.target as HTMLElement)?.tagName)) onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  useEffect(() => { setWhole(false); setPicking(false); }, [info.fileId, info.symbolId, info.failLine]);

  // what it does: the definition's own lines (or the top of the file), capped at the server's window
  const start = sym?.line ?? (info.failLine ? Math.max(1, info.failLine - 12) : 1);
  const end = sym?.endLine ?? (sym ? start + 40 : info.failLine ? start + 50 : MAX_SHOWN);
  const defFrom = whole ? Math.max(1, start - 20) : start;
  const defTo = whole ? defFrom + MAX_SHOWN - 1 : Math.min(end, start + MAX_SHOWN - 1);
  const pkg = info.package;
  const def = useSource(pkg ? undefined : file.path, defFrom, defTo);
  const cutOff = !whole && sym?.endLine !== undefined && sym.endLine - start + 1 > MAX_SHOWN;

  // where it's called: a few lines around up to three of the places that use it
  const sites = (info.callLines ?? []).filter(l => l > 0).slice(0, pkg ? 4 : 3);
  const callLinesKey = sites.join(',');

  const title = pkg ? `📦 ${pkg}` : sym?.name ?? file.name;
  const where = pkg ? `used in ${file.name}` : sym ? `${file.name} · lines ${start}–${end}` : `${file.name}`;
  const openInEditor = def.data ? `vscode://file/${def.data.abs}:${start}` : undefined;

  return (
    <aside className="drawer" aria-label="Code">
      <header>
        <div className="dt"><span className="dot" style={{ background: colorOf(file) }} /><b>{title}</b>{pkg ? <span className="kind">package</span> : sym?.symKind && <span className="kind">{sym.symKind}</span>}</div>
        <button className="start-x" onClick={onClose} title="Close (Esc)">✕</button>
        <div className="dw" title={file.path}>{where}</div>
      </header>

      {!pkg && (onBlast || onPath) && (
        <div className="dactions">
          {onBlast && <button className="chip-link" onClick={() => onBlast(subject)} title="Everything that depends on this, step by step">💥 What breaks if I change this?</button>}
          {onPath && <button className="chip-link" onClick={() => setPicking(p => !p)} title="The shortest chain of uses from this to another function or file">🧭 Path to…</button>}
          {picking && onPath && <PathPicker idx={idx} onCancel={() => setPicking(false)} onPick={to => { setPicking(false); onPath(subject, to); }} />}
        </div>
      )}
      <div className="dbody">
        {caller && sites.length > 0 && <>
          <h4>{pkg ? "Where it's used" : "Where it's called"} <small>{caller.name}</small></h4>
          {sites.map(l => <CallSite key={`${callLinesKey}:${l}`} path={caller.path} line={l} lang={caller.lang} />)}
        </>}
        {pkg && sites.length === 0 && <div className="code-note">I couldn't pin this to exact lines. Open {file.name} and look for “{pkg}”.</div>}

        {!pkg && <>
        <h4>{info.failLine ? '🧯 It failed here' : sym ? 'What it does' : 'The file'}<small>{file.name}{info.failLine ? ` · line ${info.failLine}` : !sym && ' · from the top'}</small></h4>
        {def.error ? <Problem msg={def.error} /> : !def.data ? <div className="code-loading">Loading…</div>
          : <Code src={def.data} lang={file.lang} mark={whole && sym ? [start, end] : undefined} focus={info.failLine ? [info.failLine] : undefined} />}
        {!sym && def.data && def.data.total > def.data.to && <div className="code-note">Showing the first {def.data.to} of {def.data.total} lines. Open it in your editor to read the rest.</div>}
        {cutOff && <div className="code-note">This one is {end - start + 1} lines long, so I'm showing the first {MAX_SHOWN}. Open it in your editor to read the rest.</div>}
        </>}
      </div>

      <footer>
        {openInEditor && <a className="chip-link" href={openInEditor} title="Open this spot in VS Code">Open in editor</a>}
        {sym && <button className="chip-link" onClick={() => setWhole(w => !w)}>{whole ? 'Just this one' : 'Show the whole file'}</button>}
      </footer>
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
