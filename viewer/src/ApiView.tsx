import { Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  Handle,
  Position,
  type Node,
  type Edge,
  type NodeProps,
  type ReactFlowInstance,
} from '@xyflow/react';
import { colorOf, type GNode, type Index } from './data';
import { FiltersContext } from './filters';
import { CodeDrawer, type CodeInfo } from './CodeDrawer';
import { useCodeTabs } from './codetabs';
import { CenterButton } from './CenterButton';
import { groupEndpoints, shortPaths, subGroups, GROUP_MIN } from './apigroups';

const METHOD_COLOR: Record<string, string> = {
  GET: '#10b981',
  POST: '#3b82f6',
  PUT: '#f59e0b',
  PATCH: '#a855f7',
  DELETE: '#ef4444',
  ANY: '#64748b',
  HEAD: '#64748b',
  OPTIONS: '#64748b',
};

interface Data extends Record<string, unknown> {
  title: string;
  sub?: string;
  pill?: string; // a small count under the title ("3 callers")
  full?: string; // the whole name or path, shown when you point at the box
  color: string;
  badge?: string;
  dashed?: boolean;
  fileId?: string;
  onOpen?: (id: string) => void;
  code?: CodeInfo;
  onCode?: (c: CodeInfo) => void; // the </> button: show the code behind this box
}

function ApiNode({ data }: NodeProps<Node<Data>>) {
  return (
    <div
      className={`apinode ${data.fileId ? 'file' : ''} ${data.dashed ? 'dashed' : ''} ${data.badge ? 'ep' : ''}`}
      style={{ borderColor: data.color }}
      onClick={() => data.fileId && data.onOpen?.(data.fileId)}
      title={[data.full, data.fileId ? 'Open in Relations' : ''].filter(Boolean).join('\n') || undefined}
    >
      <Handle type="target" position={Position.Left} style={{ background: data.color }} />
      {data.code && (
        <button
          className="codebtn-head nodrag"
          title="Show the code"
          aria-label="Show the code"
          onClick={(e) => {
            e.stopPropagation();
            data.onCode?.(data.code!);
          }}
        >
          {'</>'}
        </button>
      )}
      <div className="t">
        {data.badge && (
          <span className="badge" style={{ background: data.color }}>
            {data.badge}
          </span>
        )}
        {data.badge
          ? data.title.split(/(?<=[/-])/).map((part, i) => (
              <Fragment key={i}>
                {part}
                <wbr />
              </Fragment>
            ))
          : data.title}
      </div>
      {data.sub ? (
        <div className="s">{data.sub}</div>
      ) : data.pill ? (
        <div className="s">
          <span className="pill">{data.pill}</span>
        </div>
      ) : null}
      <Handle type="source" position={Position.Right} style={{ background: data.color }} />
    </div>
  );
}
interface GroupData extends Record<string, unknown> {
  gkey: string;
  label: string;
  count: number;
  methods: [string, number][];
  onOpen: (key: string) => void;
}
/** A group of many endpoints (see apigroups.ts): click to open it as a tab of its own, with its callers and handlers. */
function GroupNode({ data }: NodeProps<Node<GroupData>>) {
  return (
    <div className="apigroup" onClick={() => data.onOpen(data.gkey)} role="button" title="Open these endpoints">
      <div className="ghead">
        <span className="chev">▸</span>
        <span className="gname">{data.label}</span>
        <span className="gcount">{data.count}</span>
      </div>
      <div className="gmeths">
        {data.methods.slice(0, 5).map(([m, n]) => (
          <span key={m} className="gm" style={{ background: METHOD_COLOR[m] ?? '#64748b' }}>
            {m}
            {n > 1 ? ` ${n}` : ''}
          </span>
        ))}
      </div>
    </div>
  );
}
interface SubHeadData extends Record<string, unknown> {
  label: string;
  count: number;
  folded: boolean;
  onToggle: () => void;
}
/** A header inside a big group tab (a resource: /roles): click to fold its endpoints. */
function SubHead({ data }: NodeProps<Node<SubHeadData>>) {
  return (
    <div
      className="subhead"
      role="button"
      onClick={data.onToggle}
      title={data.folded ? 'Show these endpoints' : 'Fold these endpoints'}
    >
      <span className="chev">{data.folded ? '▸' : '▾'}</span>
      <span className="sname">{data.label}</span>
      <span className="scount">{data.count}</span>
    </div>
  );
}
const nodeTypes = {
  api: ApiNode,
  subhead: SubHead,
  apigroup: GroupNode,
  note: ({ data }: NodeProps<Node<{ text: string }>>) => <div className="colnote">{data.text}</div>,
  head: ({ data }: NodeProps<Node<{ label: string }>>) => <div className="colhead">{data.label}</div>,
};

