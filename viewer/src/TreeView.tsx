import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { hierarchy, tree } from 'd3-hierarchy';
import { colorOf, type GNode, type Index } from './data';
import { FiltersContext, type Filters } from './filters';
import { dirProgress, type Progress } from './progress';

interface T { node: GNode; kids: T[] }
export interface Reveal { id: string; nonce: number }

/** Which nodes survive the current filters? Folders survive only if something below them does (when filtering). */
function keepSet(idx: Index, f: Filters): Set<string> | undefined {
  const filtering = f.hideLangs.length > 0 || f.treeText.trim() !== '';
  if (!filtering) return undefined;
  const text = f.treeText.trim().toLowerCase();
  const keep = new Set<string>();
  const rec = (id: string): boolean => {
    const n = idx.byId.get(id)!;
    if (n.kind === 'file') {
      const ok = !f.hideLangs.includes(n.lang ?? 'other') && (!text || (n.path ?? '').toLowerCase().includes(text));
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

export function TreeView({ idx, onOpenFile, reveal, explored, progress }: { idx: Index; onOpenFile: (id: string) => void; reveal?: Reveal; explored?: ReadonlySet<string>; progress?: Progress }) {
  const rootId = 'dir:.';
  const f = useContext(FiltersContext);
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
  const effOpen = useMemo(() => (keep ? new Set([...keep].filter(id => id.startsWith('dir:'))) : open), [keep, open]);

  const layout = useMemo(() => {
    const h = hierarchy(build(idx, rootId, effOpen, keep), d => d.kids);
    tree<T>().nodeSize([36, 250])(h);
    return h;
  }, [idx, effOpen, keep]);

  const nodes = layout.descendants();
  const seenIds = useRef<Set<string> | null>(null);                       // null on the very first render: nothing animates in then
  const entering = (id: string) => seenIds.current !== null && !seenIds.current.has(id);
  useEffect(() => { seenIds.current = new Set(nodes.map(n => n.data.node.id)); });
  const minY = Math.min(...nodes.map(n => n.x!));
  const maxY = Math.max(...nodes.map(n => n.x!));
  const fitted = useRef(false);
  if (!fitted.current) { // first render: scale so the whole tree is visible
    fitted.current = true;
    const k = Math.min(1, Math.max(0.55, (window.innerHeight - 140) / (maxY - minY + 40)));
    if (k < view.k) setTimeout(() => setView(v => ({ ...v, k })), 0);
  }
  const toggle = (id: string) => setOpen(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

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
      onWheel={e => setView(v => { const k = Math.min(2.5, Math.max(0.3, v.k * (e.deltaY < 0 ? 1.1 : 0.9))); return { ...v, k }; })}
      onPointerDown={e => { drag.current = { x: e.clientX - view.x, y: e.clientY - view.y }; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); }}
      onPointerMove={e => drag.current && setView(v => ({ ...v, x: e.clientX - drag.current!.x, y: e.clientY - drag.current!.y }))}
      onPointerUp={() => (drag.current = null)}>
      <svg width="100%" height="100%">
        <g transform={`translate(${view.x},${view.y - minY * view.k + 40}) scale(${view.k})`}>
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
                onClick={() => { setHl(undefined); isDir ? !keep && toggle(g.id) : onOpenFile(g.id); }}>
                <g className={`tin ${isNew ? 'enter' : ''}`} style={isNew ? { ['--dx' as string]: `${n.parent!.y! - n.y!}px`, ['--dy' as string]: `${n.parent!.x! - n.x!}px` } : undefined}>
                {isDir && progress && explored && (() => {                   // folder ring: how much of it you've explored
                  const { done, total } = dirProgress(progress, explored, g.id);
                  if (!total || !done) return null;
                  const R = 16, C = 2 * Math.PI * R, full = done === total;
                  return <circle className={`ring ${full ? 'full' : ''}`} r={R} fill="none" strokeDasharray={`${(C * done) / total} ${C}`} transform="rotate(-90)"><title>{`${done} of ${total} files explored`}</title></circle>;
                })()}
                {!isDir && explored?.has(g.id) && <circle className="seen" r={11} fill="none" />}
                <circle r={isDir ? 11 : 7.5} fill={colorOf(g)} />
                {isDir && <text className="glyph" textAnchor="middle" dy="3.5">{effOpen.has(g.id) ? '–' : '+'}</text>}
                <text x={isDir ? 18 : 14} dy="5" className={isDir ? 'dirname' : 'fname'}>
                  {g.name}{isDir && !effOpen.has(g.id) && nKids ? ` (${nKids})` : ''}
                </text>
                </g>
              </g>
            );
          })}
        </g>
      </svg>
      {keep && <div className="count">{shown} file{shown === 1 ? '' : 's'} match your filters</div>}
      <div className="hint">Drag to move · scroll to zoom · click a folder to open it · click a file to see what it connects to</div>
    </div>
  );
}
