import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { hierarchy, tree } from 'd3-hierarchy';
import { colorOf, type GNode, type Index } from './data';
import { FiltersContext, type Filters } from './filters';
import { dirProgress, type Progress } from './progress';
import { CenterButton } from './CenterButton';
import { ChangesContext } from './changes';
import { isTestPath } from '../../src/shared/query.js';
import { getProject, setProject } from './state';

interface T {
  node: GNode;
  kids: T[];
}
export interface Reveal {
  id: string;
  nonce: number;
}
const FIT_MIN = 0.45; // never shrink the tree below this to fit it (text stays readable); then we centre on the folder you clicked instead
const PINROOT = 'dir:__pins'; // (not drawn) the one root that holds the pinned folders side by side
const SYN: GNode = { id: PINROOT, kind: 'dir', name: '' };
const MAX_PINS = 4;
const AUTO_COMPACT = 400; // a project with more files than this starts with only its top folders showing
const LEVELS = [1, 2, 3] as const;
const depthOf = (id: string) => (id === 'dir:.' ? 0 : id.replace(/^dir:/, '').split('/').length);
/** Every folder at or below `rootId`, with how many levels below it. */
function dirsBelow(idx: Index, rootId: string): { id: string; rel: number }[] {
  const out: { id: string; rel: number }[] = [];
  const rec = (id: string, rel: number) => {
    out.push({ id, rel });
    for (const c of idx.children.get(id) ?? []) if (idx.byId.get(c)?.kind === 'dir') rec(c, rel + 1);
  };
  rec(rootId, 0);
  return out;
}
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Which nodes survive the current filters? Folders survive only if something below them does (when filtering). */
function keepSet(idx: Index, f: Filters): Set<string> | undefined {
  const filtering = f.hideLangs.length > 0 || f.treeText.trim() !== '' || !f.showTests;
  if (!filtering) return undefined;
  const text = f.treeText.trim().toLowerCase();
  const keep = new Set<string>();
  const rec = (id: string): boolean => {
    const n = idx.byId.get(id)!;
    if (n.kind === 'file') {
      const ok =
        !f.hideLangs.includes(n.lang ?? 'other') &&
        (f.showTests || !isTestPath(n.path ?? '')) &&
        (!text || (n.path ?? '').toLowerCase().includes(text));
      if (ok) keep.add(id);
      return ok;
    }
    let any = false;
    for (const c of idx.children.get(id) ?? []) if (rec(c)) any = true;
    if (any || id === 'dir:.') keep.add(id);
    return any;
  };
  rec('dir:.');
  return keep;
}

/** Files a change deleted: drawn faded in the Tree (with any folder that went away too), so the picture shows what is gone. */
interface Ghosts {
  byId: Map<string, GNode>;
  kids: Map<string, string[]>;
}
const NO_GHOSTS: Ghosts = { byId: new Map(), kids: new Map() };
const ghostId = (p: string) => `ghost:${p}`;
function ghostsOf(idx: Index, removed: readonly string[]): Ghosts {
  const gh: Ghosts = { byId: new Map(), kids: new Map() };
  const add = (parent: string, node: GNode) => {
    gh.byId.set(node.id, node);
    gh.kids.set(parent, [...(gh.kids.get(parent) ?? []), node.id]);
  };
  for (const p of removed) {
    if (idx.byId.has(`file:${p}`)) continue;
    const parts = p.split('/');
    let parent = 'dir:.';
    for (let i = 1; i < parts.length; i++) {
      const path = parts.slice(0, i).join('/'),
        id = `dir:${path}`;
      if (!idx.byId.has(id) && !gh.byId.has(id)) add(parent, { id, kind: 'dir', name: parts[i - 1], path });
      parent = id;
    }
    add(parent, { id: ghostId(p), kind: 'file', name: parts[parts.length - 1], path: p });
  }
  return gh;
}

