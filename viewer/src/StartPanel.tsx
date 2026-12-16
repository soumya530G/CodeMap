import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Overview } from './overview';
import { COMMANDS } from './ask';
import { CmdIcon } from './CmdIcon';

const PEEK = 30; // px of the next button left showing under the fade, so it is clear there is more below
const SHOWN = 2; // each list shows this many, then "+ N more"

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const nice = (names: string[]) =>
  names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

/** A friendly welcome: what's here, where to begin, which files matter most. Everything comes from the graph (see overview.ts). */
export function StartPanel({
  o,
  onOpenFile,
  onApi,
  onClose,
  onCommand,
  onAi,
  onOpenRepo,
  onDiff,
}: {
  o: Overview;
  onOpenFile: (id: string) => void;
  onApi: () => void;
  onClose: () => void;
  onCommand: (word: string) => void;
  onAi: () => void;
  onOpenRepo: () => void;
  onDiff: () => void;
}) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !/^(INPUT|TEXTAREA)$/.test((e.target as HTMLElement)?.tagName)) onClose();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);

  const [more, setMore] = useState({ starts: false, hubs: false, cmds: false });
  const flip = (k: 'starts' | 'hubs' | 'cmds') => setMore((m) => ({ ...m, [k]: !m[k] }));
  const some = <T,>(xs: readonly T[], k: 'starts' | 'hubs' | 'cmds') => (more[k] ? xs : xs.slice(0, SHOWN));
  const moreBtn = (k: 'starts' | 'hubs' | 'cmds', n: number) =>
    n > SHOWN && (
      <button className="linklike more-btn" onClick={() => flip(k)}>
        {more[k] ? 'show fewer' : `+ ${n - SHOWN} more`}
      </button>
    );
  // The card ends part-way through the 2nd file of "Lots of files lean on these" (faded); the rest scrolls. Measured, because the sections vary in height.
  const card = useRef<HTMLElement>(null);
  const rest = useRef<HTMLDivElement>(null);
  const [moreBelow, setMoreBelow] = useState(false);
  const fit = useCallback(() => {
    const el = card.current,
      mark = el?.querySelectorAll<HTMLElement>('.hub')[1] ?? rest.current; // the 2nd "lots of files lean on these" row, else just above "Link a repo"
    if (!el || !mark) return;
    const cut = mark.offsetTop; // from the card's inner top edge, whatever the scroll position
    if (cut > 200) el.style.setProperty('--cut', `${cut + PEEK + el.offsetHeight - el.clientHeight}px`); // + a peek of the next button, + the card's borders
    setMoreBelow(el.scrollTop + el.clientHeight < el.scrollHeight - 2);
  }, []);
  useLayoutEffect(fit, [fit, more, o]);
  useEffect(() => {
    window.addEventListener('resize', fit);
    document.fonts?.ready.then(fit);
    return () => window.removeEventListener('resize', fit);
  }, [fit]);
  const mostly = o.languages.slice(0, 3).map((l) => l.name);
  return (
    <aside ref={card} className={`start ${moreBelow ? 'more-below' : ''}`} aria-label="Start here" onScroll={fit}>
      <button className="start-x" onClick={onClose} title="Close (you can bring this back with the 🏠 Home button)">
        ✕
      </button>
      <h2>
        👋 Welcome to <span className="pn">{o.name}</span>
      </h2>
      {o.codeFiles === 0 ? (
        <p className="lead">
          I couldn't find any code I know how to read in here. I look for Python, Go, JavaScript/TypeScript, HTML and
          CSS.
        </p>
      ) : (
        <p className="lead">
          {plural(o.codeFiles, 'code file')} in {plural(o.folders, 'folder')}
          {mostly.length ? <> · mostly {nice(mostly)}</> : null}.
        </p>
      )}

      {o.starts.length > 0 && (
        <>
          <h3>
            Where to begin <small>(my best guess)</small>
          </h3>
          <div className="start-list">
            {some(o.starts, 'starts').map((s, i) => (
              <button
                key={s.id}
                className={`start-btn ${i === 0 ? 'primary' : ''}`}
                onClick={() => onOpenFile(s.id)}
                title={`Open ${s.path}`}
              >
                <span className="go">▶</span>
                <span className="what">
                  <b>{s.path}</b>
                  <small>{s.why}</small>
                </span>
              </button>
            ))}
          </div>
          {moreBtn('starts', o.starts.length)}
        </>
      )}

      <h3>
        Things to type in the search box{' '}
        <small>
          (press <kbd>/</kbd>)
        </small>
      </h3>
      <div className="start-list">
        {some(COMMANDS, 'cmds').map((c) => (
          <button
            key={c.word}
            className="start-btn cmd"
            onClick={() => onCommand(c.word)}
            title={`Put /${c.word} in the search box`}
          >
            <span className="go">
              <CmdIcon word={c.word} />
            </span>
            <span className="what">
              <b>/{c.word}</b>
              <small>{c.sub}</small>
            </span>
          </button>
        ))}
      </div>
      {moreBtn('cmds', COMMANDS.length)}

      {o.hubs.length > 0 && (
        <>
          <h3>Lots of files lean on these</h3>
          <div className="start-list">
            {some(o.hubs, 'hubs').map((h) => (
              <button key={h.id} className="start-btn hub" onClick={() => onOpenFile(h.id)} title={`Open ${h.path}`}>
                <span className="what">
                  <b>{h.path}</b>
                </span>
                <span className="badge">used by {plural(h.usedBy, 'file')}</span>
              </button>
            ))}
          </div>
          {moreBtn('hubs', o.hubs.length)}
        </>
      )}

      <div ref={rest} className="start-rest" />
      <button className="start-btn repo" onClick={onOpenRepo}>
        <span className="go">
          <CmdIcon word="git" />
        </span>
        <span className="what">
          <b>Link a repo</b>
          <small>GitHub, GitLab, Forgejo, Gitea… downloaded with git, nothing from it is run</small>
        </span>
      </button>
      <button className="start-btn diff" onClick={onDiff}>
        <span className="go">
          <CmdIcon word="diff" />
        </span>
        <span className="what">
          <b>Compare changes</b>
          <small>what your edits changed, and what they could break</small>
        </span>
      </button>
      <button className="start-btn ai" onClick={onAi}>
        <span className="go">
          <CmdIcon word="ai" />
        </span>
        <span className="what">
          <b>Plug in AI</b>
          <small>connect it to CodeMap, and get a project map for AGENTS.md</small>
        </span>
      </button>

      {o.endpoints > 0 && (
        <button className="start-btn api" onClick={onApi}>
          <span className="go">🌐</span>
          <span className="what">
            <b>{plural(o.endpoints, 'API endpoint')}</b>
            <small>see who calls them and who handles them</small>
          </span>
        </button>
      )}

      <button className="start-own" onClick={onClose}>
        Explore on my own
      </button>
    </aside>
  );
}
