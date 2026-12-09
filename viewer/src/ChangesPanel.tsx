import { useState, type ReactElement } from 'react';
import diffImg from './icons-img/diff.png';
import { renderMarkdown, type DiffResult, type Surprise } from '../../src/shared/diff.js';
import type { ChangesState } from './changes';

const icon = (s: Surprise) => (s.severity === 3 ? '🔴' : s.severity === 2 ? '🟠' : '🔵');
const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const where = (n: { path: string; line?: number }) => `${n.path}${n.line ? `:${n.line}` : ''}`;
const SHOW = 6;

/** A list that shows a few rows and "+ N more". */
function Rows<T>({ items, render }: { items: T[]; render: (x: T, i: number) => ReactElement }) {
  const [all, setAll] = useState(false);
  return (
    <>
      {(all ? items : items.slice(0, SHOW)).map(render)}
      {items.length > SHOW && (
        <button className="linklike chg-more" onClick={() => setAll((a) => !a)}>
          {all ? 'show fewer' : `+ ${items.length - SHOW} more`}
        </button>
      )}
    </>
  );
}

/** 🔀 Changes: what a change did to the structure of the code, with the changed things coloured in the Tree and the boxes. */
export function ChangesPanel({
  pr,
  state,
  base,
  setBase,
  overlay,
  setOverlay,
  reload,
  onClose,
  onOpenFile,
  onBlast,
}: {
  pr?: string;
  state: ChangesState;
  base: string;
  setBase: (b: string) => void;
  overlay: boolean;
  setOverlay: (v: boolean) => void;
  reload: () => void;
  onClose: () => void;
  onOpenFile: (fileId: string, sym?: string) => void;
  onBlast: (symId: string) => void;
}) {
  const [typed, setTyped] = useState(base);
  const [copied, setCopied] = useState(false);
  const r: DiffResult | undefined = state.status === 'ready' ? state.result : undefined;
  const copy = async () => {
    if (state.status !== 'ready') return;
    try {
      await navigator.clipboard.writeText(
        renderMarkdown(state.result, { base: state.meta.baseRef, head: state.meta.head }),
      );
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* the browser refused */
    }
  };
  const fid = (p: string) => `file:${p}`;

  return (
    <aside className="start changes-panel" aria-label="Compare changes">
      <button className="start-x" onClick={onClose} title="Close (Esc)">
        ✕
      </button>
      <h2 className="dock-h">
        <img src={diffImg} alt="" />
        Compare changes
      </h2>
      {pr && (
        <p className="lead">
          <span>
            What <b>{pr}</b> changes: its code against where it branched off the repository's default branch.
          </span>
        </p>
      )}
      {!pr && (
        <form
          className="chg-base"
          onSubmit={(e) => {
            e.preventDefault();
            setBase(typed.trim());
          }}
        >
          <label>
            Compare with{' '}
            <input
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder="branch, tag or commit (default: where this branch left main)"
              spellCheck={false}
              aria-label="Compare with"
            />
          </label>
          <button className="ai-copy" type="submit">
            Compare
          </button>
        </form>
      )}

      {state.status === 'loading' && (
        <div className="repo-job running" role="status">
          <span className="bar">
            <i style={{ width: '40%' }} />
          </span>
          <span>Comparing: reading the old version out of git and your current code…</span>
        </div>
      )}
      {state.status === 'error' && (
        <div className="ai-err" role="alert">
          {state.message}
        </div>
      )}
      {state.status === 'idle' && (
        <p className="lead">
          <span>Compares your current code (uncommitted work included) with where this branch started.</span>
        </p>
      )}

      {state.status === 'ready' && r && (
        <>
          <p className="chg-head">
            <b>{r.summary.headline}</b>
            <small>
              {state.meta.baseRef} → {state.meta.head}
            </small>
          </p>
          <label className="chg-overlay">
            <input type="checkbox" checked={overlay} onChange={(e) => setOverlay(e.target.checked)} /> Colour the Tree
            and the boxes <small>(green new · orange edited · faded removed)</small>
          </label>
          <table className="chg-table">
            <tbody>
              <tr>
                <td>Files</td>
                <td>
                  {r.files.added.length} new · {r.files.removed.length} removed ·{' '}
                  {r.files.changed.length + r.files.renamed.length} edited
                </td>
              </tr>
              <tr>
                <td>Functions and classes</td>
                <td>
                  {r.symbols.added.length} added · {r.symbols.removed.length} removed · {r.symbols.changed.length}{' '}
                  edited
                </td>
              </tr>
              <tr>
                <td>API endpoints</td>
                <td>
                  {r.endpoints.added.length} new · {r.endpoints.removed.length} removed
                </td>
              </tr>
              <tr>
                <td>New dependencies</td>
                <td>
                  {plural(r.deps.packagesAdded.length, 'package')} · {plural(r.deps.folders.length, 'folder link')}
                </td>
              </tr>
              <tr className={r.broken.introduced.length ? 'bad' : ''}>
                <td>Broken by this change</td>
                <td>{r.broken.introduced.length}</td>
              </tr>
            </tbody>
          </table>

          {r.surprises.length > 0 && (
            <>
              <h3>
                Things to look at <small>({r.surprises.length})</small>
              </h3>
              <ul className="chg-list">
                <Rows
                  items={r.surprises}
                  render={(s, i) => {
                    const m = s.where ? /^(.*?)(?::(\d+))?$/.exec(s.where) : null;
                    return (
                      <li key={i} className={`sev${s.severity}`}>
                        <span className="chg-ic">{icon(s)}</span>
                        <span className="chg-txt">
                          <b>{s.title}</b>
                          {s.detail && <small>{s.detail}</small>}
                        </span>
                        {m && (
                          <button className="linklike" onClick={() => onOpenFile(fid(m[1]))} title={`Open ${s.where}`}>
                            {s.where}
                          </button>
                        )}
                      </li>
                    );
                  }}
                />
              </ul>
            </>
          )}

          {r.symbols.changed.length > 0 && (
            <>
              <h3>
                What the edits could break <small>(most depended on first)</small>
              </h3>
              <ul className="chg-list">
                <Rows
                  items={r.symbols.changed}
                  render={(s) => (
                    <li key={s.id}>
                      <span className="chg-txt">
                        <button className="linklike" onClick={() => onOpenFile(fid(s.path), s.name)}>
                          <b>{s.name}</b>
                        </button>
                        <small>
                          {where(s)} · used by {s.users}, could affect {plural(s.files, 'file')}
                          {s.endpoints.length ? ` and ${s.endpoints.join(', ')}` : ''}
                        </small>
                      </span>
                      <button
                        className="chg-blast"
                        title="What breaks if I change this?"
                        aria-label={`What breaks if I change ${s.name}?`}
                        onClick={() => onBlast(s.id)}
                      >
                        💥
                      </button>
                    </li>
                  )}
                />
              </ul>
            </>
          )}

          <details className="chg-fold">
            <summary>
              ➕ Added ({r.symbols.added.length}) · ➖ Removed ({r.symbols.removed.length})
            </summary>
            <ul className="chg-list">
              {r.symbols.added.slice(0, 40).map((s) => (
                <li key={s.id}>
                  <span className="chg-txt">
                    <button className="linklike" onClick={() => onOpenFile(fid(s.path), s.name)}>
                      ➕ {s.name}
                    </button>
                    <small>
                      {s.kind} · {where(s)}
                    </small>
                  </span>
                </li>
              ))}
              {r.symbols.removed.slice(0, 40).map((s) => (
                <li key={s.id}>
                  <span className="chg-txt">
                    <b>➖ {s.name}</b>
                    <small>
                      {s.kind} · {where(s)}
                      {s.users ? ` · had ${plural(s.users, 'user')}` : ''}
                    </small>
                  </span>
                </li>
              ))}
            </ul>
          </details>
          <details className="chg-fold">
            <summary>📄 Files ({r.summary.filesChanged})</summary>
            <ul className="chg-list">
              {r.files.added.map((p) => (
                <li key={`a${p}`}>
                  <span className="chg-txt">
                    <button className="linklike" onClick={() => onOpenFile(fid(p))}>
                      new · {p}
                    </button>
                  </span>
                </li>
              ))}
              {r.files.removed.map((p) => (
                <li key={`r${p}`}>
                  <span className="chg-txt">
                    <b>removed · {p}</b>
                  </span>
                </li>
              ))}
              {r.files.renamed.map((x) => (
                <li key={`n${x.to}`}>
                  <span className="chg-txt">
                    <button className="linklike" onClick={() => onOpenFile(fid(x.to))}>
                      renamed · {x.from} → {x.to}
                      {x.changed ? ' (edited)' : ''}
                    </button>
                  </span>
                </li>
              ))}
              {r.files.changed.map((p) => (
                <li key={`c${p}`}>
                  <span className="chg-txt">
                    <button className="linklike" onClick={() => onOpenFile(fid(p))}>
                      edited · {p}
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          </details>
          {(r.endpoints.added.length > 0 || r.endpoints.removed.length > 0) && (
            <details className="chg-fold">
              <summary>🌐 API endpoints</summary>
              <ul className="chg-list">
                {r.endpoints.added.map((e) => (
                  <li key={e.name}>
                    <span className="chg-txt">
                      <b>new · {e.name}</b>
                      <small>
                        {e.handler ?? ''}
                        {e.called ? '' : ' · nothing in the project calls it'}
                      </small>
                    </span>
                  </li>
                ))}
                {r.endpoints.removed.map((e) => (
                  <li key={e}>
                    <span className="chg-txt">
                      <b>removed · {e}</b>
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}

          <div className="ai-actions">
            <button className="ai-copy" onClick={copy}>
              {copied ? 'Copied ✓' : 'Copy for a pull-request comment'}
            </button>
            <button className="ai-copy" onClick={reload}>
              Compare again
            </button>
          </div>
          <details className="chg-notebox">
            <summary>Note</summary>
            <p className="chg-note">
              Only direct references are seen: dynamic use, reflection and calls through interfaces are invisible. The
              points above are for you to judge, not verdicts. Nothing in your working folder was touched.
            </p>
          </details>
        </>
      )}
    </aside>
  );
}