const COL = { client: 0, endpoint: 470, handler: 940 };
// room for the top bar, the tab row and the round buttons (a column at the right, a row at the bottom) when the boxes are fitted on screen
const FIT_PAD = { top: '72px', left: '24px', right: '96px', bottom: '64px' } as const;
const ROW = 88;
const HEAD_ROW = 60; // a header inside a group tab

export function ApiView({
  idx,
  onOpenFile,
  highlight,
  onBlast,
  onPath,
}: {
  idx: Index;
  onOpenFile: (id: string) => void;
  highlight?: { id: string; nonce: number };
  onBlast?: (id: string) => void;
  onPath?: (from: string, to: string) => void;
}) {
  const { code, setCode } = useCodeTabs(); // the active code tab (the files open there are kept by the app, so they survive a change of tab)
  const flow = useRef<ReactFlowInstance>(undefined);
  const f = useContext(FiltersContext);
  // many endpoints: the page shows groups, and a click opens a group as a tab of its own (only used above GROUP_MIN endpoints)
  const [tabs, setTabs] = useState<string[]>([]);
  const [active, setActive] = useState('all');
  const [help, setHelp] = useState(false);
  const [folded, setFolded] = useState<Set<string>>(new Set()); // headers inside a group tab that are folded (tab|header)
  const toggleFold = useCallback(
    (k: string) =>
      setFolded((f0) => {
        const n = new Set(f0);
        if (!n.delete(k)) n.add(k);
        return n;
      }),
    [],
  );
  const openTab = useCallback((k: string) => {
    setTabs((t) => (t.includes(k) ? t : [...t, k]));
    setActive(k);
  }, []);
  const closeTab = useCallback((k: string) => {
    setTabs((t) => t.filter((x) => x !== k));
    setActive((a) => (a === k ? 'all' : a));
  }, []);
  const base = useMemo(() => {
    const allEndpoints = idx.g.nodes.filter((n) => n.kind === 'endpoint');
    const text = f.apiText.trim().toLowerCase();
    const matching = allEndpoints
      .filter((n) => !f.hideMethods.includes(n.name.split(' ')[0]))
      .filter((n) => n.symKind === 'route' || (n.symKind === 'unmatched' ? f.showUnmatched : f.showExternalApi))
      .filter((n) => !text || n.name.toLowerCase().includes(text))
      .sort(
        (a, b) =>
          a.name.replace(/^\w+ /, '').localeCompare(b.name.replace(/^\w+ /, '')) || a.name.localeCompare(b.name),
      );
    const grouped = matching.length > GROUP_MIN;
    const handlerFile = (id: string) => idx.byId.get(idx.handles.find((x) => x.from === id)?.to ?? '')?.path;
    const groups = grouped
      ? groupEndpoints(matching.map((e) => ({ id: e.id, name: e.name, symKind: e.symKind, file: handlerFile(e.id) })))
      : [];
    return { allEndpoints, matching, grouped, groups };
  }, [idx, f]);
  const { grouped, groups } = base;
  const current = grouped ? groups.find((g) => g.key === active) : undefined; // the group on show; none: the page of all groups
  useEffect(() => {
    // a tab opened: fit its boxes once they are measured
    const t = setTimeout(() => flow.current?.fitView({ padding: FIT_PAD, duration: 0 }), 120);
    return () => clearTimeout(t);
  }, [current?.key]);
  const openTabs = tabs.filter((k) => groups.some((g) => g.key === k));
  useEffect(() => {
    // a pick from the search box opens the tab of its group
    const g = highlight ? groups.find((x) => x.ids.includes(highlight.id)) : undefined;
    if (g) openTab(g.key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlight, openTab]);
  const { nodes, edges, count, total } = useMemo(() => {
    const { allEndpoints, matching } = base;
    const byId = new Map(matching.map((e) => [e.id, e]));
    // in the groups, a path without the start every route shares (/api/v1); the whole path shows when you point at it
    const shortPath = grouped
      ? shortPaths(matching.map((e) => ({ id: e.id, name: e.name, symKind: e.symKind })))
      : undefined;
    // inside a group tab the group's own start is left out too: the tab says it ("/auth" shows /auth/login as /login)
    const inGroup = (p: string) =>
      current?.prefix
        ? p === current.label
          ? '/'
          : p.startsWith(`${current.label}/`)
            ? p.slice(current.label.length)
            : p
        : p;
    const showGroups = grouped && !current; // the page of all groups: only the boxes of the groups
    // a big tab gets a header per resource (/roles, /permissions, ...) that can be folded; a pick from the search box keeps its header open
    const subs = current?.prefix
      ? subGroups(current.ids.map((id) => ({ id, rel: inGroup(shortPath?.get(id) ?? '') })))
      : undefined;
    const foldKey = (k: string) => `${current?.key}|${k}`;
    const isFolded = (sg: { key: string; ids: string[] }) =>
      folded.has(foldKey(sg.key)) && !(highlight && sg.ids.includes(highlight.id));
    const endpoints = grouped
      ? current
        ? (subs ? subs.flatMap((sg) => (isFolded(sg) ? [] : sg.ids)) : current.ids).map((id) => byId.get(id)!)
        : []
      : matching;
    const handlerCode = (epId: string): CodeInfo | undefined => {
      // an endpoint's code is its handler's
      const h = idx.byId.get(idx.handles.find((x) => x.from === epId)?.to ?? '');
      return h?.kind === 'symbol' && h.path
        ? { fileId: `file:${h.path}`, symbolId: h.id }
        : h?.kind === 'file'
          ? { fileId: h.id }
          : undefined;
    };
    const epIndex = new Map(endpoints.map((e, i) => [e.id, i]));

    // order the side columns by the average row of the endpoints they connect to (fewer crossing lines)
    const order = (pairs: [string, string][]) => {
      const acc = new Map<string, number[]>();
      for (const [side, ep] of pairs) (acc.get(side) ?? acc.set(side, []).get(side)!).push(epIndex.get(ep)!);
      return [...acc.entries()]
        .map(([id, v]) => [id, v.reduce((a, b) => a + b, 0) / v.length] as const)
        .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))
        .map((x) => x[0]);
    };
    const calls = idx.calls.filter((e) => epIndex.has(e.to));
    const handles = idx.handles.filter((e) => epIndex.has(e.from));
    const clients = order(calls.map((e) => [e.from, e.to]));
    const handlers = order(handles.map((e) => [e.to, e.from]));

    const ns: Node[] = [];
    const head = (label: string, x: number) =>
      ns.push({
        id: `h:${label}`,
        type: 'head',
        position: { x, y: -40 },
        data: { label },
        draggable: false,
        selectable: false,
      });
    if (!showGroups) {
      head('📞 Who calls it', COL.client);
      head('🌐 Endpoints', COL.endpoint);
      head('⚙️ Who handles it', COL.handler);
    }

    // endpoints: the rows (in a group tab, one under the other; otherwise spread to the height of the side columns)
    const scale = Math.max(clients.length, handlers.length, endpoints.length) * ROW;
    const yOf = new Map<string, number>();
    const heads: { sg: { key: string; label: string; ids: string[] }; y: number; folded: boolean }[] = [];
    if (subs) {
      // headers and the endpoints under them, one row each (a header is a little shorter)
      let y = 0;
      for (const sg of subs) {
        const fold = isFolded(sg);
        heads.push({ sg, y, folded: fold });
        y += HEAD_ROW;
        if (!fold)
          for (const id of sg.ids) {
            yOf.set(id, y);
            y += ROW;
          }
      }
    } else if (!showGroups)
      endpoints.forEach((e, i) =>
        yOf.set(e.id, endpoints.length > 1 ? (i / (endpoints.length - 1)) * Math.max(scale - ROW, 0) : 0),
      );
    // the side columns: each box beside the endpoints it is wired to (their average row), never closer than one row to the one above
    const aligned = (ids: string[], links: [string, string][]) => {
      const rows = new Map<string, number[]>();
      for (const [side, ep] of links) (rows.get(side) ?? rows.set(side, []).get(side)!).push(yOf.get(ep) ?? 0);
      let prev = -Infinity;
      return new Map(
        ids.map((id) => {
          const r = rows.get(id) ?? [0];
          prev = Math.max(r.reduce((x, y) => x + y, 0) / r.length, prev + ROW);
          return [id, prev] as const;
        }),
      );
    };
    const clientY = aligned(
      clients,
      calls.map((e) => [e.from, e.to]),
    );
    const handlerY = aligned(
      handlers,
      handles.map((e) => [e.to, e.from]),
    );
    // a file name alone is enough on a box (the whole path shows when you point at it); two files of one name keep their folder
    const names = new Map<string, Set<string>>();
    const pathOf = (g?: GNode) => (g?.kind === 'file' || g?.kind === 'symbol' ? g.path : undefined);
    for (const id of [...clients, ...handlers]) {
      const pth = pathOf(idx.byId.get(id));
      if (pth)
        (
          names.get(pth.split('/').pop()!) ?? names.set(pth.split('/').pop()!, new Set()).get(pth.split('/').pop()!)!
        ).add(pth);
    }
    const short = (pth?: string) => {
      if (!pth) return undefined;
      const parts = pth.split('/');
      return (names.get(parts[parts.length - 1])?.size ?? 0) > 1 ? parts.slice(-2).join('/') : parts[parts.length - 1];
    };

    const fileNode = (id: string, x: number, y: number, role: string, g: GNode | undefined, sub?: string) =>
      ns.push({
        id: `${role}:${id}`,
        type: 'api',
        position: { x, y },
        data: {
          title: g?.kind === 'symbol' ? g.name : (short(g?.path) ?? id),
          sub: sub ?? (g?.kind === 'symbol' ? short(g.path) : undefined),
          full: pathOf(g),
          color: g ? colorOf(g) : '#94a3b8',
          fileId: g?.kind === 'file' ? g.id : g?.kind === 'symbol' ? `file:${g.path}` : undefined,
          onOpen: onOpenFile,
          code:
            g?.kind === 'file'
              ? { fileId: g.id }
              : g?.kind === 'symbol' && g.path
                ? { fileId: `file:${g.path}`, symbolId: g.id }
                : undefined,
          onCode: setCode,
        } satisfies Data,
      });

    clients.forEach((id) => fileNode(id, COL.client, clientY.get(id) ?? 0, 'c', idx.byId.get(id)));
    handlers.forEach((id) => fileNode(id, COL.handler, handlerY.get(id) ?? 0, 'r', idx.byId.get(id)));
    // an empty column would look broken: say why it is empty
    const note = (x: number, text: string) =>
      ns.push({
        id: `note:${x}`,
        type: 'note',
        position: { x, y: 0 },
        data: { text },
        draggable: false,
        selectable: false,
      });
    if (!showGroups && !(subs && !endpoints.length)) {
      if (!clients.length) note(COL.client, 'No callers found in this project.');
      if (!handlers.length) note(COL.handler, 'No handlers found.');
    }
    if (showGroups) {
      // the page of all groups: a grid of boxes (a single column when there are few)
      const cols = groups.length > 12 ? 3 : groups.length > 6 ? 2 : 1;
      groups.forEach((g, i) =>
        ns.push({
          id: `g:${g.key}`,
          type: 'apigroup',
          position: { x: (i % cols) * 330, y: Math.floor(i / cols) * 104 },
          data: {
            gkey: g.key,
            label: g.label,
            count: g.ids.length,
            methods: g.methods,
            onOpen: openTab,
          } satisfies GroupData,
          draggable: false,
        }),
      );
    }
    for (const h of heads)
      ns.push({
        id: `s:${foldKey(h.sg.key)}`,
        type: 'subhead',
        position: { x: COL.endpoint, y: h.y },
        data: {
          label: h.sg.label,
          count: h.sg.ids.length,
          folded: h.folded,
          onToggle: () => toggleFold(foldKey(h.sg.key)),
        } satisfies SubHeadData,
        draggable: false,
      });
    const callers = new Map<string, number>();
    for (const e of calls) callers.set(e.to, (callers.get(e.to) ?? 0) + 1);
    endpoints.forEach((e) => {
      const [method, ...rest] = e.name.split(' ');
      const kind = e.symKind;
      ns.push({
        id: e.id,
        type: 'api',
        position: {
          x: COL.endpoint,
          y: yOf.get(e.id) ?? 0,
        },
        data: {
          title: shortPath?.has(e.id) ? inGroup(shortPath.get(e.id)!) : rest.join(' '),
          full: rest.join(' '),
          badge: method,
          color: kind === 'route' ? (METHOD_COLOR[method] ?? '#64748b') : '#f43f5e',
          sub:
            kind === 'route'
              ? undefined
              : kind === 'external-api'
                ? 'another service'
                : 'no matching server route found',
          pill:
            kind === 'route' && callers.get(e.id)
              ? `${callers.get(e.id)} caller${callers.get(e.id) === 1 ? '' : 's'}`
              : undefined,
          dashed: kind !== 'route',
          code: handlerCode(e.id),
          onCode: setCode,
        } satisfies Data,
      });
    });

    // search "pick": keep the chosen endpoint and everything wired to it bright, dim the rest
    const hl = highlight && epIndex.has(highlight.id) ? highlight.id : undefined;
    const lit = new Set<string>();
    if (hl) {
      lit.add(hl);
      for (const e of calls) if (e.to === hl) lit.add(`c:${e.from}`);
      for (const e of handles) if (e.from === hl) lit.add(`r:${e.to}`);
    }
    const dim = (id: string) => (hl && !lit.has(id) ? { opacity: 0.18 } : undefined);
    for (const nd of ns)
      if (nd.type === 'api')
        nd.style = { ...nd.style, ...dim(nd.id), ...(nd.id === hl ? { filter: 'drop-shadow(0 0 10px #f59e0b)' } : {}) };

    const es: Edge[] = [
      ...calls.map((e) => ({
        id: `c:${e.from}>${e.to}`,
        source: `c:${e.from}`,
        target: e.to,
        animated: false,
        style: {
          stroke: colorOf(idx.byId.get(e.from)!),
          strokeWidth: 2,
          strokeDasharray: e.confidence === 'heuristic' ? '6 4' : undefined,
          ...dim(`c:${e.from}`),
          ...(hl && e.to !== hl ? { opacity: 0.12 } : {}),
        },
      })),
      ...handles.map((e) => ({
        id: `r:${e.from}>${e.to}`,
        source: e.from,
        target: `r:${e.to}`,
        style: {
          stroke: METHOD_COLOR[idx.byId.get(e.from)!.name.split(' ')[0]] ?? '#64748b',
          strokeWidth: 2,
          ...(hl && e.from !== hl ? { opacity: 0.12 } : {}),
        },
      })),
    ];
    return { nodes: ns, edges: es, count: matching.length, total: allEndpoints.length };
  }, [idx, onOpenFile, f, highlight, base, current, openTab, folded, toggleFold]);

  if (!count && total > 0)
    return (
      <div className="msg">
        <span className="big">🙈</span>
        <b>All {total} endpoints are hidden by your filters.</b>
        <br />
        Open ⚙ Filters to bring them back.
      </div>
    );
  if (!count)
    return (
      <div className="msg">
        <span className="big">🌐</span>
        <b>No API endpoints found (yet).</b>
        <br />
        This view lights up when your code has server routes (Express, Flask, FastAPI, Go net/http, gin…) or calls to
        them (fetch, axios, requests, http.Get…).
      </div>
    );
  return (
    <div className="flow">
      <ReactFlow
        key={current?.key ?? 'all'}
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        fitView
        fitViewOptions={{ padding: FIT_PAD }}
        onInit={(i) => {
          flow.current = i;
        }}
        minZoom={0.15}
        nodesConnectable={false}
        proOptions={{ hideAttribution: true }}
      >
        <Background gap={24} />
        <Controls showInteractive={false} showFitView={false} />
      </ReactFlow>
      <CenterButton
        onClick={() =>
          flow.current?.fitView({
            padding: FIT_PAD,
            duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 400,
          })
        }
      />
      {grouped && (
        <div className="apitabs" role="tablist">
          <button className={`apitab ${current ? '' : 'on'}`} role="tab" onClick={() => setActive('all')}>
            All groups <span className="n">{groups.length}</span>
          </button>
          {openTabs.map((k) => {
            const g = groups.find((x) => x.key === k)!;
            return (
              <span key={k} className={`apitab ${current?.key === k ? 'on' : ''}`}>
                <button role="tab" onClick={() => setActive(k)}>
                  {g.label} <span className="n">{g.ids.length}</span>
                </button>
                <button
                  className="x"
                  aria-label={`Close ${g.label}`}
                  title="Close this tab"
                  onClick={() => closeTab(k)}
                >
                  ×
                </button>
              </span>
            );
          })}
        </div>
      )}
      {code && (
        <CodeDrawer idx={idx} info={code} onClose={() => setCode(undefined)} onBlast={onBlast} onPath={onPath} />
      )}
      <button
        className="apihelp-btn"
        aria-label="What the lines and colours mean"
        title="What the lines and colours mean"
        aria-expanded={help}
        onClick={() => setHelp((h) => !h)}
      >
        ?
      </button>
      {help && (
        <div className="apihelp" role="note">
          <div>Solid line: a sure match · dashed: inferred</div>
          <div>Red dashed box: called, but no matching server route</div>
          <div>
            Click a file to open it in Relations · {'</>'} shows its code
            {grouped && !current && ' · click a group to open it'}
          </div>
        </div>
      )}
    </div>
  );
}
