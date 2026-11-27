import { useEffect } from 'react';
import type { Overview } from './overview';

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const nice = (names: string[]) => (names.length <= 1 ? names[0] ?? '' : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

/** A friendly welcome: what's here, where to begin, which files matter most. Everything comes from the graph (see overview.ts). */
export function StartPanel({ o, onOpenFile, onApi, onClose, explored, total, onReset }: {
  o: Overview; onOpenFile: (id: string) => void; onApi: () => void; onClose: () => void;
  explored: number; total: number; onReset: () => void;
}) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape' && !/^(INPUT|TEXTAREA)$/.test((e.target as HTMLElement)?.tagName)) onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);

  const mostly = o.languages.slice(0, 3).map(l => l.name);
  return (
    <aside className="start" aria-label="Start here">
      <button className="start-x" onClick={onClose} title="Close (you can bring this back with the 🏠 Home button)">✕</button>
      <h2>👋 Welcome to <span className="pn">{o.name}</span></h2>
      {o.codeFiles === 0
        ? <p className="lead">I couldn't find any code I know how to read in here. I look for Python, Go, JavaScript/TypeScript, HTML and CSS.</p>
        : <p className="lead">{plural(o.codeFiles, 'code file')} in {plural(o.folders, 'folder')}{mostly.length ? <> · mostly {nice(mostly)}</> : null}.</p>}

      {total > 0 && (
        <div className="start-prog">
          <span className="bar"><i style={{ width: `${(100 * explored) / total}%` }} /></span>
          <span>🌱 You've opened <b>{explored}</b> of {total} code files{explored > 0 && <> · <button className="linklike" onClick={onReset}>start over</button></>}</span>
        </div>
      )}

      {o.starts.length > 0 && <>
        <h3>Where to begin <small>(my best guess)</small></h3>
        <div className="start-list">
          {o.starts.map((s, i) => (
            <button key={s.id} className={`start-btn ${i === 0 ? 'primary' : ''}`} onClick={() => onOpenFile(s.id)} title={`Open ${s.path}`}>
              <span className="go">▶</span>
              <span className="what"><b>{s.path}</b><small>{s.why}</small></span>
            </button>
          ))}
        </div>
      </>}

      {o.hubs.length > 0 && <>
        <h3>Lots of files lean on these</h3>
        <div className="start-list">
          {o.hubs.map(h => (
            <button key={h.id} className="start-btn hub" onClick={() => onOpenFile(h.id)} title={`Open ${h.path}`}>
              <span className="what"><b>{h.path}</b></span>
              <span className="badge">used by {plural(h.usedBy, 'file')}</span>
            </button>
          ))}
        </div>
      </>}

      {o.endpoints > 0 && <button className="start-btn api" onClick={onApi}><span className="go">🌐</span><span className="what"><b>{plural(o.endpoints, 'API endpoint')}</b><small>see who calls them and who handles them</small></span></button>}

      <p className="tip">Tip: press <kbd>/</kbd> to search for any file, function or folder.</p>
      <button className="start-own" onClick={onClose}>Explore on my own</button>
    </aside>
  );
}
