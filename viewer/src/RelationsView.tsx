import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { getGlobal, setGlobal } from './state';
import {
  ReactFlow,
  Background,
  Controls,
  useNodesState,
  useEdgesState,
  useReactFlow,
  ReactFlowProvider,
  MarkerType,
  type Node,
  type Edge,
  type Viewport,
} from '@xyflow/react';
import { FileCard, type CardData } from './FileCard';
import { colorOf, type Index } from './data';
import { tidyLayout } from './layout';
import { buildRows, type Row } from './rows';
import { FiltersContext } from './filters';
import { BackIcon, UndoIcon } from './icons';
import { CodeDrawer, type CodeInfo } from './CodeDrawer';
import { useCodeTabs } from './codetabs';
import { FolderNode, MiniNode, PillContext, type FolderData, type PillState } from './FolderNodes';
import { blastRadius, pathBetween } from '../../src/shared/query.js';
import { parseTraceAsk, queryIndex, type ImpactAsk } from './ask';
import { ErrorPanel } from './ErrorPage';
import { exampleTrace, looksLikeTrace } from '../../src/shared/trace.js';
import type { SavedCanvas } from '../../src/shared/canvas.js';
import { CenterButton } from './CenterButton';
import { layoutBlast, layoutPath, layoutTrace, withoutTestHits } from './impact';
import { ImpactContext, ImpactHead, ImpactNode, type ImpactNodeData, type ImpactState } from './ImpactNodes';
import { Radar } from './Radar';
import {
  allSubDirs,
  directFiles,
  fileGraph,
  folderStats,
  layoutFolders,
  miniId,
  mostConnected,
  representative,
  subDirs,
  type Expanded,
} from './folders';

export interface Focus {
  id: string;
  sym?: string;
  nonce: number;
}
/** A question typed in the search box, to be shown on the Impact page. */
export type TypedAsk = { nonce: number; ask: ImpactAsk };
interface TrailStop {
  id: string;
  sym?: string;
} // a file you visited (and the symbol you clicked to get there)
const TRAIL_MAX = 30,
  UNDO_MAX = 30;
const EXPAND_CAP = 12; // "open all" / "visualize all" opens this many new boxes without asking
/** What Undo goes back to: the boxes, arrows and path as they were just before a change. */
interface Snap {
  nodes: Node<CardData>[];
  edges: Edge[];
  trail: { stops: TrailStop[]; index: number };
}
type Page = 'map' | 'files' | 'impact' | 'error'; // Map: folder panels with small file boxes. Files: the full boxes you opened. (Two pages, so the two kinds of box never overlap.)
/** A whole canvas, kept while you look at another tab (keyed by the focus it belongs to): boxes, arrows, path, undo steps, the page and a camera for each page. */
export interface CanvasSnap extends Snap {
  undo: Snap[];
  view?: Viewport;
  page?: Page;
  views?: Partial<Record<Page, Viewport>>;
  impacts?: ImpactAsk[];
  impactIdx?: number;
  impact?: ImpactAsk;
  before?: Page;
}
const STORE_MAX = 8;
const MAX_IMPACTS = 3; // Impact questions kept open at once (one tab each); a fourth replaces the oldest
const sameAsk = (a: ImpactAsk, b: ImpactAsk) => a.kind === b.kind && JSON.stringify(a) === JSON.stringify(b);
let keptError = ''; // the pasted error stays while you move between files and tabs (it is not tied to one file)
const nodeTypes = { file: FileCard, folder: FolderNode, mini: MiniNode, impact: ImpactNode, ilabel: ImpactHead };
const FILES_CAP = 150; // a folder panel shows this many file boxes (the most connected ones) until you ask for the rest
const ALL_REACH_CAP = 600; // 🔭 stops following files at this many (then it asks)
const ALL_CAP = 300; // "open all folders" asks first when it would add more file boxes than this
const folderData = (n: Node<CardData>) => n.data as unknown as FolderData;
const W = 390,
  GAP_X = 130;
/** Camera animation length; none when the system asks for reduced motion. */
const moveMs = (ms = 550) =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : ms;

