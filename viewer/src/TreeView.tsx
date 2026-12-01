import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { hierarchy, tree } from 'd3-hierarchy';
import { colorOf, type GNode, type Index } from './data';
import { FiltersContext, type Filters } from './filters';
import { dirProgress, type Progress } from './progress';
import { CenterButton } from './CenterButton';
import { ChangesContext } from './changes';
import { isTestPath } from '../../src/shared/query.js';

interface T { node: GNode; kids: T[] }
export interface Reveal { id: string; nonce: number }
const FIT_MIN = 0.45;      // never shrink the tree below this to fit it (text stays readable); then we centre on the folder you clicked instead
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
      const ok = !f.hideLangs.includes(n.lang ?? 'other') && (f.showTests || !isTestPath(n.path ?? '')) && (!text || (n.path ?? '').toLowerCase().includes(text));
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

function build(idx: Index, id: string, open: Set<string>, keep?: Set<string>): T {
  const node = idx.byId.get(id)!;
  const kids = node.kind === 'dir' && open.has(id)
    ? (idx.children.get(id) ?? []).filter(c => !keep || keep.has(c)).map(c => build(idx, c, open, keep)).sort((a, b) =>
        (a.node.kind === 'dir' ? 0 : 1) - (b.node.kind === 'dir' ? 0 : 1) || a.node.name.localeCompare(b.node.name))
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

export function TreeView({ idx, onOpenFile, onOpenFolder, reveal, explored, progress }: { idx: Index; onOpenFile: (id: string) => void; onOpenFolder?: (id: string) => void; reveal?: Reveal; explored?: ReadonlySet<string>; progress?: Progress }) {
  const rootId = 'dir:.';
  const f = useContext(FiltersContext);
  const chg = useContext(ChangesContext);                          // 🔀 Changes: new / edited files are coloured, folders holding a change get a dot
  const [open, setOpen] = useState<Set<string>>(() => {
    const s = new Set<string>([rootId]);
    for (const n of idx.g.nodes) if (n.kind === 'dir' && (n.path ?? '').split('/').length <= 1 && n.path) s.add(n.id);
    return s;
  });
  const [view, setView] = useState({ x: 40, y: 0, k: 1 });
  const [hl, setHl] = useState<string>();
  const drag = useRef<{ x: number; y: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);

  const keep = useMemo(() => keepSet(idx, f), [idx, f]);
  // while a filter is active, expand every surviving folder so matches are visible without clicking around
  const forced = f.hideLangs.length > 0 || f.treeText.trim() !== '';          // a real search: every matching folder opens by itself; hiding tests only prunes
  const effOpen = useMemo(() => (keep && forced ? new Set([...keep].filter(id => id.startsWith('dir:'))) : open), [keep, forced, open]);

  const layout = useMemo(() => {
    const h = hierarchy(build(idx, rootId, effOpen, keep), d => d.kids);
    tree<T>().nodeSize([36, 250])(h);
    return h;
  }, [idx, effOpen, keep]);

  const nodes = layout.descendants();
  const seenIds = useRef<Set<string> | null>(null);                       // null on the very first render: nothing animates in then
  const enterIds = useRef<Set<string>>(new Set());                        // nodes that just appeared; they keep their "enter" class (so re-renders, e.g. the refit glide, don't cancel the animation)
  if (seenIds.current !== null) {
    const fresh = nodes.map(n => n.data.node.id).filter(id => !seenIds.current!.has(id));
    if (fresh.length) enterIds.current = new Set(fresh);
  }
  const entering = (id: string) => enterIds.current.has(id);
  useEffect(() => { seenIds.current = new Set(nodes.map(n => n.data.node.id)); });
  const minY = Math.min(...nodes.map(n => n.x!));
  const maxY = Math.max(...nodes.map(n => n.x!));
  /** Where the camera should be so the whole tree is on screen and centred; if that would be too small, centre on `focusId` at a readable size. */
  const fitView = (focusId?: string) => {
    if (!box.current) return;
    const { clientWidth: W, clientHeight: H } = box.current;
    const contentW = Math.max(...nodes.map(n => n.y!)) + 200;          // deepest column + room for its name
    const contentH = maxY - minY;
    const kFit = Math.min(1, (H - 140) / (contentH + 40), (W - 80) / contentW);
    const focus = focusId ? nodes.find(n => n.data.node.id === focusId) : undefined;
    const x = Math.max(24, (W - contentW * Math.max(kFit, FIT_MIN)) / 2);
    if (kFit >= FIT_MIN || !focus) {
      const k = Math.max(kFit, FIT_MIN);
      return { k, x, y: (H - contentH * k) / 2 - 40 };                 // (the drawing adds 40px below the top edge)
    }
    return { k: FIT_MIN, x, y: H / 2 - 40 + minY * FIT_MIN - focus.x! * FIT_MIN };
  };

  // first paint: scale the whole tree to fit AND centre it in the window (it used to sit against the top-left corner)
  const fitted = useRef(false);
  useLayoutEffect(() => {
    if (fitted.current || !box.current) return;
    fitted.current = true;
    const v = fitView(); if (!v) return;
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
    const v = fitView(id); if (!v) return;
    if (!reducedMotion()) { setGlide(true); clearTimeout(glideTimer.current); glideTimer.current = setTimeout(() => setGlide(false), 650); }
    setView(v);
  }, [layout]); // eslint-disable-line react-hooks/exhaustive-deps
  const center = () => {                                                // the compass button: everything back on screen, centred
    const v = fitView(); if (!v) return;
    if (!reducedMotion()) { setGlide(true); clearTimeout(glideTimer.current); glideTimer.current = setTimeout(() => setGlide(false), 650); }
    setView({ ...v, k: Math.max(0.55, v.k) });
  };
  const toggle = (id: string) => { wantFit.current = id; setOpen(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; }); };

  // "reveal" from the search box: expand ancestors, highlight, then pan to it once the layout has updated
  useEffect(() => { if (reveal) { setOpen(s => new Set([...s, ...ancestors(reveal.id)])); setHl(reveal.id); } }, [reveal]);
  useEffect(() => {
    if (!reveal || !box.current) return;
    const n = nodes.find(x => x.data.node.id === reveal.id);
    if (!n) return;
    const { clientWidth: w, clientHeight: h } = box.current;
    setView(v => ({ k: v.k, x: w * 0.35 - n.y! * v.k, y: h / 2 - 40 + minY * v.k - n.x! * v.k }));
  }, [reveal, layout]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = nodes.filter(n => n.data.node.kind === 'file').length;
  return (
    <div className="tree" ref={box}
      onWheel={e => { setGlide(false); setView(v => { const k = Math.min(2.5, Math.max(0.3, v.k * (e.deltaY < 0 ? 1.1 : 0.9))); return { ...v, k }; }); }}
      onPointerDown={e => { setGlide(false); drag.current = { x: e.clientX - view.x, y: e.clientY - view.y }; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); }}
      onPointerMove={e => { const d = drag.current; if (d) setView(v => ({ ...v, x: e.clientX - d.x, y: e.clientY - d.y })); }}   // (read the drag now: the update runs later, maybe after you let go, when drag.current is already null)
      onPointerUp={() => (drag.current = null)} onPointerCancel={() => (drag.current = null)} onLostPointerCapture={() => (drag.current = null)}>
      <svg width="100%" height="100%">
        <g className={glide ? 'glide' : ''} style={{ transform: `translate(${view.x}px, ${view.y - minY * view.k + 40}px) scale(${view.k})` }}>
          {layout.links().map(l => (
            <path key={l.target.data.node.id} className={`tlink ${entering(l.target.data.node.id) ? 'enter' : ''}`}
              d={`M${l.source.y},${l.source.x} C${(l.source.y! + l.target.y!) / 2},${l.source.x} ${(l.source.y! + l.target.y!) / 2},${l.target.x} ${l.target.y},${l.target.x}`}
              stroke={colorOf(l.target.data.node)} />
          ))}
          {nodes.map(n => {
            const g = n.data.node;
            const isDir = g.kind === 'dir';
            const nKids = (idx.children.get(g.id) ?? []).filter(c => !keep || keep.has(c)).length;
            const isNew = entering(g.id) && n.parent;
            return (
              <g key={g.id} className={`tnode ${hl === g.id ? 'hl' : ''} ${!isDir && explored?.has(g.id) ? 'explored' : ''}`} style={{ transform: `translate(${n.y}px,${n.x}px)` }}
                onPointerDown={e => e.stopPropagation()}
                onClick={() => { setHl(undefined); isDir ? !forced && toggle(g.id) : onOpenFile(g.id); }}>
                <g className={`tin ${isNew ? 'enter' : ''}`} style={isNew ? { ['--dx' as string]: `${n.parent!.y! - n.y!}px`, ['--dy' as string]: `${n.parent!.x! - n.x!}px` } : undefined}>
                {isDir && progress && explored && (() => {                   // folder ring: how much of it you've explored
                  const { done, total } = dirProgress(progress, explored, g.id);
                  if (!total || !done) return null;
                  const R = 16, C = 2 * Math.PI * R, full = done === total;
                  return <circle className={`ring ${full ? 'full' : ''}`} r={R} fill="none" strokeDasharray={`${(C * done) / total} ${C}`} transform="rotate(-90)"><title>{`${done} of ${total} files explored`}</title></circle>;
                })()}
                {!isDir && explored?.has(g.id) && <circle className="seen" r={11} fill="none" />}
                {chg.on && !isDir && chg.files.has(g.id) && <circle className={`chg-ring ${chg.files.get(g.id)}`} r={13} fill="none"><title>{chg.files.get(g.id) === 'added' ? 'new in this change' : chg.files.get(g.id) === 'renamed' ? 'renamed in this change' : 'edited in this change'}</title></circle>}
                <circle r={isDir ? 11 : 7.5} fill={colorOf(g)} />
                {chg.on && isDir && chg.folders.has(g.id) && <circle className="chg-dot" r={4} cx={12} cy={-12}><title>something in here changed</title></circle>}
                {isDir && <text className="glyph" textAnchor="middle" dy="3.5">{effOpen.has(g.id) ? '–' : '+'}</text>}
                <text x={isDir ? 18 : 14} dy="5" className={isDir ? 'dirname' : 'fname'}>
                  {g.name}{isDir && !effOpen.has(g.id) && nKids ? ` (${nKids})` : ''}
                </text>
                {isDir && onOpenFolder && (                                  // hover a folder: open it (all its files as small boxes) in Relations
                  <g className="tgo" transform={`translate(${18 + (g.name.length + (!effOpen.has(g.id) && nKids ? String(nKids).length + 3 : 0)) * 7.4 + 18},0)`}
                    onClick={e => { e.stopPropagation(); onOpenFolder(g.id); }}>
                    <title>Open this folder in Relations</title>
                    <circle r={10} /><text textAnchor="middle" dy="4">↗</text>
                  </g>
                )}
                </g>
              </g>
            );
          })}
        </g>
      </svg>
      {keep && forced && <div className="count">{shown} file{shown === 1 ? '' : 's'} match your filters</div>}
      <CenterButton onClick={center} />
    </div>
  );
}