function build(idx: Index, id: string, open: Set<string>, keep?: Set<string>, gh: Ghosts = NO_GHOSTS): T {
  const node = idx.byId.get(id) ?? gh.byId.get(id)!;
  const kids =
    node.kind === 'dir' && open.has(id)
      ? [...(idx.children.get(id) ?? []).filter((c) => !keep || keep.has(c)), ...(gh.kids.get(id) ?? [])]
          .map((c) => build(idx, c, open, keep, gh))
          .sort(
            (a, b) =>
              (a.node.kind === 'dir' ? 0 : 1) - (b.node.kind === 'dir' ? 0 : 1) ||
              a.node.name.localeCompare(b.node.name),
          )
      : [];
  return { node, kids };
}

const ancestors = (id: string): string[] => {
  const p = id.replace(/^(dir|file):/, '');
  const parts = p === '.' ? [] : p.split('/');
  const out = ['dir:.'];
  for (let i = 1; i < parts.length; i++) out.push(`dir:${parts.slice(0, i).join('/')}`);
  if (id.startsWith('dir:') && p !== '.') out.push(id);
  return out;
};

export function TreeView({
  idx,
  onOpenFile,
  onOpenFolder,
  reveal,
  explored,
  progress,
}: {
  idx: Index;
  onOpenFile: (id: string) => void;
  onOpenFolder?: (id: string) => void;
  reveal?: Reveal;
  explored?: ReadonlySet<string>;
  progress?: Progress;
}) {
  const rootId = 'dir:.';
  const f = useContext(FiltersContext);
  const chg = useContext(ChangesContext); // 🔀 Changes: new / edited files are coloured, folders holding a change get a dot
  const [open, setOpen] = useState<Set<string>>(() => {
    const s = new Set<string>([rootId]);
    const big = idx.g.nodes.filter((n) => n.kind === 'file').length > AUTO_COMPACT; // a big project starts with just its top folders showing
    if (!big)
      for (const n of idx.g.nodes) if (n.kind === 'dir' && (n.path ?? '').split('/').length <= 1 && n.path) s.add(n.id);
    return s;
  });
  // 📌 pinned folders: the tree shows only these, side by side, each as its own root (none pinned: the whole project)
  const [pins, setPinsState] = useState<string[]>(() =>
    ((getProject('treePins') as string[] | undefined) ?? [])
      .filter((id) => idx.byId.get(id)?.kind === 'dir')
      .slice(0, MAX_PINS),
  );
  const trail = useRef<string[][]>([]); // what the pins were before each change, so ← can go back
  const [note, setNote] = useState('');
  const [level, setLevel] = useState<number | 'all'>();
  const [adding, setAdding] = useState(false); // ＋: the whole project shows for a moment so you can pin more folders
  const livePins = adding ? [] : pins;
  const noteTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const say = (m: string) => {
    setNote(m);
    clearTimeout(noteTimer.current);
    noteTimer.current = setTimeout(() => setNote(''), 3500);
  };
  const [view, setView] = useState({ x: 40, y: 0, k: 1 });
  const [hl, setHl] = useState<string>();
  const drag = useRef<{ x: number; y: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);

  const keep = useMemo(() => keepSet(idx, f), [idx, f]);
  const searching = f.hideLangs.length > 0 || f.treeText.trim() !== '';
  const ghosts = useMemo(
    () =>
      chg.on && !searching && chg.removed.length
        ? ghostsOf(
            idx,
            chg.removed.filter((p) => f.showTests || !isTestPath(p)),
          )
        : NO_GHOSTS, // (a search or file-type filter hides them; so do test files, like the real ones)
    [idx, chg, searching, f.showTests],
  );
  // while a filter is active, expand every surviving folder so matches are visible without clicking around
  const forced = f.hideLangs.length > 0 || f.treeText.trim() !== ''; // a real search: every matching folder opens by itself; hiding tests only prunes
  const searchDirs = useMemo(
    () =>
      keep && forced
        ? [...keep].filter((id) => id.startsWith('dir:')).sort((a, b) => depthOf(a) - depthOf(b) || (a < b ? -1 : 1))
        : [],
    [keep, forced],
  );
  const MAX_AUTO_OPEN = 120;
  const capped = searchDirs.length > MAX_AUTO_OPEN; // a broad search in a huge project: open only the first folders by themselves, the rest stay one click away
  const effOpen = useMemo(
    () => (keep && forced ? new Set(capped ? [...searchDirs.slice(0, MAX_AUTO_OPEN), ...open] : searchDirs) : open),
    [keep, forced, open, searchDirs, capped],
  );

  const layout = useMemo(() => {
    const live = livePins.filter((p) => idx.byId.has(p));
    const h = hierarchy<T>(
      live.length
        ? { node: SYN, kids: live.map((p) => build(idx, p, effOpen, keep, ghosts)) }
        : build(idx, rootId, effOpen, keep, ghosts),
      (d) => d.kids,
    );
    tree<T>().nodeSize([36, 250])(h);
    if (live.length)
      h.each((n) => {
        n.y! -= 250;
      }); // (the invisible root took the first column)
    return h;
  }, [idx, effOpen, keep, livePins, ghosts]);

  const nodes = layout.descendants().filter((n) => n.data.node.id !== PINROOT);
  const seenIds = useRef<Set<string> | null>(null); // null on the very first render: nothing animates in then
  const enterIds = useRef<Set<string>>(new Set()); // nodes that just appeared; they keep their "enter" class (so re-renders, e.g. the refit glide, don't cancel the animation)
  if (seenIds.current !== null) {
    const fresh = nodes.map((n) => n.data.node.id).filter((id) => !seenIds.current!.has(id));
    if (fresh.length) enterIds.current = new Set(fresh);
  }
  const entering = (id: string) => enterIds.current.has(id);
  useEffect(() => {
    seenIds.current = new Set(nodes.map((n) => n.data.node.id));
  });
  const minY = Math.min(...nodes.map((n) => n.x!));
  const maxY = Math.max(...nodes.map((n) => n.x!));
  /** Where the camera should be so the whole tree is on screen and centred; if that would be too small, centre on `focusId` at a readable size. */
  const fitView = (focusId?: string) => {
    if (!box.current) return;
    const { clientWidth: W, clientHeight: H } = box.current;
    const contentW = Math.max(...nodes.map((n) => n.y!)) + 200; // deepest column + room for its name
    const contentH = maxY - minY;
    const kFit = Math.min(1, (H - 140) / (contentH + 40), (W - 80) / contentW);
    const focus = focusId ? nodes.find((n) => n.data.node.id === focusId) : undefined;
    const x = Math.max(24, (W - contentW * Math.max(kFit, FIT_MIN)) / 2);
    if (kFit >= FIT_MIN || !focus) {
      const k = Math.max(kFit, FIT_MIN);
      return { k, x, y: (H - contentH * k) / 2 - 40 }; // (the drawing adds 40px below the top edge)
    }
    return { k: FIT_MIN, x, y: H / 2 - 40 + minY * FIT_MIN - focus.x! * FIT_MIN };
  };

  // first paint: scale the whole tree to fit AND centre it in the window (it used to sit against the top-left corner)
  const fitted = useRef(false);
  useLayoutEffect(() => {
    if (fitted.current || !box.current) return;
    fitted.current = true;
    const v = fitView();
    if (!v) return;
    setView({ ...v, k: Math.max(0.55, v.k) });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // after you open or close a folder the tree changes size: glide so it all fits on screen again (centred on the folder if it is too big)
  const wantFit = useRef<string | undefined>(undefined);
  const [glide, setGlide] = useState(false);
  const glideTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useLayoutEffect(() => {
    const id = wantFit.current;
    if (!id) return;
    wantFit.current = undefined;
    const v = fitView(id);
    if (!v) return;
    if (!reducedMotion()) {
      setGlide(true);
      clearTimeout(glideTimer.current);
      glideTimer.current = setTimeout(() => setGlide(false), 650);
    }
    setView(v);
  }, [layout]); // eslint-disable-line react-hooks/exhaustive-deps
  const center = () => {
    // the compass button: everything back on screen, centred
    const v = fitView();
    if (!v) return;
    if (!reducedMotion()) {
      setGlide(true);
      clearTimeout(glideTimer.current);
      glideTimer.current = setTimeout(() => setGlide(false), 650);
    }
    setView({ ...v, k: Math.max(0.55, v.k) });
  };
  /** The + / − buttons: zoom about the middle of the view (the wheel zooms the same amount, 10% a notch; a click is a bit bigger). */
  const zoomBy = (r: number) => {
    if (!box.current) return;
    const { clientWidth: W, clientHeight: H } = box.current;
    setGlide(false);
    setView((v) => {
      const k = Math.min(2.5, Math.max(0.3, v.k * r)),
        f = k / v.k;
      const ty = v.y - minY * v.k + 40; // where the drawing really sits vertically
      return { k, x: W / 2 - (W / 2 - v.x) * f, y: H / 2 - (H / 2 - ty) * f - 40 + minY * k };
    });
  };
  const commitPins = (next: string[], remember = true) => {
    if (remember) trail.current.push(pins);
    setPinsState(next);
    setProject({ treePins: next });
    setLevel(undefined);
    if (!next.length || !remember || !adding) setAdding(false);
    setOpen((s) => new Set([...s, ...next]));
    wantFit.current = adding && next.length ? undefined : (next[0] ?? rootId);
  };
  const pin = (id: string) => {
    if (pins.includes(id)) return;
    const inside = pins.find((p) => id.startsWith(`${p}/`)); // pinning a folder inside a pinned one zooms in on it (← comes back)
    const rest = pins.filter((p) => p !== inside && !p.startsWith(`${id}/`)); // pinning a parent of pinned folders replaces them
    if (rest.length >= MAX_PINS) {
      say(`Up to ${MAX_PINS} folders can be pinned. Unpin one first.`);
      return;
    }
    commitPins(
      inside
        ? pins.map((p) => (p === inside ? id : p)).filter((p) => p === id || !p.startsWith(`${id}/`))
        : [...rest, id],
    );
  };
  const unpin = (id: string) => commitPins(pins.filter((p) => p !== id));
  const back = () => {
    const prev = trail.current.pop() ?? [];
    commitPins(prev, false);
  };
  /** Open every folder `n` levels down from the root(s) (or all of them). */
  const openLevels = (n: number | 'all') => {
    const roots = livePins.length ? livePins : [rootId];
    const s = new Set<string>(roots);
    for (const r of roots) for (const d of dirsBelow(idx, r)) if (n === 'all' || d.rel < n) s.add(d.id);
    setOpen(s);
    setLevel(n);
    wantFit.current = roots[0];
  };
  const toggle = (id: string) => {
    setLevel(undefined);
    wantFit.current = id;
    setOpen((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  };

  // "reveal" from the search box: expand ancestors, highlight, then pan to it once the layout has updated
  useEffect(() => {
    if (reveal) {
      if (
        pins.length &&
        !pins.some(
          (p) =>
            reveal.id === p || reveal.id.startsWith(`${p}/`) || reveal.id.replace(/^file:/, 'dir:').startsWith(`${p}/`),
        )
      )
        commitPins([]);
      setOpen((s) => new Set([...s, ...ancestors(reveal.id)]));
      setHl(reveal.id);
    }
  }, [reveal]);
  useEffect(() => {
    if (!reveal || !box.current) return;
    const n = nodes.find((x) => x.data.node.id === reveal.id);
    if (!n) return;
    const { clientWidth: w, clientHeight: h } = box.current;
    setView((v) => ({ k: v.k, x: w * 0.35 - n.y! * v.k, y: h / 2 - 40 + minY * v.k - n.x! * v.k }));
  }, [reveal, layout]); // eslint-disable-line react-hooks/exhaustive-deps

  const label = (g: GNode, n: { parent: unknown }) =>
    livePins.includes(g.id) && n.parent ? (g.path ?? g.name) : g.name; // a pinned folder shows its whole path
  const shown = nodes.filter((n) => n.data.node.kind === 'file').length;
  return (
    <div
      className="tree"
      ref={box}
      onWheel={(e) => {
        setGlide(false);
        setView((v) => {
          const k = Math.min(2.5, Math.max(0.3, v.k * (e.deltaY < 0 ? 1.1 : 0.9)));
          return { ...v, k };
        });
      }}
      onPointerDown={(e) => {
        setGlide(false);
        drag.current = { x: e.clientX - view.x, y: e.clientY - view.y };
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (d) setView((v) => ({ ...v, x: e.clientX - d.x, y: e.clientY - d.y }));
      }} // (read the drag now: the update runs later, maybe after you let go, when drag.current is already null)
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
      onLostPointerCapture={() => (drag.current = null)}
    >
      <svg width="100%" height="100%">
        <g
          className={glide ? 'glide' : ''}
          style={{ transform: `translate(${view.x}px, ${view.y - minY * view.k + 40}px) scale(${view.k})` }}
        >
          {layout
            .links()
            .filter((l) => l.source.data.node.id !== PINROOT)
            .map((l) => (
              <path
                key={l.target.data.node.id}
                className={`tlink ${entering(l.target.data.node.id) ? 'enter' : ''}`}
                d={`M${l.source.y},${l.source.x} C${(l.source.y! + l.target.y!) / 2},${l.source.x} ${(l.source.y! + l.target.y!) / 2},${l.target.x} ${l.target.y},${l.target.x}`}
                stroke={colorOf(l.target.data.node)}
              />
            ))}
          {nodes.map((n) => {
            const g = n.data.node;
            const isDir = g.kind === 'dir';
            const ghost = ghosts.byId.has(g.id);
            const nKids =
              (idx.children.get(g.id) ?? []).filter((c) => !keep || keep.has(c)).length +
              (ghosts.kids.get(g.id)?.length ?? 0);
            const isNew = entering(g.id) && n.parent && n.parent.data.node.id !== PINROOT;
            return (
              <g
                key={g.id}
                className={`tnode ${hl === g.id ? 'hl' : ''} ${!isDir && explored?.has(g.id) ? 'explored' : ''} ${ghost ? 'ghost' : ''}`}
                style={{ transform: `translate(${n.y}px,${n.x}px)` }}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => {
                  setHl(undefined);
                  if (isDir) {
                    if (!forced || capped) toggle(g.id);
                  } else if (ghost) say('That file was removed in this change, so there is nothing to open.');
                  else onOpenFile(g.id);
                }}
              >
                <g
                  className={`tin ${isNew ? 'enter' : ''}`}
                  style={
                    isNew
                      ? {
                          ['--dx' as string]: `${n.parent!.y! - n.y!}px`,
                          ['--dy' as string]: `${n.parent!.x! - n.x!}px`,
                        }
                      : undefined
                  }
                >
                  {isDir &&
                    progress &&
                    explored &&
                    (() => {
                      // folder ring: how much of it you've explored
                      const { done, total } = dirProgress(progress, explored, g.id);
                      if (!total || !done) return null;
                      const R = 16,
                        C = 2 * Math.PI * R,
                        full = done === total;
                      return (
                        <circle
                          className={`ring ${full ? 'full' : ''}`}
                          r={R}
                          fill="none"
                          strokeDasharray={`${(C * done) / total} ${C}`}
                          transform="rotate(-90)"
                        >
                          <title>{`${done} of ${total} files explored`}</title>
                        </circle>
                      );
                    })()}
                  {!isDir && explored?.has(g.id) && <circle className="seen" r={11} fill="none" />}
                  {chg.on && !isDir && chg.files.has(g.id) && (
                    <circle className={`chg-ring ${chg.files.get(g.id)}`} r={13} fill="none">
                      <title>
                        {chg.files.get(g.id) === 'added'
                          ? 'new in this change'
                          : chg.files.get(g.id) === 'renamed'
                            ? 'renamed in this change'
                            : 'edited in this change'}
                      </title>
                    </circle>
                  )}
                  <circle r={isDir ? 11 : 7.5} fill={ghost ? 'none' : colorOf(g)} />
                  {ghost && (
                    <title>{isDir ? 'this folder was removed in this change' : 'removed in this change'}</title>
                  )}
                  {chg.on && isDir && !ghost && chg.folders.has(g.id) && (
                    <circle className="chg-dot" r={4} cx={12} cy={-12}>
                      <title>something in here changed</title>
                    </circle>
                  )}
                  {isDir && (
                    <text className="glyph" textAnchor="middle" dy="3.5">
                      {effOpen.has(g.id) ? '–' : '+'}
                    </text>
                  )}
                  <text x={isDir ? 18 : 14} dy="5" className={isDir ? 'dirname' : 'fname'}>
                    {label(g, n)}
                    {isDir && !effOpen.has(g.id) && nKids ? ` (${nKids})` : ''}
                  </text>
                  {isDir &&
                    !ghost &&
                    onOpenFolder && ( // hover a folder: open it (all its files as small boxes) in Relations
                      <g
                        className="tgo"
                        transform={`translate(${18 + (label(g, n).length + (!effOpen.has(g.id) && nKids ? String(nKids).length + 3 : 0)) * 7.4 + 18},0)`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenFolder(g.id);
                        }}
                      >
                        <title>Open this folder in Relations</title>
                        <circle r={10} />
                        <text textAnchor="middle" dy="4">
                          ↗
                        </text>
                      </g>
                    )}
                  {isDir &&
                    !ghost &&
                    g.id !== rootId && ( // hover a folder: pin it (the tree then shows only pinned folders)
                      <g
                        className={`tgo tpin ${adding && pins.includes(g.id) ? 'on' : ''}`}
                        transform={`translate(${18 + (label(g, n).length + (!effOpen.has(g.id) && nKids ? String(nKids).length + 3 : 0)) * 7.4 + (onOpenFolder ? 44 : 18)},0)`}
                        onClick={(e) => {
                          e.stopPropagation();
                          pin(g.id);
                        }}
                      >
                        <title>{pins.includes(g.id) ? 'Pinned' : 'Pin this folder'}</title>
                        <circle r={10} />
                        <text textAnchor="middle" dy="4">
                          📌
                        </text>
                      </g>
                    )}
                </g>
              </g>
            );
          })}
        </g>
      </svg>
      <div className="tbar" onPointerDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}>
        {pins.length > 0 && (
          <button className="tb-btn" title="Back" aria-label="Back" onClick={back}>
            ←
          </button>
        )}
        {pins.length > 0 && (
          <button className="tb-chip" title="The whole project" onClick={() => commitPins([])}>
            🌳 All
          </button>
        )}
        {pins.map((p) => (
          <span key={p} className="tb-chip on" title={p.replace(/^dir:/, '')}>
            <span className="tb-name">{p.replace(/^dir:/, '')}</span>
            <button aria-label="Unpin" title="Unpin" onClick={() => unpin(p)}>
              ✕
            </button>
          </span>
        ))}
        {pins.length > 0 && !adding && pins.length < MAX_PINS && (
          <button
            className="tb-btn"
            title="Pin another folder"
            aria-label="Add a folder"
            onClick={() => setAdding(true)}
          >
            ＋
          </button>
        )}
        {adding && (
          <>
            <button
              className="tb-btn on"
              title="Show the pinned folders"
              onClick={() => {
                setAdding(false);
                wantFit.current = pins[0];
              }}
            >
              ✓ Done
            </button>
            <small className="tb-note">Hover a folder and click 📌</small>
          </>
        )}
        <span className="tb-levels" role="group" aria-label="Levels">
          <span className="tb-lab">Level</span>
          {LEVELS.map((n) => (
            <button
              key={n}
              className={`tb-btn ${level === n ? 'on' : ''}`}
              title={`Open ${n} level${n === 1 ? '' : 's'}`}
              onClick={() => openLevels(n)}
            >
              {n}
            </button>
          ))}
          <button
            className={`tb-btn ${level === 'all' ? 'on' : ''}`}
            title="Open everything"
            onClick={() => openLevels('all')}
          >
            All
          </button>
        </span>
        {note && (
          <small className="tb-note" role="status">
            {note}
          </small>
        )}
      </div>
      {keep && forced && (
        <div className="count">
          {shown} file{shown === 1 ? '' : 's'} match your filters
          {capped ? ` · first ${MAX_AUTO_OPEN} folders opened` : ''}
        </div>
      )}
      <div className="tzoom" onPointerDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}>
        <button title="Zoom in" aria-label="Zoom in" onClick={() => zoomBy(1.25)}>
          +
        </button>
        <button title="Zoom out" aria-label="Zoom out" onClick={() => zoomBy(0.8)}>
          −
        </button>
      </div>
      <CenterButton onClick={center} />
    </div>
  );
}