function Inner({
  idx,
  focus,
  onStart,
  onExplore,
  store,
  onBack,
  onTree,
  canBack,
  typed,
  onTyped,
  onPersist,
  restore,
}: {
  typed?: TypedAsk;
  onTyped?: () => void;
  onPersist?: (c: SavedCanvas | null) => void;
  restore?: { nonce: number; data: SavedCanvas };
  idx: Index;
  focus?: Focus;
  onStart?: () => void;
  onExplore?: (fileId: string) => void;
  store?: { current: Map<number, CanvasSnap> };
  onBack?: () => void;
  onTree?: () => void;
  canBack?: boolean;
}) {
  const [nodes, setNodes, onNodesChange] = useNodesState<Node<CardData>>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const edgesRef = useRef(edges);
  edgesRef.current = edges;
  const [tidying, setTidying] = useState(false);
  const { code, setCode } = useCodeTabs(); // the active code tab (the files open there are kept by the app, so they survive a change of tab)
  const [trail, setTrail] = useState<{ stops: TrailStop[]; index: number }>({ stops: [], index: -1 });
  const trailRef = useRef(trail);
  trailRef.current = trail;
  const undoStack = useRef<Snap[]>([]);
  const [undoDepth, setUndoDepth] = useState(0);
  const lastSnap = useRef(0);
  /** Call just BEFORE changing the canvas. A burst of changes in one go ("open all") counts as a single undo step. */
  const pushUndo = useCallback(() => {
    const now = Date.now();
    if (now - lastSnap.current < 150) return;
    lastSnap.current = now;
    undoStack.current = [
      ...undoStack.current,
      { nodes: nodesRef.current, edges: edgesRef.current, trail: trailRef.current },
    ].slice(-UNDO_MAX);
    setUndoDepth(undoStack.current.length);
  }, []);
  const blastRef = useRef<(id: string) => void>(() => {});
  const onBlastS = useCallback((id: string) => blastRef.current(id), []); // 💥 on a row (stable, so boxes need no rebuilding)
  const cbs = useRef<Record<string, unknown>>({}); // the current click handlers (boxes brought back from a snapshot get these, not their old ones)
  const vpRef = useRef<Viewport | undefined>(undefined); // where the camera is
  const viewOnMount = useRef<Viewport | undefined>(undefined); // camera to start with when a saved canvas comes back (else: fit everything)
  const rooted = useRef<Focus | undefined>(undefined); // which focus the canvas on screen belongs to
  /** Boxes and arrows from a snapshot, made safe to show now: current handlers, only files that still exist, arrows in today's colours. */
  const revive = useCallback(
    (ns: Node<CardData>[], es: Edge[]) => {
      const nodes = ns
        .filter((n) => idx.byId.has(n.id.replace(/^mini:/, '')))
        .map((n) => ({ ...n, data: { ...n.data, ...cbs.current, idx } as CardData }));
      const ids = new Set(nodes.map((n) => n.id));
      const edges = es
        .filter((e) => ids.has(e.source) && ids.has(e.target))
        .map((e) => {
          const t =
            e.id.includes(':head->') || !idx.byId.get(e.target)
              ? e
              : { ...e, style: { ...e.style, stroke: colorOf(idx.byId.get(e.target)!) } };
          return t.className ? { ...t, className: undefined } : t;
        });
      return { nodes, edges };
    },
    [idx],
  );
  /** ↻ Sync brought newer data: boxes already open show it now (and boxes whose file is gone close). */
  const prevIdx = useRef(idx);
  useEffect(() => {
    if (prevIdx.current === idx) return;
    prevIdx.current = idx;
    const gone = (id: string) => id.startsWith('file:') && !idx.byId.has(id);
    setNodes((ns) =>
      ns
        .filter((n) => !gone(n.id))
        .map((n) => ('idx' in (n.data as object) ? { ...n, data: { ...n.data, idx } as CardData } : n)),
    );
    setEdges((es) => es.filter((e) => !gone(e.source) && !gone(e.target)));
  }, [idx, setNodes, setEdges]);
  const exploreRef = useRef(onExplore);
  exploreRef.current = onExplore;
  const filters = useContext(FiltersContext);
  const filtersRef = useRef(filters);
  filtersRef.current = filters;
  const [ask, setAsk] = useState<{ items: { from: string; r: Row }[]; files: number; autoTidy: boolean }>(); // "that's a lot of boxes: open all or the 12 most used?"
  const [askDir, setAskDir] = useState<{ dirId: string; dirs: string[]; next: string[]; total: number }>(); // "open all folders" would add a lot of file boxes
  const [hoverFile, setHoverFile] = useState<string>(); // folder view: the file box under the mouse ...
  const [pinned, setPinned] = useState<string>(); // ... or the one you clicked (its arrows stay until you click empty canvas)
  const folderCb = useRef<{
    toggle: (d: string) => void;
    openAll: (d: string) => void;
    showAll: (d: string) => void;
    openFiles: (d: string) => void;
    pick: (f: string) => void;
  }>({ toggle() {}, openAll() {}, showAll() {}, openFiles() {}, pick() {} });
  const onToggleS = useCallback((d: string) => folderCb.current.toggle(d), []);
  const onOpenAllS = useCallback((d: string) => folderCb.current.openAll(d), []);
  const onShowAllS = useCallback((d: string) => folderCb.current.showAll(d), []);
  const onPickS = useCallback((f: string) => folderCb.current.pick(f), []);
  const onOpenFilesS = useCallback((d: string) => folderCb.current.openFiles(d), []);
  /** Sweeping the mouse from one file box to the next must not blink the arrows off and on: leaving waits a moment for the next box to be entered. */
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hoverFileS = useCallback((id?: string) => {
    clearTimeout(hoverTimer.current);
    if (id) setHoverFile(id);
    else hoverTimer.current = setTimeout(() => setHoverFile(undefined), 90);
  }, []);
  const folderCbs = useMemo(
    () => ({
      onToggle: onToggleS,
      onOpenAll: onOpenAllS,
      onShowAll: onShowAllS,
      onOpenFiles: onOpenFilesS,
      onHover: hoverFileS,
      onPick: onPickS,
    }),
    [onToggleS, onOpenAllS, onShowAllS, onOpenFilesS, onPickS],
  );
  const [page, setPage] = useState<Page>('files');
  const pageRef = useRef<Page>('files');
  pageRef.current = page;
  const vps = useRef<Partial<Record<Page, Viewport>>>({}); // the camera of each page
  const [askFiles, setAskFiles] = useState<{ dirId: string; ids: string[] }>();
  const [tabs, setTabs] = useState<ImpactAsk[]>([]); // the Impact page can hold up to MAX_IMPACTS questions, one tab each
  const [tabIdx, setTabIdx] = useState(0);
  const impact: ImpactAsk | undefined = tabs[tabIdx]; // the one on show: "what breaks if I change X" / "how does A reach B"
  const tabsRef = useRef({ tabs, tabIdx });
  tabsRef.current = { tabs, tabIdx };
  const askLabel = (a: ImpactAsk) =>
    a.kind === 'blast'
      ? (idx.byId.get(a.target)?.name ?? a.target)
      : a.kind === 'path'
        ? `${idx.byId.get(a.from)?.name ?? a.from} → ${idx.byId.get(a.to)?.name ?? a.to}`
        : 'error';
  const impactRef = useRef<ImpactAsk | undefined>(undefined);
  impactRef.current = impact;
  const [errText, setErrTextState] = useState(keptError); // the Error page: the pasted trace ...
  const setErrText = useCallback((t: string) => {
    keptError = t;
    setErrTextState(t);
  }, []);
  const errResult = useMemo(() => (errText ? parseTraceAsk(idx, errText) : undefined), [errText, idx]); // ... and what was understood of it
  const errAsk = errResult?.options[0]?.ask;
  const [expandedLayers, setExpandedLayers] = useState<ReadonlySet<number>>(new Set());
  const [hoverImpact, setHoverImpact] = useState<string>();
  const [radar, setRadar] = useState<{ name: string; blips: number }>(); // the few seconds of fun before the blast radius shows
  const impactNodesRef = useRef<Node<CardData>[]>([]); // the Impact page's boxes (for fitting the camera)
  const prevPage = useRef<Page>('files'); // where ← goes back to from the Impact page     // "open files" on a folder with more than a handful
  // which box/arrow is highlighted: `active` after you click a row (stays), `peek` while you hover one (brief)
  const [active, setActive] = useState<{ box: string; edge?: string }>();
  const [peek, setPeek] = useState<{ box: string; edge?: string }>();
  const [line, setLine] = useState<{ edge: string; a: string; b: string }>(); // a line you clicked: it and the two boxes it joins stay lit
  useEffect(() => {
    if (line && !edges.some((e) => e.id === line.edge)) setLine(undefined); // the line went away (a box was closed, the canvas cleared)
  }, [edges, line]);
  const [barOpen, setBarOpen] = useState(() => getGlobal('bar') !== false);
  const toggleBar = () =>
    setBarOpen((o) => {
      setGlobal({ bar: !o });
      return !o;
    });
  /** Remember a step of your path (like browser history: going back and then somewhere new drops the old forward steps). */
  const record = useCallback(
    (stop: TrailStop) =>
      setTrail((t) => {
        const cur = t.stops[t.index];
        if (cur && cur.id === stop.id && cur.sym === stop.sym) return t;
        const stops = [...t.stops.slice(0, t.index + 1), stop].slice(-TRAIL_MAX);
        return { stops, index: stops.length - 1 };
      }),
    [],
  );
  const colY = useRef(new Map<number, number>());
  const colYLeft = useRef(new Map<number, number>());
  const openRef = useRef<CardData['onOpen']>(() => {});
  const expandRef = useRef<(id: string) => void>(() => {});
  const expandStable = useCallback((id: string) => expandRef.current(id), []); // what boxes call for "open all" (always the latest version)
  const fitTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const rf = useReactFlow();

  /**
   * Move the camera to a box (and its parent, if that still fits comfortably) instead of zooming out to everything:
   * the new box stays readable. Falls back to the box alone when parent + box would need a tiny zoom.
   */
  const glideTo = useCallback(
    (id: string, parentId?: string) => {
      const find = (i?: string) => (i ? nodesRef.current.find((n) => n.id === i) : undefined);
      const node = find(id);
      if (!node) return;
      const box = (n: Node<CardData>) => ({
        x: n.position.x,
        y: n.position.y,
        w: n.measured?.width ?? W,
        h: n.measured?.height ?? 320,
      });
      const view = document.querySelector('.react-flow')?.getBoundingClientRect();
      const vw = view?.width ?? 1200,
        vh = view?.height ?? 800;
      const fit = (bs: ReturnType<typeof box>[]) => {
        const x1 = Math.min(...bs.map((b) => b.x)),
          y1 = Math.min(...bs.map((b) => b.y));
        const x2 = Math.max(...bs.map((b) => b.x + b.w)),
          y2 = Math.max(...bs.map((b) => b.y + b.h));
        return {
          cx: (x1 + x2) / 2,
          cy: (y1 + y2) / 2,
          zoom: Math.min(1, vw / ((x2 - x1) * 1.15), vh / ((y2 - y1) * 1.15)),
        };
      };
      const parent = find(parentId);
      let t = parent ? fit([box(parent), box(node)]) : fit([box(node)]);
      if (parent && t.zoom < 0.7) t = fit([box(node)]); // parent + box would be too small to read: just the box
      rf.setCenter(t.cx, t.cy, { zoom: Math.max(t.zoom, 0.45), duration: moveMs() });
    },
    [rf],
  );

  /** After boxes open: one new box -> glide to it; several at once ("open all") -> show them all. Debounced so a burst counts as one. */
  const burst = useRef<{ n: number; last?: string; parent?: string }>({ n: 0 });
  const settleCamera = useCallback(
    (id: string, parentId?: string) => {
      burst.current = { n: burst.current.n + 1, last: id, parent: parentId };
      clearTimeout(fitTimer.current);
      fitTimer.current = setTimeout(() => {
        const b = burst.current;
        burst.current = { n: 0 };
        if (b.n > 1) rf.fitView({ duration: moveMs(), padding: 0.2, maxZoom: 1 });
        else if (b.last) glideTo(b.last, b.parent);
      }, 150);
    },
    [rf, glideTo],
  );

  /** Add an arrow that draws itself in (the `draw` class is removed again so it settles into its normal dashed look). */
  const addArrow = useCallback(
    (e: Edge) => {
      setEdges((es) => (es.some((x) => x.id === e.id) ? es : [...es, { ...e, className: 'draw' }]));
      setTimeout(() => setEdges((es) => es.map((x) => (x.id === e.id ? { ...x, className: undefined } : x))), 900);
    },
    [setEdges],
  );

  /** You clicked a row: its box gets the halo, its arrow lights up, and the camera follows if the box is off-screen. */
  const highlight = useCallback(
    (boxId: string, edge: string | undefined, parentId?: string) => {
      nodesRef.current = nodesRef.current.map((n) =>
        n.selected === (n.id === boxId) ? n : { ...n, selected: n.id === boxId },
      );
      setNodes(nodesRef.current);
      setActive({ box: boxId, edge });
      setLine(undefined); // clicking a row takes over from a clicked line
      setTimeout(() => {
        const el = document.querySelector(`.react-flow__node[data-id="${boxId}"]`)?.getBoundingClientRect();
        const view = document.querySelector('.react-flow')?.getBoundingClientRect();
        if (!el || !view) return;
        const fully =
          el.left >= view.left && el.right <= view.right && el.top >= view.top + 50 && el.bottom <= view.bottom;
        if (!fully && el.width < view.width) glideTo(boxId, parentId);
      }, 60);
    },
    [setNodes, glideTo],
  );

  /** Mark one box as the current one (yellow halo) and bring it into view. */
  const focusBox = useCallback(
    (id: string) => {
      nodesRef.current = nodesRef.current.map((n) => ({ ...n, selected: n.id === id }));
      setNodes(nodesRef.current);
      setActive({ box: id });
      setLine(undefined);
      glideTo(id);
    },
    [setNodes, glideTo],
  );

  /** Remove one box (and the arrows touching it). */
  const closeBox = useCallback(
    (id: string) => {
      pushUndo();
      nodesRef.current = nodesRef.current.filter((n) => n.id !== id);
      setNodes((ns) => ns.filter((n) => n.id !== id));
      setEdges((es) => es.filter((e) => e.source !== id && e.target !== id));
      setActive((a) => (a?.box === id ? undefined : a));
      setPeek(undefined);
    },
    [setNodes, setEdges, pushUndo],
  );

  /** Arrange the open boxes left to right along their arrows, without overlaps, sliding them into place. */
  const fitBelowBarRef =
    useRef<(ids?: string[], ms?: number, list?: Node<CardData>[], shrink?: number) => void>(undefined);
  const tidy = useCallback(
    (joinUndo = false) => {
      const ns = nodesRef.current.filter((n) => n.type === 'file'); // folder panels and mini boxes keep their own grid
      if (!ns.length) return;
      if (!joinUndo) pushUndo(); // ("visualize all" tidies as part of its own undo step)
      const GAP_Y = 40,
        heightOf = (n: Node<CardData>) => n.measured?.height ?? n.height ?? 320;
      const pos = tidyLayout(
        ns.map((n) => ({ id: n.id, height: heightOf(n) })),
        edgesRef.current.map((e) => ({ source: e.source, target: e.target })),
        { colWidth: W, gapX: GAP_X, gapY: GAP_Y, maxColHeight: 1100 },
      );
      const moved = nodesRef.current.map((n) =>
        n.type === 'file' ? { ...n, position: pos.get(n.id) ?? n.position } : n,
      );
      nodesRef.current = moved;
      setTidying(true); // turns on the slide animation (see styles.css)
      setNodes(moved);
      // boxes opened later should continue below the tidy columns instead of on top of them
      colY.current.clear();
      colYLeft.current.clear();
      for (const n of moved)
        if (n.type === 'file')
          for (const m of [colY.current, colYLeft.current])
            m.set(n.position.x, Math.max(m.get(n.position.x) ?? -Infinity, n.position.y + heightOf(n) + GAP_Y));
      clearTimeout(fitTimer.current);
      // everything centred, a touch zoomed out, and clear of the top bar and the action strip
      fitTimer.current = setTimeout(
        () =>
          fitBelowBarRef.current?.(
            nodesRef.current.filter((n) => n.type === 'file').map((n) => n.id),
            500,
            undefined,
            0.92,
          ),
        80,
      );
      setTimeout(() => setTidying(false), 800);
    },
    [rf, setNodes, pushUndo],
  );

  /**
   * Make room: boxes in the same column must not overlap. Heights are only known once a box has rendered (and they change when
   * you open a section), so this runs after any size change and pushes lower boxes down just enough. Boxes you dragged elsewhere
   * (a different x) are left alone.
   */
  const untangle = useCallback(() => {
    const GAP_Y = 40,
      cols = new Map<number, Node<CardData>[]>();
    for (const n of nodesRef.current)
      if (n.type === 'file') (cols.get(n.position.x) ?? cols.set(n.position.x, []).get(n.position.x)!).push(n);
    const moved = new Map<string, number>();
    for (const col of cols.values()) {
      col.sort((a, b) => a.position.y - b.position.y);
      let bottom = -Infinity;
      for (const n of col) {
        const h = n.measured?.height;
        if (h === undefined) {
          bottom = -Infinity;
          continue;
        } // not rendered yet: will run again when it is
        let y = n.position.y;
        if (y < bottom + GAP_Y) {
          y = bottom + GAP_Y;
          moved.set(n.id, y);
        }
        bottom = y + h;
      }
    }
    if (!moved.size) return;
    const next = nodesRef.current.map((n) =>
      moved.has(n.id) ? { ...n, position: { x: n.position.x, y: moved.get(n.id)! } } : n,
    );
    nodesRef.current = next;
    setTidying(true);
    setNodes(next);
    for (const n of next)
      if (n.type === 'file')
        for (const m of [colY.current, colYLeft.current])
          m.set(
            n.position.x,
            Math.max(m.get(n.position.x) ?? -Infinity, n.position.y + (n.measured?.height ?? 320) + GAP_Y),
          );
    setTimeout(() => setTidying(false), 700);
  }, [setNodes]);
  const untangleTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const handleNodesChange = useCallback(
    (changes: Parameters<typeof onNodesChange>[0]) => {
      onNodesChange(changes);
      if (changes.getByType('dimensions').length) {
        clearTimeout(untangleTimer.current);
        untangleTimer.current = setTimeout(untangle, 120);
      }
    },
    [onNodesChange, untangle],
  );

  /** Boxes opened from now on continue below whatever is on the canvas. */
  const rebuildCols = useCallback((ns: Node<CardData>[]) => {
    colY.current.clear();
    colYLeft.current.clear();
    for (const n of ns)
      if (n.type === 'file')
        for (const m of [colY.current, colYLeft.current])
          m.set(
            n.position.x,
            Math.max(m.get(n.position.x) ?? -Infinity, n.position.y + (n.measured?.height ?? 320) + 40),
          );
  }, []);

  /** Remove every box and arrow. */
  const clearAll = useCallback(() => {
    if (nodesRef.current.length) pushUndo();
    nodesRef.current = [];
    colY.current.clear();
    colYLeft.current.clear();
    viewOnMount.current = undefined;
    setNodes([]);
    setEdges([]);
    setCode(undefined);
    setTrail({ stops: [], index: -1 });
    setActive(undefined);
    setPeek(undefined);
    setAsk(undefined);
    setAskDir(undefined);
    setAskFiles(undefined);
    setHoverFile(undefined);
    setPinned(undefined);
  }, [setNodes, setEdges, pushUndo]);

  /** Undo: put the boxes, arrows and path back as they were before your last change (a drag, opening, closing, tidy, clear all). */
  const undo = useCallback(() => {
    const s = undoStack.current[undoStack.current.length - 1];
    if (!s) return;
    undoStack.current = undoStack.current.slice(0, -1);
    setUndoDepth(undoStack.current.length);
    lastSnap.current = 0;
    const r = revive(s.nodes, s.edges);
    nodesRef.current = r.nodes;
    viewOnMount.current = undefined;
    setTidying(true); // boxes slide back instead of jumping
    setNodes(r.nodes);
    setEdges(r.edges);
    setTrail(s.trail);
    setActive(undefined);
    setPeek(undefined);
    rebuildCols(r.nodes);
    setTimeout(() => setTidying(false), 700);
  }, [setNodes, setEdges, revive, rebuildCols]);

  /** Open a file that imports `targetId` in the column to the LEFT of it, with an arrow into the target. */
  const openImporter = useCallback(
    (importerId: string, targetId: string) => {
      const target = nodesRef.current.find((n) => n.id === targetId);
      if (!target) return;
      if (
        !nodesRef.current.some((n) => n.id === importerId) ||
        !edgesRef.current.some((e) => e.id === `${importerId}:head->${targetId}`)
      )
        pushUndo();
      if (!nodesRef.current.some((n) => n.id === importerId)) {
        const x = target.position.x - W - GAP_X;
        const y = Math.max(colYLeft.current.get(x) ?? -Infinity, target.position.y);
        const rows = (idx.imports.get(importerId)?.length ?? 0) + (idx.uses.get(importerId)?.length ?? 0);
        colYLeft.current.set(x, y + 190 + Math.min(rows, 14) * 30 + 40);
        const nn: Node<CardData> = {
          id: importerId,
          type: 'file',
          position: { x, y },
          data: {
            idx,
            fileId: importerId,
            onOpen: openRef.current,
            onOpenImporter: openImporter,
            onClose: closeBox,
            onExpand: expandStable,
            onCode: setCode,
            onPeek: setPeek,
            onBlast: onBlastS,
          },
        };
        nodesRef.current = [
          ...nodesRef.current.map((n) => (n.selected ? { ...n, selected: false } : n)),
          { ...nn, selected: true },
        ];
        setNodes(nodesRef.current);
        exploreRef.current?.(importerId);
      }
      addArrow({
        id: `${importerId}:head->${targetId}`,
        source: importerId,
        sourceHandle: 's:head',
        target: targetId,
        targetHandle: 't:file',
        animated: false,
        style: { stroke: '#a855f7', strokeWidth: 2.5 },
      });
      record({ id: importerId });
      settleCamera(importerId, targetId);
    },
    [idx, setNodes, addArrow, record, settleCamera, pushUndo],
  );

  /** Open file `id` as a box; if `from` is given, draw an edge from that row handle to `symbol` (or the box header). */
  const open = useCallback(
    (
      id: string,
      from?: { fileId: string; handle: string; symbol?: string; quiet?: boolean; heuristic?: boolean },
      highlightSym?: string,
      place?: { x: number; y: number },
    ) => {
      const exists = nodesRef.current.find((n) => n.id === id);
      if (!exists || (from && !edgesRef.current.some((e) => e.id === `${from.fileId}:${from.handle}->${id}`)))
        pushUndo();
      if (!exists) {
        const parent = from && nodesRef.current.find((n) => n.id === from.fileId);
        const baseX = parent ? parent.position.x + W + GAP_X : 0;
        let x = place ? place.x : baseX;
        let y = place ? place.y : parent ? 0 : Math.max(colY.current.get(x) ?? 0, 0);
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
        const data: CardData = {
          idx,
          fileId: id,
          onOpen: open,
          onOpenImporter: openImporter,
          onClose: closeBox,
          onExpand: expandStable,
          onCode: setCode,
          onPeek: setPeek,
          onBlast: onBlastS,
          highlightSym,
        };
        const nn: Node<CardData> = { id, type: 'file', position: pos, data };
        nodesRef.current = [
          ...nodesRef.current.map((n) => (n.selected ? { ...n, selected: false } : n)),
          { ...nn, selected: true },
        ];
        setNodes(nodesRef.current); // the newest box is where you are: it gets the halo
        exploreRef.current?.(id);
        settleCamera(id, from?.fileId);
      }
      if (from) {
        const target = idx.byId.get(id)!;
        addArrow({
          id: `${from.fileId}:${from.handle}->${id}`,
          source: from.fileId,
          sourceHandle: from.handle,
          target: id,
          targetHandle: from.symbol ? `t:${from.symbol}` : 't:file',
          animated: false,
          style: { stroke: colorOf(target), strokeWidth: 2.5, strokeDasharray: from.heuristic ? '8 6' : undefined },
        });
        if (!from.quiet) {
          // "open all" opens many at once: not a step of your path
          record({ id, sym: from.symbol });
          highlight(id, `${from.fileId}:${from.handle}->${id}`, from.fileId);
        }
      }
    },
    [idx, setNodes, addArrow, record, settleCamera, highlight, pushUndo],
  );

  openRef.current = open;
  cbs.current = {
    onOpen: open,
    onOpenImporter: openImporter,
    onClose: closeBox,
    onExpand: expandStable,
    onCode: setCode,
    onPeek: setPeek,
    onBlast: onBlastS,
    ...folderCbs,
  };

  // ---------- folders: a folder (or the whole project) as panels of small file boxes ----------
  const rootOf = () => nodesRef.current.find((n) => n.type === 'folder' && folderData(n).isRoot)?.id;
  const expandedNow = (): Map<string, string[] | undefined> =>
    new Map(
      nodesRef.current
        .filter((n) => n.type === 'folder' && folderData(n).expanded)
        .map((n) => [n.id, folderData(n).limitIds]),
    );
  /** A folder with very many files shows the most connected ones first, and offers the rest. */
  const defaultLimit = useCallback(
    (dirId: string) => {
      const f = directFiles(idx, dirId);
      return f.length > FILES_CAP ? mostConnected(idx, f, FILES_CAP) : undefined;
    },
    [idx],
  );
  const makeFolderNodes = useCallback(
    (rootId: string, expanded: Expanded): Node<CardData>[] => {
      const g = fileGraph(idx);
      return layoutFolders(idx, rootId, expanded).map((it) => {
        const common = { position: { x: it.x, y: it.y }, style: { width: it.w, height: it.h }, selectable: false };
        if (it.kind === 'mini') {
          const f = idx.byId.get(it.fileId!)!;
          const tip = `${f.path}\nuses ${g.deps.get(f.id)?.size ?? 0} files · used by ${g.rdeps.get(f.id)?.size ?? 0}\nClick to open it`;
          return {
            id: it.id,
            type: 'mini',
            zIndex: 2,
            ...common,
            data: { fileId: f.id, label: f.name, color: colorOf(f), tip, ...folderCbs },
          };
        }
        const d = idx.byId.get(it.dirId!)!,
          st = folderStats(idx, d.id),
          shown = expanded.get(d.id);
        const all = directFiles(idx, d.id).length;
        return {
          id: it.id,
          type: 'folder',
          zIndex: 0,
          draggable: false,
          ...common,
          data: {
            dirId: d.id,
            name: d.id === rootId && d.id === 'dir:.' ? idx.g.root : d.name,
            expanded: it.kind === 'panel',
            isRoot: d.id === rootId,
            hasSubdirs: subDirs(idx, d.id).length > 0,
            allOpen:
              it.kind === 'panel' &&
              allSubDirs(idx, d.id).length > 0 &&
              allSubDirs(idx, d.id).every((x) => expanded.has(x)),
            directCount: all,
            files: st.files,
            usesOutside: st.usesOutside,
            usedByOutside: st.usedByOutside,
            hidden: it.kind === 'panel' && shown ? all - shown.length : 0,
            limitIds: shown,
            ...folderCbs,
          },
        };
      }) as unknown as Node<CardData>[];
    },
    [idx, folderCbs],
  );
  /** Draw the folder panels for these open folders (file boxes you opened are left where they are). */
  const applyFolders = useCallback(
    (rootId: string, expanded: Expanded) => {
      nodesRef.current = [...makeFolderNodes(rootId, expanded), ...nodesRef.current.filter((n) => n.type === 'file')];
      setNodes(nodesRef.current);
    },
    [makeFolderNodes, setNodes],
  );
  const startFolder = useCallback(
    (dirId: string) => applyFolders(dirId, new Map([[dirId, defaultLimit(dirId)]])),
    [applyFolders, defaultLimit],
  );

  /**
   * Camera for the folder view: fit these boxes (default: everything on the Map) on screen, leaving room under the top bar and beside the
   * vertical action strip, so nothing ends up hidden behind the buttons. (Worked out from the sizes we gave the boxes; no need to wait for measuring.)
   */
  const fitBelowBar = useCallback(
    (ids?: string[], ms = 450, list?: Node<CardData>[], shrink = 1, extraTop = 0) => {
      const ns =
        list ?? nodesRef.current.filter((n) => (ids ? ids.includes(n.id) : n.type === 'folder' || n.type === 'mini'));
      const view = document.querySelector('.react-flow')?.getBoundingClientRect();
      if (!ns.length || !view) return;
      const w = (n: Node<CardData>) =>
          Number((n.style as { width?: number } | undefined)?.width ?? n.measured?.width ?? 0),
        h = (n: Node<CardData>) =>
          Number((n.style as { height?: number } | undefined)?.height ?? n.measured?.height ?? 0);
      const x1 = Math.min(...ns.map((n) => n.position.x)),
        y1 = Math.min(...ns.map((n) => n.position.y));
      const bw = Math.max(...ns.map((n) => n.position.x + w(n))) - x1,
        bh = Math.max(...ns.map((n) => n.position.y + h(n))) - y1;
      const left = 76,
        top = 84 + extraTop,
        pad = 28; // the action strip is on the left; the bar on top
      // the round buttons (a column at the right, a row along the bottom) must not hide boxes either, unless they are folded away
      const dock = document.querySelector('main.dock-off') ? 0 : 1;
      const aw = view.width - left - pad - dock * 64,
        ah = view.height - top - pad - dock * 40;
      const zoom = Math.min(1, Math.max(0.2, Math.min(aw / bw, ah / bh) * shrink));
      rf.setViewport(
        { x: left + (aw - bw * zoom) / 2 - x1 * zoom, y: top + (ah - bh * zoom) / 2 - y1 * zoom, zoom },
        { duration: moveMs(ms) },
      );
    },
    [rf],
  );
  fitBelowBarRef.current = fitBelowBar;
  const toggleDir = useCallback(
    (dirId: string) => {
      const root = rootOf();
      if (!root) return;
      pushUndo();
      const ex = expandedNow();
      if (ex.has(dirId)) {
        for (const k of [...ex.keys()])
          if (k === dirId || k.startsWith(dirId === 'dir:.' ? 'dir:' : `${dirId}/`)) ex.delete(k); // closing a folder closes what was open inside it
      } else ex.set(dirId, defaultLimit(dirId));
      applyFolders(root, ex);
      if (ex.has(dirId)) setTimeout(() => fitBelowBar([dirId]), 60);
    },
    [applyFolders, defaultLimit, pushUndo, rf],
  ); // eslint-disable-line react-hooks/exhaustive-deps
  const openFolders = useCallback(
    (dirId: string, dirs: string[]) => {
      const root = rootOf();
      if (!root) return;
      pushUndo();
      setAskDir(undefined);
      const ex = expandedNow();
      for (const d of dirs) if (!ex.has(d)) ex.set(d, defaultLimit(d));
      applyFolders(root, ex);
      setTimeout(() => fitBelowBar(), 80);
    },
    [applyFolders, defaultLimit, pushUndo, fitBelowBar],
  ); // eslint-disable-line react-hooks/exhaustive-deps
  /** "open all folders": every folder inside this one. Asks first when that would be a lot of file boxes. */
  const openAllFolders = useCallback(
    (dirId: string) => {
      const dirs = allSubDirs(idx, dirId);
      if (dirs.length && dirs.every((d) => expandedNow().has(d))) {
        // everything inside is already open: the button closes it all again
        const root = rootOf();
        if (!root) return;
        pushUndo();
        const ex = expandedNow();
        for (const d of dirs) ex.delete(d);
        applyFolders(root, ex);
        setTimeout(() => fitBelowBar([dirId]), 60);
        return;
      }
      const total = dirs.reduce((n, d) => n + Math.min(directFiles(idx, d).length, FILES_CAP), 0);
      if (total <= ALL_CAP) openFolders(dirId, dirs);
      else setAskDir({ dirId, dirs, next: subDirs(idx, dirId), total });
    },
    [idx, openFolders, applyFolders, pushUndo, rf],
  ); // eslint-disable-line react-hooks/exhaustive-deps
  const showAllFiles = useCallback(
    (dirId: string) => {
      const root = rootOf();
      if (!root) return;
      pushUndo();
      const ex = expandedNow();
      ex.set(dirId, undefined);
      applyFolders(root, ex);
    },
    [applyFolders, pushUndo],
  ); // eslint-disable-line react-hooks/exhaustive-deps
  /** Show the Map or the Files page; each keeps its own camera. */
  const switchPage = useCallback(
    (to: Page) => {
      if (to === pageRef.current) return;
      vps.current[pageRef.current] = vpRef.current ?? vps.current[pageRef.current];
      setPage(to);
      pageRef.current = to;
      setTimeout(() => {
        const v = vps.current[to];
        if (v) rf.setViewport(v, { duration: 0 });
        else if (to === 'map') fitBelowBar(undefined, 0);
        else if (to === 'impact') fitBelowBar(undefined, 0, impactNodesRef.current);
        else if (to === 'error') fitBelowBar(undefined, 0, impactNodesRef.current, 1, 70);
        else rf.fitView({ padding: 0.2, maxZoom: 1, duration: 0 });
      }, 60);
    },
    [rf],
  );
  /** Click a small file box: its full box opens on the Files page (and the Map keeps the small one, marked, with its arrows on). */
  const pickMini = useCallback(
    (fileId: string) => {
      setPinned(fileId);
      switchPage('files');
      if (nodesRef.current.some((n) => n.type === 'file' && n.id === fileId)) {
        setTimeout(() => focusBox(fileId), 120);
        return;
      }
      open(fileId, undefined, undefined, { x: 0, y: Math.max(colY.current.get(0) ?? 0, 0) });
      record({ id: fileId });
    },
    [switchPage, focusBox, open, record],
  );
  /** "open files" on a folder: the full boxes of its files on the Files page, tidied (a lot of them asks first). */
  const runOpenFiles = useCallback(
    (ids: string[]) => {
      setAskFiles(undefined);
      pushUndo();
      switchPage('files');
      for (const id of ids)
        if (!nodesRef.current.some((n) => n.id === id))
          open(id, undefined, undefined, { x: 0, y: Math.max(colY.current.get(0) ?? 0, 0) });
      setTimeout(() => tidy(true), 600); // let the boxes render so they can be measured, then line them up
    },
    [switchPage, open, pushUndo, tidy],
  );
  const openFolderFiles = useCallback(
    (dirId: string) => {
      const ids = expandedNow().get(dirId) ?? directFiles(idx, dirId);
      if (!ids.length) return;
      if (ids.length <= EXPAND_CAP) runOpenFiles([...ids]);
      else setAskFiles({ dirId, ids: [...ids] });
    },
    [idx, runOpenFiles],
  ); // eslint-disable-line react-hooks/exhaustive-deps
  // ---------- impact: what breaks if I change X / how does A reach B ----------
  const enterImpact = useCallback(
    (m: ImpactAsk) => {
      if (pageRef.current !== 'impact' && pageRef.current !== 'error') prevPage.current = pageRef.current;
      const cur = tabsRef.current.tabs,
        at = cur.findIndex((x) => sameAsk(x, m));
      if (at >= 0)
        setTabIdx(at); // already asked: just show that tab
      else {
        let next = [...cur, m];
        if (next.length > MAX_IMPACTS) next = next.slice(next.length - MAX_IMPACTS);
        tabsRef.current = { tabs: next, tabIdx: next.length - 1 };
        setTabs(next);
        setTabIdx(next.length - 1);
      } // a fourth question replaces the oldest
      setExpandedLayers(new Set());
      setHoverImpact(undefined);
      setCode(undefined);
      switchPage('impact');
    },
    [switchPage],
  );
  const startBlast = useCallback(
    (id: string) => {
      const again = tabsRef.current.tabs.some((x) => sameAsk(x, { kind: 'blast', target: id }));
      enterImpact({ kind: 'blast', target: id });
      if (!again && moveMs() > 0)
        setRadar({ name: idx.byId.get(id)?.name ?? id, blips: blastRadius(queryIndex(idx), id).layers.flat().length }); // (not with reduced motion)
    },
    [enterImpact, idx],
  );
  blastRef.current = startBlast;
  const startPath = useCallback((from: string, to: string) => enterImpact({ kind: 'path', from, to }), [enterImpact]);
  /** The Error page: show it (keeping where we came from, so ← goes back there). */
  const enterError = useCallback(() => {
    if (pageRef.current !== 'impact' && pageRef.current !== 'error') prevPage.current = pageRef.current;
    setHoverImpact(undefined);
    setCode(undefined);
    switchPage('error');
  }, [switchPage]);
  const pasteError = useCallback(
    (text: string) => {
      setErrText(text);
      setHoverImpact(undefined);
      setCode(undefined);
    },
    [setErrText],
  );
  /** Close one Impact tab (the one on show by default); with the last one gone, the page goes back to where it came from. */
  const closeImpact = useCallback(
    (i: number = tabsRef.current.tabIdx) => {
      const cur = tabsRef.current.tabs,
        next = cur.filter((_, k) => k !== i);
      const idxNow = Math.min(
        Math.max(tabsRef.current.tabIdx > i ? tabsRef.current.tabIdx - 1 : tabsRef.current.tabIdx, 0),
        Math.max(next.length - 1, 0),
      );
      tabsRef.current = { tabs: next, tabIdx: idxNow };
      setTabs(next);
      setTabIdx(idxNow);
      setExpandedLayers(new Set());
      setRadar(undefined);
      if (!next.length && pageRef.current === 'impact')
        switchPage(prevPage.current === 'impact' || prevPage.current === 'error' ? 'files' : prevPage.current);
    },
    [switchPage],
  );
  /** Click a box on the Impact page: its file opens as a full box on the Files page (with the function's row flashing). */
  const openFromImpact = useCallback(
    (real: string) => {
      const id = real.startsWith('api:') ? (queryIndex(idx).handlerOf.get(real) ?? real) : real;
      const n = idx.byId.get(id),
        fileId = id.startsWith('file:') ? id : n?.path ? `file:${n.path}` : undefined;
      if (!fileId || !idx.byId.has(fileId)) return;
      switchPage('files');
      if (nodesRef.current.some((x) => x.type === 'file' && x.id === fileId)) {
        setTimeout(() => focusBox(fileId), 120);
        return;
      }
      open(fileId, undefined, id.startsWith('sym:') ? n?.name : undefined, {
        x: 0,
        y: Math.max(colY.current.get(0) ?? 0, 0),
      });
      record({ id: fileId });
    },
    [idx, switchPage, focusBox, open, record],
  );
  const openFromImpactRef = useRef(openFromImpact);
  openFromImpactRef.current = openFromImpact;
  const openS = useCallback((r: string) => openFromImpactRef.current(r), []);
  /** </> on an Impact box: the code behind it (a function's lines, a file, or an endpoint's handler) in the drawer. */
  const codeS = useCallback(
    (real: string, line?: number) => {
      const ix = queryIndex(idx);
      const id = real.startsWith('api:') ? (ix.handlerOf.get(real) ?? real) : real,
        n = idx.byId.get(id);
      if (n?.kind === 'file') setCode({ fileId: n.id, failLine: line });
      else if (n?.kind === 'symbol' && n.path && idx.byId.has(`file:${n.path}`))
        setCode({ fileId: `file:${n.path}`, symbolId: n.id, failLine: line });
    },
    [idx],
  );
  const moreS = useCallback((layer: number) => setExpandedLayers((s) => new Set([...s, layer])), []);

  /** 🧹 on the Files page closes the full boxes only (the Map stays); on the Map it clears everything (Undo brings it back). */
  const clearPage = useCallback(() => {
    if (pageRef.current === 'impact') {
      closeImpact();
      return;
    }
    if (pageRef.current === 'error') {
      setErrText('');
      return;
    }
    const root = rootOf();
    if (!root) {
      clearAll();
      return;
    }
    if (pageRef.current === 'files') {
      if (!nodesRef.current.some((n) => n.type === 'file')) return;
      pushUndo();
      nodesRef.current = nodesRef.current.filter((n) => n.type !== 'file');
      setNodes(nodesRef.current);
      setEdges([]);
      setCode(undefined);
      setActive(undefined);
      setPeek(undefined);
      setAsk(undefined);
      setAskFiles(undefined);
      colY.current.clear();
      colYLeft.current.clear();
      setTrail((t) => {
        const stops = t.stops.filter((st) => st.id.startsWith('dir:'));
        return { stops, index: stops.length - 1 };
      });
      return;
    }
    clearAll(); // on the Map: everything goes, and Undo brings it back
  }, [clearAll, closeImpact, setErrText, pushUndo, applyFolders, defaultLimit, setNodes, setEdges, fitBelowBar]); // eslint-disable-line react-hooks/exhaustive-deps
  folderCb.current = {
    toggle: toggleDir,
    openAll: openAllFolders,
    showAll: showAllFiles,
    openFiles: openFolderFiles,
    pick: pickMini,
  };

  /** What "open all" opens: every row of these boxes that leads to a file of the project (respecting the filters). */
  const planExpand = useCallback(
    (fromIds: string[]) => {
      const items: { from: string; r: Row }[] = [];
      for (const from of fromIds)
        for (const r of buildRows(idx, from)) {
          if (r.samePkg && !filtersRef.current.showSamePkg) continue;
          if (idx.byId.get(r.targetId)?.kind !== 'file' || r.targetId === from) continue;
          items.push({ from, r });
        }
      return items;
    },
    [idx],
  );
  const runExpand = useCallback(
    (items: { from: string; r: Row }[], only: Set<string> | undefined, autoTidy: boolean) => {
      setAsk(undefined);
      for (const { from, r } of items) {
        if (!nodesRef.current.some((n) => n.id === from)) continue; // (its box was not opened: a deeper file whose parent was left out)
        if (only && !only.has(r.targetId) && !nodesRef.current.some((n) => n.id === r.targetId)) continue;
        openRef.current(r.targetId, {
          fileId: from,
          handle: `s:${r.key}`,
          symbol: r.symbol,
          quiet: true,
          heuristic: r.heuristic,
        });
      }
      if (autoTidy) setTimeout(() => tidy(true), 500); // give the new boxes a moment to render so they can be measured
    },
    [tidy],
  );
  /** Open everything the given boxes use. A handful opens straight away; a lot asks first (79 boxes at once is unreadable). */
  const expand = useCallback(
    (fromIds: string[], autoTidy: boolean) => {
      const items = planExpand(fromIds);
      const fresh = new Set(items.map((i) => i.r.targetId).filter((t) => !nodesRef.current.some((n) => n.id === t)));
      if (fresh.size <= EXPAND_CAP) runExpand(items, undefined, autoTidy);
      else setAsk({ items, files: fresh.size, autoTidy });
    },
    [planExpand, runExpand],
  );
  expandRef.current = (id: string) => expand([id], false);
  /** 🔭 Visualize all: everything the boxes use, and what those use, and so on until nothing new turns up (a lot of new boxes still asks first). */
  const expandAll = useCallback(
    (fromIds: string[]) => {
      const seen = new Set<string>([...nodesRef.current.filter((n) => n.type === 'file').map((n) => n.id), ...fromIds]);
      const items: { from: string; r: Row }[] = [];
      let frontier = fromIds;
      for (let depth = 0; depth < 12 && frontier.length && seen.size <= ALL_REACH_CAP; depth++) {
        const next: string[] = [];
        for (const from of frontier)
          for (const it of planExpand([from])) {
            items.push(it);
            if (!seen.has(it.r.targetId)) {
              seen.add(it.r.targetId);
              next.push(it.r.targetId);
            }
          }
        frontier = next;
      }
      const fresh = new Set(items.map((i) => i.r.targetId).filter((t) => !nodesRef.current.some((n) => n.id === t)));
      if (fresh.size <= EXPAND_CAP) runExpand(items, undefined, true);
      else setAsk({ items, files: fresh.size, autoTidy: true });
    },
    [planExpand, runExpand],
  );
  /** The files used most (by how often the boxes use them) are the ones worth showing first. */
  const mostUsed = (items: { from: string; r: Row }[]) => {
    const weight = new Map<string, number>();
    for (const { from, r } of items)
      if (nodesRef.current.some((n) => n.id === from) && !nodesRef.current.some((n) => n.id === r.targetId))
        weight.set(r.targetId, (weight.get(r.targetId) ?? 0) + Math.max(r.lines.length, 1));
    return new Set(
      [...weight.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, EXPAND_CAP)
        .map((e) => e[0]),
    );
  };

  /** Step to a stop of the trail: reopen its box if you closed it, mark it, and glide the camera there. */
  const goTo = useCallback(
    (i: number) => {
      setTrail((t) => ({ ...t, index: Math.min(Math.max(i, 0), t.stops.length - 1) }));
      const stop = trail.stops[i];
      if (!stop) return;
      if (stop.id.startsWith('dir:')) {
        // a folder stop: bring the folder view back if it is gone, then show it
        if (!nodesRef.current.some((n) => n.id === stop.id)) startFolder(stop.id);
        switchPage('map');
        setTimeout(() => fitBelowBar([stop.id]), 120);
        return;
      }
      switchPage('files');
      if (!nodesRef.current.some((n) => n.id === stop.id)) openRef.current(stop.id, undefined, stop.sym);
      setTimeout(() => focusBox(stop.id), nodesRef.current.some((n) => n.id === stop.id) ? 0 : 200);
    },
    [trail.stops, focusBox, startFolder, switchPage, rf],
  );
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (!e.altKey || !e.shiftKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
      e.preventDefault();
      goTo(trail.index + (e.key === 'ArrowLeft' ? -1 : 1));
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [goTo, trail.index]);
  useEffect(() => {
    // Ctrl+Z (not while typing in a text box)
    const h = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.key.toLowerCase() !== 'z') return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      e.preventDefault();
      undo();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [undo]);
  useEffect(() => {
    document.querySelector('.trail .stop.cur')?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }, [trail.index, trail.stops.length]);

  /** A canvas kept on disk, as boxes again: the boxes you opened (where you left them), their arrows, the folders opened on the Map. */
  const fromSaved = (s: SavedCanvas): CanvasSnap | undefined => {
    const fileNodes = s.files
      .filter((f) => idx.byId.has(f.id))
      .map((f) => ({
        id: f.id,
        type: 'file',
        position: { x: f.x, y: f.y },
        data: { fileId: f.id, idx },
      })) as unknown as Node<CardData>[];
    const ids = new Set(fileNodes.map((n) => n.id));
    const edges: Edge[] = s.links
      .filter((l) => ids.has(l.s) && ids.has(l.t))
      .map((l) => ({
        id: l.id,
        source: l.s,
        sourceHandle: l.sh,
        target: l.t,
        targetHandle: l.th,
        animated: false,
        style: { stroke: colorOf(idx.byId.get(l.t)!), strokeWidth: 2.5, ...(l.d ? { strokeDasharray: '8 6' } : {}) },
      }));
    const root = s.folders && idx.byId.has(s.folders.root) ? s.folders.root : undefined;
    const folderNodes = root
      ? makeFolderNodes(
          root,
          new Map(s.folders!.open.filter(([d]) => idx.byId.has(d)).map(([d, l]) => [d, l ?? undefined])),
        )
      : [];
    const nodes = [...folderNodes, ...fileNodes];
    if (!nodes.length) return undefined;
    const page: Page = s.page === 'map' && !root ? 'files' : s.page;
    const v = (a?: [number, number, number]): Viewport | undefined =>
      a ? { x: a[0], y: a[1], zoom: a[2] } : undefined;
    const views: Partial<Record<Page, Viewport>> = {};
    if (s.views?.map) views.map = v(s.views.map)!;
    if (s.views?.files) views.files = v(s.views.files)!;
    return {
      nodes,
      edges,
      trail: { stops: s.trail.stops.filter((x) => idx.byId.has(x.id)), index: s.trail.index },
      undo: [],
      page,
      views,
      view: views[page],
    };
  };
  /** The canvas as plain ids and numbers, for keeping across a reload. `undefined`: nothing to say yet (no canvas started); `null`: it was cleared. */
  const serialize = (): SavedCanvas | null | undefined => {
    const f = rooted.current;
    if (!f) return undefined;
    const ns = nodesRef.current;
    if (!ns.length) return null;
    const files = ns
      .filter((n) => n.type === 'file')
      .slice(0, 500)
      .map((n) => ({ id: n.id, x: Math.round(n.position.x), y: Math.round(n.position.y) }));
    const ids = new Set(files.map((x) => x.id));
    const links = edgesRef.current
      .filter((e) => ids.has(e.source) && ids.has(e.target) && e.sourceHandle && e.targetHandle)
      .slice(0, 3000)
      .map((e) => ({
        id: e.id,
        s: e.source,
        sh: e.sourceHandle!,
        t: e.target,
        th: e.targetHandle!,
        ...((e.style as { strokeDasharray?: string } | undefined)?.strokeDasharray ? { d: 1 as const } : {}),
      }));
    const root = rootOf();
    const shown: Page =
      pageRef.current === 'map' || pageRef.current === 'files'
        ? pageRef.current
        : prevPage.current === 'map' || prevPage.current === 'files'
          ? prevPage.current
          : 'files';
    const cam = (p: Page): [number, number, number] | undefined => {
      const w = (p === pageRef.current ? vpRef.current : undefined) ?? vps.current[p];
      return w ? [Math.round(w.x), Math.round(w.y), Math.round(w.zoom * 1000) / 1000] : undefined;
    };
    const views: NonNullable<SavedCanvas['views']> = {};
    const m = cam('map'),
      fl = cam('files');
    if (m) views.map = m;
    if (fl) views.files = fl;
    return {
      v: 1,
      focus: { id: f.id, ...(f.sym ? { sym: f.sym } : {}) },
      page: root || shown === 'files' ? shown : 'files',
      trail: { stops: trailRef.current.stops.slice(0, 40), index: Math.max(trailRef.current.index, 0) },
      files,
      links,
      ...(root
        ? { folders: { root, open: [...expandedNow()].map(([d, l]) => [d, l ?? null] as [string, string[] | null]) } }
        : {}),
      views,
    };
  };
  // keep the canvas on disk a moment after anything changes, so a reload (or restarting codemap) brings it back
  const persistTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const persistNow = () => {
    clearTimeout(persistTimer.current);
    persistTimer.current = undefined;
    const s = serialize();
    if (s !== undefined) onPersist?.(s);
  };
  const persistNowRef = useRef(persistNow);
  persistNowRef.current = persistNow;
  useEffect(() => {
    if (!onPersist) return;
    clearTimeout(persistTimer.current);
    persistTimer.current = setTimeout(() => persistNowRef.current(), 900);
  }, [nodes, edges, trail, page]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(
    () => () => {
      if (persistTimer.current) persistNowRef.current();
    },
    [],
  ); // leaving the tab: write what is pending

  /** Keep the canvas on screen (boxes, arrows, path, undo steps, camera) so coming back to this file finds it as you left it. */
  const saveCanvas = useCallback(() => {
    const f = rooted.current,
      m = store?.current;
    if (!f || !m) return;
    m.delete(f.nonce);
    if (!nodesRef.current.length) return;
    m.set(f.nonce, {
      nodes: nodesRef.current,
      edges: edgesRef.current,
      trail: trailRef.current,
      undo: undoStack.current,
      view: vpRef.current,
      page: pageRef.current,
      views: vps.current,
      impacts: tabsRef.current.tabs,
      impactIdx: tabsRef.current.tabIdx,
      before: prevPage.current,
    });
    while (m.size > STORE_MAX) m.delete(m.keys().next().value as number);
  }, [store]);
  useEffect(() => saveCanvas, [saveCanvas]); // leaving the tab

  // Re-root when a different file is picked from the tree (or bring back the canvas you left for this file).
  useEffect(() => {
    if (!focus) return;
    saveCanvas(); // the canvas we are leaving, if a different file was picked
    const saved =
      store?.current.get(focus.nonce) ??
      (restore && restore.nonce === focus.nonce ? fromSaved(restore.data) : undefined); // (after a reload: the canvas kept on disk)
    if (saved) {
      const r = revive(saved.nodes, saved.edges);
      if (r.nodes.length) {
        setAsk(undefined);
        setCode(undefined);
        setActive(undefined);
        setPeek(undefined);
        nodesRef.current = r.nodes;
        setNodes(r.nodes);
        setEdges(r.edges);
        setTrail(saved.trail);
        undoStack.current = saved.undo;
        setUndoDepth(saved.undo.length);
        lastSnap.current = 0;
        rebuildCols(r.nodes);
        const pg = saved.page ?? 'files';
        {
          const ts = saved.impacts ?? (saved.impact ? [saved.impact] : []);
          setTabs(ts);
          setTabIdx(Math.min(saved.impactIdx ?? 0, Math.max(ts.length - 1, 0)));
        }
        setExpandedLayers(new Set());
        if (saved.before) prevPage.current = saved.before;
        setPage(pg);
        pageRef.current = pg;
        vps.current = saved.views ?? {};
        viewOnMount.current = vps.current[pg] ?? saved.view;
        vpRef.current = viewOnMount.current;
        rooted.current = focus;
        return;
      }
    }
    viewOnMount.current = undefined;
    setAsk(undefined);
    setNodes([]);
    setEdges([]);
    nodesRef.current = [];
    colY.current.clear();
    colYLeft.current.clear();
    setTrail({ stops: [{ id: focus.id, sym: focus.sym }], index: 0 });
    setHoverFile(undefined);
    setPinned(undefined);
    setAskDir(undefined);
    setAskFiles(undefined);
    {
      const pg: Page = focus.id.startsWith('dir:') ? 'map' : 'files';
      setPage(pg);
      pageRef.current = pg;
      vps.current = {};
    }
    if (focus.id.startsWith('dir:')) {
      // a folder (or the whole project): panels of small file boxes
      startFolder(focus.id);
      setTimeout(() => fitBelowBar(undefined, 0), 120);
    } else open(focus.id, undefined, focus.sym);
    undoStack.current = [];
    setUndoDepth(0);
    lastSnap.current = 0; // a freshly opened canvas has nothing to undo
    rooted.current = focus;
    if (focus.sym)
      // searched for a symbol: zoom to its row instead of fitting the whole (possibly tall) box
      setTimeout(() => {
        const el = document.querySelector('.row.flash');
        if (!el) return;
        const r = el.getBoundingClientRect();
        const p = rf.screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
        rf.setCenter(p.x, p.y, { zoom: 1, duration: moveMs(400) });
      }, 500);
    if (new URLSearchParams(location.search).get('expand'))
      setTimeout(
        () =>
          [...document.querySelectorAll<HTMLButtonElement>('.open-all')]
            .find((b) => b.textContent?.startsWith('open all'))
            ?.click(),
        300,
      );
  }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps

  // a question typed in the search box ("blast X", "path A B"): shown on the Impact page of this canvas (after the canvas itself is in place)
  const typedDone = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!typed || typedDone.current === typed.nonce) return;
    typedDone.current = typed.nonce;
    onTyped?.(); // used once: coming back to this tab later must not ask again
    if (typed.ask.kind === 'blast') startBlast(typed.ask.target);
    else if (typed.ask.kind === 'path') startPath(typed.ask.from, typed.ask.to);
    else {
      pasteError(typed.ask.text);
      enterError();
    }
  }, [typed, onTyped, startBlast, startPath, pasteError, enterError]);

  // folder view: the arrows of the file box under the mouse (or the one you clicked). Worked out here, not kept in the edges, so they never end up in undo or saved canvases.
  const activeFile = hoverFile ?? pinned;
  const visibleIds = useMemo(
    () => new Set(nodes.filter((n) => n.type === 'folder' || n.type === 'mini').map((n) => n.id)),
    [nodes],
  );
  const pill = useMemo(() => {
    const related = new Map<string, 'uses' | 'usedBy' | 'both'>(),
      boxes = new Map<string, 'uses' | 'usedBy' | 'both'>();
    if (activeFile && visibleIds.has(miniId(activeFile))) {
      const g = fileGraph(idx),
        a = miniId(activeFile);
      const mark = (m: Map<string, 'uses' | 'usedBy' | 'both'>, id: string, k: 'uses' | 'usedBy') =>
        m.set(id, m.has(id) && m.get(id) !== k ? 'both' : k);
      for (const [set, k] of [
        [g.deps.get(activeFile), 'uses'],
        [g.rdeps.get(activeFile), 'usedBy'],
      ] as const)
        for (const t of set ?? []) {
          const r = representative(idx, t, visibleIds); // the small box, or the folder (chip / panel) that holds the file when it is not drawn
          if (!r || r === a) continue;
          if (r === miniId(t)) mark(related, t, k);
          else mark(boxes, r.replace(/^dir:/, 'dir:'), k);
        }
    }
    const state: PillState = {
      active: activeFile,
      related,
      boxes,
      opened: new Set(nodes.filter((n) => n.type === 'file').map((n) => n.id)),
    };
    return { state };
  }, [activeFile, visibleIds, idx, nodes]);

  // what's drawn: a hovered row lights up its box and arrow; a clicked row keeps its arrow bright and quiets the others
  /** ← on the toolbar: in a folder view it climbs one level (Files -> Map -> Tree); otherwise it is the usual step back. */
  /** What the 💥 button asks about: the file box you clicked on the Map, else the file (or function) you last visited. */
  const blastTarget = useMemo(() => {
    const s = trail.stops[trail.index];
    const symId = s?.sym && s.id.startsWith('file:') ? `sym:${s.id.slice(5)}#${s.sym}` : undefined;
    const id =
      (page === 'map' ? pinned : undefined) ??
      (symId && idx.byId.has(symId) ? symId : s && !s.id.startsWith('dir:') ? s.id : undefined);
    const n = id ? idx.byId.get(id) : undefined;
    return n ? { id: n.id, name: n.name } : undefined;
  }, [trail, page, pinned, idx]);
  /** The compass button: the camera goes back to everything on this page (the boxes themselves don't move). */
  const centerView = () => {
    if (page === 'impact') fitBelowBar(undefined, 450, impactNodesRef.current);
    else if (page === 'error') fitBelowBar(undefined, 450, impactNodesRef.current, 1, 70);
    else if (page === 'map') fitBelowBar();
    else fitBelowBar(nodesRef.current.filter((n) => n.type === 'file').map((n) => n.id));
  };
  const goBack = () => {
    if (page === 'impact' || page === 'error')
      switchPage(prevPage.current === 'impact' || prevPage.current === 'error' ? 'files' : prevPage.current);
    else if (!hasFolders) onBack?.();
    else if (page === 'files') switchPage('map');
    else onTree?.();
  };
  const flowAsk = page === 'error' ? errAsk : impact; // what the canvas shows: the Error page's trace, or the Impact page's question
  const [bannerOff, setBannerOff] = useState(false); // the "if you change X: N things depend on it" box, closed with its ✕ until the next question
  useEffect(() => setBannerOff(false), [impact, page]);
  const [testNote, setTestNote] = useState(false); // "test files are hidden": shown for 5 seconds each time an Impact answer opens
  useEffect(() => {
    if (page !== 'impact' || !impact || !idx.full || radar) {
      setTestNote(false);
      return;
    } // (the 5 seconds start once the radar is gone)
    setTestNote(true);
    const t = setTimeout(() => setTestNote(false), 5000);
    return () => clearTimeout(t);
  }, [page, impact, !!idx.full, !!radar]); // eslint-disable-line react-hooks/exhaustive-deps
  const impactLayout = useMemo(() => {
    if (!flowAsk) return undefined;
    const ix = queryIndex(idx);
    return flowAsk.kind === 'blast'
      ? layoutBlast(
          ix,
          idx.full ? withoutTestHits(ix, blastRadius(ix, flowAsk.target)) : blastRadius(ix, flowAsk.target),
          expandedLayers,
        )
      : flowAsk.kind === 'trace'
        ? layoutTrace(ix, flowAsk.frames, flowAsk.skipped)
        : layoutPath(ix, pathBetween(ix, flowAsk.from, flowAsk.to), flowAsk.from, flowAsk.to);
  }, [flowAsk, idx, expandedLayers]);
  // The boxes are made once per question (NOT per hover): new box objects make React Flow forget their measured sizes and hide them
  // until it measures again, which blanked the whole page while you moved the mouse across the boxes.
  const impactBoxes = useMemo(() => {
    if (!flowAsk || !impactLayout) return undefined;
    const cb = { onHover: setHoverImpact, onOpen: openS, onMore: moreS, onCode: codeS };
    return [
      ...impactLayout.heads.map((h) => ({
        id: h.id,
        type: 'ilabel',
        position: { x: h.x, y: h.y },
        data: { text: h.text },
        draggable: false,
        selectable: false,
      })),
      ...impactLayout.nodes.map((n) => ({
        id: n.id,
        type: 'impact',
        position: { x: n.x, y: n.y },
        style: { width: n.w, height: n.h },
        draggable: false,
        selectable: false,
        data: {
          label: n.label,
          sub: n.sub,
          kind: n.kind,
          confidence: n.confidence,
          hidden: n.hidden,
          real: n.real,
          layer: n.layer,
          line: n.line,
          ...cb,
        } satisfies ImpactNodeData,
      })),
    ] as unknown as Node<CardData>[];
  }, [flowAsk, impactLayout, openS, moreS, codeS]);
  const impactFlow = useMemo(() => {
    if (!flowAsk || !impactLayout || !impactBoxes) return undefined;
    const chain = new Set<string>(); // the box under the mouse and the line of boxes back to what you change
    if (hoverImpact) {
      let cur: string | undefined = hoverImpact;
      for (let i = 0; i < 30 && cur; i++) {
        chain.add(cur);
        cur = impactLayout.edges.find((e) => e.from === cur)?.to;
      }
    }
    const isPath = flowAsk.kind !== 'blast';
    const edges: Edge[] = impactLayout.edges.map((e) => {
      const lit = chain.has(e.from) && chain.has(e.to),
        color = lit ? '#ff9a1f' : '#6b7fc4';
      return {
        id: e.id,
        source: e.from,
        target: e.to,
        sourceHandle: isPath ? 's:head' : 'out',
        targetHandle: isPath ? 't:file' : 'in',
        animated: false,
        markerEnd: { type: MarkerType.ArrowClosed, color },
        label: e.label,
        labelStyle: { fontSize: 11, fontWeight: 800, fill: 'var(--ink)' },
        labelBgStyle: { fill: 'var(--surface)' },
        labelBgPadding: [6, 3] as [number, number],
        labelBgBorderRadius: 8,
        style: {
          stroke: color,
          strokeWidth: lit ? 3.5 : 2,
          strokeDasharray: e.confidence === 'heuristic' ? '7 5' : undefined,
          opacity: 0.85,
        },
      };
    });
    return { nodes: impactBoxes, edges, state: { hover: hoverImpact, chain } as ImpactState };
  }, [flowAsk, impactLayout, impactBoxes, hoverImpact]);
  impactNodesRef.current = (impactFlow?.nodes ?? []) as Node<CardData>[];
  useEffect(() => {
    if (pageRef.current === 'impact') setTimeout(() => fitBelowBar(undefined, 0, impactNodesRef.current), 80);
  }, [tabIdx, tabs.length]); // eslint-disable-line react-hooks/exhaustive-deps   // another Impact tab: bring its boxes into view
  const example = useMemo(() => exampleTrace(queryIndex(idx)), [idx]);
  // Error page: paste anywhere on the page (not just into the box); and when a new trace arrives, bring its boxes into view
  useEffect(() => {
    if (page !== 'error') return;
    const h = (e: ClipboardEvent) => {
      if (/^(INPUT|TEXTAREA)$/.test((e.target as HTMLElement)?.tagName)) return;
      const text = e.clipboardData?.getData('text') ?? '';
      if (looksLikeTrace(text)) {
        e.preventDefault();
        pasteError(text);
      }
    };
    window.addEventListener('paste', h);
    return () => window.removeEventListener('paste', h);
  }, [page, pasteError]);
  useEffect(() => {
    if (errAsk && pageRef.current === 'error')
      setTimeout(() => fitBelowBar(undefined, 450, impactNodesRef.current, 1, 70), 150);
  }, [errAsk]); // eslint-disable-line react-hooks/exhaustive-deps
  const hasFolders = nodes.some((n) => n.type === 'folder'),
    fileCount = nodes.filter((n) => n.type === 'file').length;
  const pageNodes = useMemo(
    () =>
      nodes.filter((n) =>
        page === 'map' ? n.type === 'folder' || n.type === 'mini' : page === 'files' ? n.type === 'file' : false,
      ),
    [nodes, page],
  );
  const shownNodes = useMemo(
    () =>
      peek || line
        ? pageNodes.map((n) =>
            n.id === peek?.box || n.id === line?.a || n.id === line?.b ? { ...n, className: 'peek' } : n,
          )
        : pageNodes,
    [pageNodes, peek, line],
  );
  const shownEdges = useMemo(
    () =>
      page === 'map'
        ? []
        : edges.map((e) => {
            // (no lines on the Map: the rings on the related boxes say it, and lines only cut across other boxes)
            // a clicked line wins: only it is lit; otherwise the arrow of the row you clicked or hover
            const lit = line ? e.id === line.edge : e.id === active?.edge || e.id === peek?.edge;
            if (lit) return { ...e, style: { ...e.style, strokeWidth: 4.5, opacity: 1 } };
            if (line || active?.edge) return { ...e, style: { ...e.style, opacity: 0.22 } };
            return e;
          }),
    [edges, active, peek, page, line],
  );

  if ((!focus || nodes.length === 0) && page !== 'error' && !(page === 'impact' && impact))
    return (
      <div className="msg">
        <span className="big">{focus ? '✨' : '👈'}</span>
        <b>{focus ? 'All clear!' : 'Nothing open yet.'}</b>
        <br />
        Pick a file in the 🌳 Tree tab, or press <b>/</b> to search, and its connections will appear here.
        {canBack && (
          <>
            <br />
            <button
              className="tool back"
              style={{ marginTop: 14 }}
              onClick={onBack}
              title="Back to the previous tab (Alt+←)"
            >
              <BackIcon /> Back
            </button>
          </>
        )}
        {undoDepth > 0 && (
          <>
            <br />
            <button
              className="tool undo"
              style={{ marginTop: 14 }}
              onClick={undo}
              title="Bring back what you just cleared (Ctrl+Z)"
            >
              <UndoIcon /> Undo
            </button>
          </>
        )}
        <br />
        <button
          className="tool"
          style={{ marginTop: 14 }}
          onClick={enterError}
          title="Paste a stack trace and see where it went wrong"
        >
          🧯 Paste an error instead
        </button>
        {onStart && (
          <>
            <br />
            <button className="tool" style={{ marginTop: 14 }} onClick={onStart}>
              🏠 Not sure where to start?
            </button>
          </>
        )}
      </div>
    );
  return (
    <>
      <PillContext.Provider value={pill.state}>
        <ImpactContext.Provider value={impactFlow?.state ?? { chain: new Set() }}>
          <ReactFlow
            nodes={page === 'impact' || page === 'error' ? (impactFlow ? impactFlow.nodes : []) : shownNodes}
            edges={page === 'impact' || page === 'error' ? (impactFlow ? impactFlow.edges : []) : shownEdges}
            nodeTypes={nodeTypes}
            className={tidying ? 'tidying' : ''}
            elementsSelectable={false} // the halo is ours (the box you are on); the library must not also select the box you clicked in
            onEdgeClick={(_, e) =>
              setLine((l) => (l?.edge === e.id ? undefined : { edge: e.id, a: e.source, b: e.target }))
            }
            onPaneClick={() => {
              setLine(undefined);
              setActive(undefined);
              setPinned(undefined);
              nodesRef.current = nodesRef.current.map((n) => (n.selected ? { ...n, selected: false } : n));
              setNodes(nodesRef.current);
            }}
            defaultEdgeOptions={{ interactionWidth: 14, focusable: false }} // a line can be clicked (its hit area sits behind the boxes, so box headers stay clickable)
            onNodeDragStart={pushUndo}
            onNodesChange={handleNodesChange}
            onEdgesChange={onEdgesChange}
            autoPanOnNodeDrag={false}
            fitView={!viewOnMount.current}
            defaultViewport={viewOnMount.current}
            onMoveEnd={(_, vp) => {
              vpRef.current = vp;
              vps.current[pageRef.current] = vp;
              if (onPersist) {
                clearTimeout(persistTimer.current);
                persistTimer.current = setTimeout(() => persistNowRef.current(), 900);
              }
            }}
            minZoom={0.2}
            proOptions={{ hideAttribution: true }}
          >
            <Background gap={24} />
            <Controls showInteractive={false} showFitView={false} />
          </ReactFlow>
          <CenterButton onClick={centerView} />
        </ImpactContext.Provider>
      </PillContext.Provider>
      {page === 'impact' && impactLayout && impact && (
        <div className="impact-top">
          {!bannerOff && (
            <div className="impact-banner">
              <button className="impact-x" aria-label="Close" title="Close" onClick={() => setBannerOff(true)} />
              {impact.kind === 'blast' && (
                <>
                  If you change <b>{impactLayout.nodes[0]?.label}</b>:<br />
                </>
              )}
              <b>{impactLayout.headline}</b>
              {impactLayout.detail && <small>{impactLayout.detail}</small>}
            </div>
          )}
          {testNote && (
            <div className="impact-note" role="status">
              <span>Test files are hidden by default. Enable in Filters to see them too.</span>
              <button aria-label="Close" title="Close" onClick={() => setTestNote(false)}>
                ✕
              </button>
            </div>
          )}
        </div>
      )}
      {page === 'error' && (
        <ErrorPanel
          text={errText}
          headline={errAsk ? impactLayout?.headline : undefined}
          detail={errAsk ? impactLayout?.detail : undefined}
          hint={
            errText
              ? errResult
                ? errResult.hint
                : "That doesn't look like a stack trace. A trace has several lines with file names and line numbers."
              : undefined
          }
          canExample={!!example}
          onText={pasteError}
          onExample={() => example && pasteError(example)}
          onClear={() => setErrText('')}
        />
      )}
      {radar && <Radar name={radar.name} blips={radar.blips} onDone={() => setRadar(undefined)} />}
      {ask && (
        <div className="ask" role="dialog" aria-label="That's a lot of boxes">
          <b>That's {ask.files} new boxes.</b> Showing all at once gets crowded.
          <div className="ask-btns">
            <button className="tool ask-top" onClick={() => runExpand(ask.items, mostUsed(ask.items), ask.autoTidy)}>
              Open the {EXPAND_CAP} most used
            </button>
            <button className="tool ask-all" onClick={() => runExpand(ask.items, undefined, ask.autoTidy)}>
              Open all {ask.files}
            </button>
            <button className="tool ask-no" onClick={() => setAsk(undefined)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {askDir && (
        <div className="ask" role="dialog" aria-label="That's a lot of file boxes">
          <b>
            That's {askDir.total}+ file boxes in {askDir.dirs.length} folders.
          </b>{' '}
          Showing them all gets crowded.
          <div className="ask-btns">
            <button className="tool ask-next" onClick={() => openFolders(askDir.dirId, askDir.next)}>
              Open the next level ({askDir.next.length} folder{askDir.next.length === 1 ? '' : 's'})
            </button>
            <button className="tool ask-all" onClick={() => openFolders(askDir.dirId, askDir.dirs)}>
              Open all {askDir.dirs.length} folders
            </button>
            <button className="tool ask-no" onClick={() => setAskDir(undefined)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {askFiles && (
        <div className="ask" role="dialog" aria-label="That's a lot of boxes">
          <b>That's {askFiles.ids.length} files.</b> Showing them all as full boxes gets crowded.
          <div className="ask-btns">
            <button className="tool ask-top" onClick={() => runOpenFiles(mostConnected(idx, askFiles.ids, EXPAND_CAP))}>
              Open the {EXPAND_CAP} most connected
            </button>
            <button className="tool ask-all" onClick={() => runOpenFiles(askFiles.ids)}>
              Open all {askFiles.ids.length}
            </button>
            <button className="tool ask-no" onClick={() => setAskFiles(undefined)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {page === 'map' && activeFile && pill.state.related.size + pill.state.boxes.size > 0 && (
        <div className="map-legend" aria-label="What the rings mean">
          <span>
            <i style={{ background: '#2f80ed' }} /> uses
          </span>
          <span>
            <i style={{ background: '#a855f7' }} /> used by
          </span>
          <span>
            <i style={{ background: '#2dbf64' }} /> both
          </span>
        </div>
      )}
      {page === 'files' && hasFolders && fileCount === 0 && (
        <div className="page-empty">
          <b>No files opened yet.</b>
          <br />
          Click a file on the Map, or press “open files” on a folder.
          <br />
          <button className="tool" style={{ marginTop: 12 }} onClick={() => switchPage('map')}>
            Go to the Map
          </button>
        </div>
      )}
      {code && (
        <CodeDrawer idx={idx} info={code} onClose={() => setCode(undefined)} onBlast={startBlast} onPath={startPath} />
      )}
      <div className="canvas-bar">
        <button
          className="tool tiny fold"
          onClick={toggleBar}
          title={barOpen ? 'Hide' : 'Toolbar'}
          aria-expanded={barOpen}
        >
          {barOpen ? '⌃' : '⌄'}
        </button>
        {barOpen && (
          <>
            <div className="canvas-tools">
              <button
                className="tool back"
                onClick={goBack}
                disabled={!hasFolders && !canBack && page !== 'impact' && page !== 'error'}
                aria-label="Back"
                title={
                  page === 'impact' || page === 'error'
                    ? 'Back'
                    : hasFolders
                      ? page === 'files'
                        ? 'Back to the Map'
                        : 'Back to the Tree'
                      : 'Back'
                }
              >
                <BackIcon />
              </button>
              {
                <div className="pageswitch" role="tablist" aria-label="Page">
                  {hasFolders && (
                    <button
                      role="tab"
                      aria-selected={page === 'map'}
                      className={page === 'map' ? 'on' : ''}
                      onClick={() => switchPage('map')}
                    >
                      Map
                    </button>
                  )}
                  <button
                    role="tab"
                    aria-selected={page === 'files'}
                    className={page === 'files' ? 'on' : ''}
                    onClick={() => switchPage('files')}
                  >
                    Files{fileCount > 0 && <small>{fileCount}</small>}
                  </button>
                  {tabs.map((ask, i) => (
                    <button
                      key={i}
                      role="tab"
                      aria-selected={page === 'impact' && i === tabIdx}
                      className={`itab ${page === 'impact' && i === tabIdx ? 'on' : ''}`}
                      title={askLabel(ask)}
                      onClick={() => {
                        setTabIdx(i);
                        setExpandedLayers(new Set());
                        switchPage('impact');
                        if (pageRef.current === 'impact')
                          setTimeout(() => fitBelowBar(undefined, 0, impactNodesRef.current), 80);
                      }}
                    >
                      {tabs.length > 1 ? `Impact · ${askLabel(ask)}` : 'Impact'}
                      <span
                        className="x"
                        role="button"
                        aria-label="Close this Impact tab"
                        title="Close"
                        onClick={(e) => {
                          e.stopPropagation();
                          closeImpact(i);
                        }}
                      >
                        ✕
                      </span>
                    </button>
                  ))}
                  <button
                    role="tab"
                    aria-selected={page === 'error'}
                    className={page === 'error' ? 'on' : ''}
                    onClick={enterError}
                    title="Paste an error and see where it went wrong"
                  >
                    Error
                  </button>
                </div>
              }
            </div>
            <div className="canvas-tools vtools" aria-label="Actions">
              {' '}
              {/* the actions: a vertical strip right under the bar */}
              <button className="tool undo" onClick={undo} disabled={!undoDepth} aria-label="Undo" title="Undo">
                <UndoIcon />
              </button>
              <button
                className="tool blast"
                onClick={() => blastTarget && startBlast(blastTarget.id)}
                aria-label="What breaks"
                disabled={page === 'impact' || page === 'error' || !blastTarget}
                title={
                  blastTarget
                    ? `What breaks if I change ${blastTarget.name}?`
                    : 'What breaks if I change…? (open a file first)'
                }
              >
                💥
              </button>
              <button
                className="tool visualize"
                onClick={() => {
                  const root = rootOf();
                  if (page === 'map' && root) openAllFolders(root);
                  else expandAll(nodesRef.current.filter((n) => n.type === 'file').map((n) => n.id));
                }}
                aria-label="Visualize all"
                disabled={page === 'impact' || page === 'error'}
                title="Visualize all"
              >
                🔭
              </button>
              <button
                className="tool tidy"
                onClick={() => tidy()}
                disabled={page !== 'files'}
                aria-label="Tidy up"
                title="Tidy up"
              >
                ✨
              </button>
              <button className="tool clear-all" onClick={clearPage} aria-label="Clear all" title="Clear all">
                🧹
              </button>
            </div>
            <div className="trail" aria-label="Your path">
              {trail.stops.length > 1 && (
                <>
                  {' '}
                  {/* nothing to step between until you have visited a second file */}
                  <button
                    className="tool tiny"
                    disabled={trail.index <= 0}
                    onClick={() => goTo(trail.index - 1)}
                    title="Previous file in your path (Alt+Shift+←)"
                  >
                    ‹
                  </button>
                  <button
                    className="tool tiny"
                    disabled={trail.index >= trail.stops.length - 1}
                    onClick={() => goTo(trail.index + 1)}
                    title="Next file in your path (Alt+Shift+→)"
                  >
                    ›
                  </button>
                </>
              )}
              <div className="stops">
                {trail.stops.map((st, i) => {
                  const f = idx.byId.get(st.id);
                  return (
                    <span key={`${i}:${st.id}:${st.sym ?? ''}`} className="stop-wrap">
                      {i > 0 && <span className="sep">›</span>}
                      <button
                        className={`stop ${i === trail.index ? 'cur' : ''}`}
                        onClick={() => goTo(i)}
                        title={st.id.startsWith('dir:') ? `Folder ${f?.path ?? ''}`.trim() : f?.path}
                      >
                        {st.id.startsWith('dir:') && (
                          <span className="stop-dir" aria-hidden="true">
                            📁{' '}
                          </span>
                        )}
                        {st.sym ?? f?.name}
                        {st.sym && <small>{f?.name}</small>}
                      </button>
                    </span>
                  );
                })}
              </div>
            </div>
          </>
        )}
      </div>
    </>
  );
}

export function RelationsView(p: {
  typed?: TypedAsk;
  onTyped?: () => void;
  onPersist?: (c: SavedCanvas | null) => void;
  restore?: { nonce: number; data: SavedCanvas };
  idx: Index;
  focus?: Focus;
  onStart?: () => void;
  onExplore?: (fileId: string) => void;
  store?: { current: Map<number, CanvasSnap> };
  onBack?: () => void;
  onTree?: () => void;
  canBack?: boolean;
}) {
  return (
    <div className="flow">
      <ReactFlowProvider>
        <Inner {...p} />
      </ReactFlowProvider>
    </div>
  );
}
