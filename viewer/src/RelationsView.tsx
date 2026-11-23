import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ColorModeContext } from './colormode';
import {
  ReactFlow, Background, Controls, useNodesState, useEdgesState, useReactFlow, ReactFlowProvider,
  type Node, type Edge,
} from '@xyflow/react';
import { FileCard, type CardData } from './FileCard';
import { colorOf, type Index } from './data';
import { tidyLayout } from './layout';
import { CodeDrawer, type CodeInfo } from './CodeDrawer';

export interface Focus { id: string; sym?: string; nonce: number }
interface TrailStop { id: string; sym?: string }              // a file you visited (and the symbol you clicked to get there)
const TRAIL_MAX = 30;
const nodeTypes = { file: FileCard };
const W = 390, GAP_X = 130;
/** Camera animation length; none when the system asks for reduced motion. */
const moveMs = (ms = 550) => (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : ms);

function Inner({ idx, focus, onStart, onExplore }: { idx: Index; focus?: Focus; onStart?: () => void; onExplore?: (fileId: string) => void }) {
  const [nodes, setNodes, onNodesChange] = useNodesState<Node<CardData>>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const nodesRef = useRef(nodes); nodesRef.current = nodes;
  const edgesRef = useRef(edges); edgesRef.current = edges;
  const [tidying, setTidying] = useState(false);
  const [code, setCode] = useState<CodeInfo>();                // what the code drawer shows (undefined = closed)
  const [trail, setTrail] = useState<{ stops: TrailStop[]; index: number }>({ stops: [], index: -1 });
  const exploreRef = useRef(onExplore); exploreRef.current = onExplore;
  const colorMode = useContext(ColorModeContext);
  // which box/arrow is highlighted: `active` after you click a row (stays), `peek` while you hover one (brief)
  const [active, setActive] = useState<{ box: string; edge?: string }>();
  const [peek, setPeek] = useState<{ box: string; edge?: string }>();
  const [barOpen, setBarOpen] = useState(() => { try { return localStorage.getItem('bar') !== '0'; } catch { return true; } });
  const toggleBar = () => setBarOpen(o => { try { localStorage.setItem('bar', o ? '0' : '1'); } catch { /* storage unavailable */ } return !o; });
  // colour mode changed: recolour the arrows in place (boxes recolour themselves); never rebuild the canvas
  useEffect(() => {
    setEdges(es => es.map(e => (e.id.includes(':head->') ? e : { ...e, style: { ...e.style, stroke: colorOf(idx.byId.get(e.target)!) } })));
  }, [colorMode]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Remember a step of your path (like browser history: going back and then somewhere new drops the old forward steps). */
  const record = useCallback((stop: TrailStop) => setTrail(t => {
    const cur = t.stops[t.index];
    if (cur && cur.id === stop.id && cur.sym === stop.sym) return t;
    const stops = [...t.stops.slice(0, t.index + 1), stop].slice(-TRAIL_MAX);
    return { stops, index: stops.length - 1 };
  }), []);
  const colY = useRef(new Map<number, number>());
  const colYLeft = useRef(new Map<number, number>());
  const openRef = useRef<CardData['onOpen']>(() => {});
  const fitTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const rf = useReactFlow();

  /**
   * Move the camera to a box (and its parent, if that still fits comfortably) instead of zooming out to everything:
   * the new box stays readable. Falls back to the box alone when parent + box would need a tiny zoom.
   */
  const glideTo = useCallback((id: string, parentId?: string) => {
    const find = (i?: string) => (i ? nodesRef.current.find(n => n.id === i) : undefined);
    const node = find(id);
    if (!node) return;
    const box = (n: Node<CardData>) => ({ x: n.position.x, y: n.position.y, w: n.measured?.width ?? W, h: n.measured?.height ?? 320 });
    const view = document.querySelector('.react-flow')?.getBoundingClientRect();
    const vw = view?.width ?? 1200, vh = view?.height ?? 800;
    const fit = (bs: ReturnType<typeof box>[]) => {
      const x1 = Math.min(...bs.map(b => b.x)), y1 = Math.min(...bs.map(b => b.y));
      const x2 = Math.max(...bs.map(b => b.x + b.w)), y2 = Math.max(...bs.map(b => b.y + b.h));
      return { cx: (x1 + x2) / 2, cy: (y1 + y2) / 2, zoom: Math.min(1, vw / ((x2 - x1) * 1.15), vh / ((y2 - y1) * 1.15)) };
    };
    const parent = find(parentId);
    let t = parent ? fit([box(parent), box(node)]) : fit([box(node)]);
    if (parent && t.zoom < 0.7) t = fit([box(node)]);                         // parent + box would be too small to read: just the box
    rf.setCenter(t.cx, t.cy, { zoom: Math.max(t.zoom, 0.45), duration: moveMs() });
  }, [rf]);

  /** After boxes open: one new box -> glide to it; several at once ("open all") -> show them all. Debounced so a burst counts as one. */
  const burst = useRef<{ n: number; last?: string; parent?: string }>({ n: 0 });
  const settleCamera = useCallback((id: string, parentId?: string) => {
    burst.current = { n: burst.current.n + 1, last: id, parent: parentId };
    clearTimeout(fitTimer.current);
    fitTimer.current = setTimeout(() => {
      const b = burst.current; burst.current = { n: 0 };
      if (b.n > 1) rf.fitView({ duration: moveMs(), padding: 0.2, maxZoom: 1 });
      else if (b.last) glideTo(b.last, b.parent);
    }, 150);
  }, [rf, glideTo]);

  /** Add an arrow that draws itself in (the `draw` class is removed again so it settles into its normal dashed look). */
  const addArrow = useCallback((e: Edge) => {
    setEdges(es => es.some(x => x.id === e.id) ? es : [...es, { ...e, className: 'draw' }]);
    setTimeout(() => setEdges(es => es.map(x => (x.id === e.id ? { ...x, className: undefined } : x))), 900);
  }, [setEdges]);

  /** You clicked a row: its box gets the halo, its arrow lights up, and the camera follows if the box is off-screen. */
  const highlight = useCallback((boxId: string, edge: string | undefined, parentId?: string) => {
    nodesRef.current = nodesRef.current.map(n => (n.selected === (n.id === boxId) ? n : { ...n, selected: n.id === boxId }));
    setNodes(nodesRef.current);
    setActive({ box: boxId, edge });
    setTimeout(() => {
      const el = document.querySelector(`.react-flow__node[data-id="${boxId}"]`)?.getBoundingClientRect();
      const view = document.querySelector('.react-flow')?.getBoundingClientRect();
      if (!el || !view) return;
      const fully = el.left >= view.left && el.right <= view.right && el.top >= view.top + 50 && el.bottom <= view.bottom;
      if (!fully && el.width < view.width) glideTo(boxId, parentId);
    }, 60);
  }, [setNodes, glideTo]);

  /** Mark one box as the current one (yellow halo) and bring it into view. */
  const focusBox = useCallback((id: string) => {
    nodesRef.current = nodesRef.current.map(n => ({ ...n, selected: n.id === id }));
    setNodes(nodesRef.current);
    setActive({ box: id });
    glideTo(id);
  }, [setNodes, glideTo]);

  /** Remove one box (and the arrows touching it). */
  const closeBox = useCallback((id: string) => {
    nodesRef.current = nodesRef.current.filter(n => n.id !== id);
    setNodes(ns => ns.filter(n => n.id !== id));
    setEdges(es => es.filter(e => e.source !== id && e.target !== id));
    setActive(a => (a?.box === id ? undefined : a)); setPeek(undefined);
  }, [setNodes, setEdges]);

  /** Arrange the open boxes left to right along their arrows, without overlaps, sliding them into place. */
  const tidy = useCallback(() => {
    const ns = nodesRef.current;
    if (!ns.length) return;
    const GAP_Y = 40, heightOf = (n: Node<CardData>) => n.measured?.height ?? n.height ?? 320;
    const pos = tidyLayout(ns.map(n => ({ id: n.id, height: heightOf(n) })), edgesRef.current.map(e => ({ source: e.source, target: e.target })),
      { colWidth: W, gapX: GAP_X, gapY: GAP_Y, maxColHeight: 1100 });
    const moved = ns.map(n => ({ ...n, position: pos.get(n.id) ?? n.position }));
    nodesRef.current = moved;
    setTidying(true);                                   // turns on the slide animation (see styles.css)
    setNodes(moved);
    // boxes opened later should continue below the tidy columns instead of on top of them
    colY.current.clear(); colYLeft.current.clear();
    for (const n of moved) for (const m of [colY.current, colYLeft.current])
      m.set(n.position.x, Math.max(m.get(n.position.x) ?? -Infinity, n.position.y + heightOf(n) + GAP_Y));
    clearTimeout(fitTimer.current);
    fitTimer.current = setTimeout(() => rf.fitView({ duration: moveMs(500), padding: 0.2, maxZoom: 1 }), 80);
    setTimeout(() => setTidying(false), 800);
  }, [rf, setNodes]);

  /**
   * Make room: boxes in the same column must not overlap. Heights are only known once a box has rendered (and they change when
   * you open a section), so this runs after any size change and pushes lower boxes down just enough. Boxes you dragged elsewhere
   * (a different x) are left alone.
   */
  const untangle = useCallback(() => {
    const GAP_Y = 40, cols = new Map<number, Node<CardData>[]>();
    for (const n of nodesRef.current) (cols.get(n.position.x) ?? cols.set(n.position.x, []).get(n.position.x)!).push(n);
    const moved = new Map<string, number>();
    for (const col of cols.values()) {
      col.sort((a, b) => a.position.y - b.position.y);
      let bottom = -Infinity;
      for (const n of col) {
        const h = n.measured?.height;
        if (h === undefined) { bottom = -Infinity; continue; }          // not rendered yet: will run again when it is
        let y = n.position.y;
        if (y < bottom + GAP_Y) { y = bottom + GAP_Y; moved.set(n.id, y); }
        bottom = y + h;
      }
    }
    if (!moved.size) return;
    const next = nodesRef.current.map(n => (moved.has(n.id) ? { ...n, position: { x: n.position.x, y: moved.get(n.id)! } } : n));
    nodesRef.current = next;
    setTidying(true); setNodes(next);
    for (const n of next) for (const m of [colY.current, colYLeft.current])
      m.set(n.position.x, Math.max(m.get(n.position.x) ?? -Infinity, n.position.y + (n.measured?.height ?? 320) + GAP_Y));
    setTimeout(() => setTidying(false), 700);
  }, [setNodes]);
  const untangleTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const handleNodesChange = useCallback((changes: Parameters<typeof onNodesChange>[0]) => {
    onNodesChange(changes);
    if (changes.getByType('dimensions').length) { clearTimeout(untangleTimer.current); untangleTimer.current = setTimeout(untangle, 120); }
  }, [onNodesChange, untangle]);

  /** Remove every box and arrow. */
  const clearAll = useCallback(() => {
    nodesRef.current = []; colY.current.clear(); colYLeft.current.clear();
    setNodes([]); setEdges([]); setCode(undefined); setTrail({ stops: [], index: -1 }); setActive(undefined); setPeek(undefined);
  }, [setNodes, setEdges]);

  /** Open a file that imports `targetId` in the column to the LEFT of it, with an arrow into the target. */
  const openImporter = useCallback((importerId: string, targetId: string) => {
    const target = nodesRef.current.find(n => n.id === targetId);
    if (!target) return;
    if (!nodesRef.current.some(n => n.id === importerId)) {
      const x = target.position.x - W - GAP_X;
      const y = Math.max(colYLeft.current.get(x) ?? -Infinity, target.position.y);
      const rows = (idx.imports.get(importerId)?.length ?? 0) + (idx.uses.get(importerId)?.length ?? 0);
      colYLeft.current.set(x, y + 190 + Math.min(rows, 14) * 30 + 40);
      const nn: Node<CardData> = { id: importerId, type: 'file', position: { x, y }, data: { idx, fileId: importerId, onOpen: openRef.current, onOpenImporter: openImporter, onClose: closeBox, onCode: setCode, onPeek: setPeek } };
      nodesRef.current = [...nodesRef.current.map(n => (n.selected ? { ...n, selected: false } : n)), { ...nn, selected: true }];
      setNodes(nodesRef.current);
      exploreRef.current?.(importerId);
    }
    addArrow({
      id: `${importerId}:head->${targetId}`, source: importerId, sourceHandle: 's:head', target: targetId, targetHandle: 't:file',
      animated: false, style: { stroke: '#a855f7', strokeWidth: 2.5 },
    });
    record({ id: importerId });
    settleCamera(importerId, targetId);
  }, [idx, setNodes, addArrow, record, settleCamera]);

  /** Open file `id` as a box; if `from` is given, draw an edge from that row handle to `symbol` (or the box header). */
  const open = useCallback((id: string, from?: { fileId: string; handle: string; symbol?: string; quiet?: boolean; heuristic?: boolean }, highlightSym?: string) => {
    const exists = nodesRef.current.find(n => n.id === id);
    if (!exists) {
      const parent = from && nodesRef.current.find(n => n.id === from.fileId);
      const baseX = parent ? parent.position.x + W + GAP_X : 0;
      let x = baseX;
      let y = 0;
      if (parent) {
        // stack children in a column under the parent; wrap to a new column when it gets too tall
        for (;;) {
          y = Math.max(colY.current.get(x) ?? -Infinity, parent.position.y);
          if (y - parent.position.y <= 900) break;
          x += W + GAP_X;
        }
      }
      const rows = (idx.imports.get(id)?.length ?? 0) + (idx.uses.get(id)?.length ?? 0);
      colY.current.set(x, y + 190 + Math.min(rows, 14) * 30 + 40);
      const pos = { x, y };
      const data: CardData = { idx, fileId: id, onOpen: open, onOpenImporter: openImporter, onClose: closeBox, onCode: setCode, onPeek: setPeek, highlightSym };
      const nn: Node<CardData> = { id, type: 'file', position: pos, data };
      nodesRef.current = [...nodesRef.current.map(n => (n.selected ? { ...n, selected: false } : n)), { ...nn, selected: true }];
      setNodes(nodesRef.current);                                          // the newest box is where you are: it gets the halo
      exploreRef.current?.(id);
      settleCamera(id, from?.fileId);
    }
    if (from) {
      const target = idx.byId.get(id)!;
      addArrow({
        id: `${from.fileId}:${from.handle}->${id}`, source: from.fileId, sourceHandle: from.handle,
        target: id, targetHandle: from.symbol ? `t:${from.symbol}` : 't:file',
        animated: false, style: { stroke: colorOf(target), strokeWidth: 2.5, strokeDasharray: from.heuristic ? '8 6' : undefined },
      });
      if (!from.quiet) {                                                    // "open all" opens many at once: not a step of your path
        record({ id, sym: from.symbol });
        highlight(id, `${from.fileId}:${from.handle}->${id}`, from.fileId);
      }
    }
  }, [idx, setNodes, addArrow, record, settleCamera, highlight]);

  openRef.current = open;

  /** Step to a stop of the trail: reopen its box if you closed it, mark it, and glide the camera there. */
  const goTo = useCallback((i: number) => {
    setTrail(t => ({ ...t, index: Math.min(Math.max(i, 0), t.stops.length - 1) }));
    const stop = trail.stops[i];
    if (!stop) return;
    if (!nodesRef.current.some(n => n.id === stop.id)) openRef.current(stop.id, undefined, stop.sym);
    setTimeout(() => focusBox(stop.id), nodesRef.current.some(n => n.id === stop.id) ? 0 : 200);
  }, [trail.stops, focusBox]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (!e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
      e.preventDefault(); goTo(trail.index + (e.key === 'ArrowLeft' ? -1 : 1));
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [goTo, trail.index]);
  useEffect(() => { document.querySelector('.trail .stop.cur')?.scrollIntoView({ inline: 'nearest', block: 'nearest' }); }, [trail.index, trail.stops.length]);

  // Re-root when a different file is picked from the tree.
  useEffect(() => {
    if (!focus) return;
    setNodes([]); setEdges([]); nodesRef.current = []; colY.current.clear(); colYLeft.current.clear();
    setTrail({ stops: [{ id: focus.id, sym: focus.sym }], index: 0 });
    open(focus.id, undefined, focus.sym);
    if (focus.sym) // searched for a symbol: zoom to its row instead of fitting the whole (possibly tall) box
      setTimeout(() => {
        const el = document.querySelector('.row.flash');
        if (!el) return;
        const r = el.getBoundingClientRect();
        const p = rf.screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
        rf.setCenter(p.x, p.y, { zoom: 1, duration: moveMs(400) });
      }, 500);
    if (new URLSearchParams(location.search).get('expand')) setTimeout(() => [...document.querySelectorAll<HTMLButtonElement>('.open-all')].find(b => b.textContent === 'open all')?.click(), 300);
  }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps

  // what's drawn: a hovered row lights up its box and arrow; a clicked row keeps its arrow bright and quiets the others
  const shownNodes = useMemo(() => (peek ? nodes.map(n => (n.id === peek.box ? { ...n, className: 'peek' } : n)) : nodes), [nodes, peek]);
  const shownEdges = useMemo(() => edges.map(e => {
    if (e.id === active?.edge || e.id === peek?.edge) return { ...e, style: { ...e.style, strokeWidth: 4.5, opacity: 1 } };
    if (active?.edge) return { ...e, style: { ...e.style, opacity: 0.22 } };
    return e;
  }), [edges, active, peek]);

  if (!focus || nodes.length === 0) return (
    <div className="msg"><span className="big">{focus ? '✨' : '👈'}</span>
      <b>{focus ? 'All clear!' : 'Nothing open yet.'}</b><br />
      Pick a file in the 🌳 Tree tab, or press <b>/</b> to search, and its connections will appear here.
      {onStart && <><br /><button className="tool" style={{ marginTop: 14 }} onClick={onStart}>🏠 Not sure where to start?</button></>}</div>
  );
  return (
    <>
      <ReactFlow nodes={shownNodes} edges={shownEdges} nodeTypes={nodeTypes} className={tidying ? 'tidying' : ''}
        elementsSelectable={false}                                              // the halo is ours (the box you are on); the library must not also select the box you clicked in
        onPaneClick={() => { setActive(undefined); nodesRef.current = nodesRef.current.map(n => (n.selected ? { ...n, selected: false } : n)); setNodes(nodesRef.current); }}
        defaultEdgeOptions={{ interactionWidth: 0, focusable: false }}   // arrows aren't clickable: their invisible hit area must not cover box headers
        onNodesChange={handleNodesChange} onEdgesChange={onEdgesChange} fitView minZoom={0.2} proOptions={{ hideAttribution: true }}>
        <Background gap={24} />
        <Controls showInteractive={false} />
      </ReactFlow>
      {code && <CodeDrawer idx={idx} info={code} onClose={() => setCode(undefined)} />}
      <div className="canvas-bar">
        <button className="tool tiny fold" onClick={toggleBar} title={barOpen ? 'Hide the toolbar and trail' : 'Show the toolbar and trail'} aria-expanded={barOpen}>{barOpen ? '⌃' : '⌄'}</button>
        {barOpen && <>
      <div className="canvas-tools">
        <button className="tool tidy" onClick={tidy} title="Line the boxes up neatly, left to right along their arrows">✨ Tidy up</button>
        <button className="tool clear-all" onClick={clearAll} title="Close every box and start fresh">🧹 Clear all</button>
      </div>
      <div className="trail" aria-label="Your path">
        <button className="tool tiny" disabled={trail.index <= 0} onClick={() => goTo(trail.index - 1)} title="Back (Alt+←)">‹</button>
        <button className="tool tiny" disabled={trail.index >= trail.stops.length - 1} onClick={() => goTo(trail.index + 1)} title="Forward (Alt+→)">›</button>
        <div className="stops">
          {trail.stops.map((st, i) => {
            const f = idx.byId.get(st.id);
            return (
              <span key={`${i}:${st.id}:${st.sym ?? ''}`} className="stop-wrap">
                {i > 0 && <span className="sep">›</span>}
                <button className={`stop ${i === trail.index ? 'cur' : ''}`} onClick={() => goTo(i)} title={f?.path}>
                  {st.sym ?? f?.name}{st.sym && <small>{f?.name}</small>}
                </button>
              </span>
            );
          })}
        </div>
      </div>
        </>}
      </div>
    </>
  );
}

export function RelationsView(p: { idx: Index; focus?: Focus; onStart?: () => void; onExplore?: (fileId: string) => void }) {
  return <div className="flow"><ReactFlowProvider><Inner {...p} /></ReactFlowProvider></div>;
}
