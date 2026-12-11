import { useContext, useMemo, useRef, useState } from 'react';
import { ReactFlow, Background, Controls, Handle, Position, type Node, type Edge, type NodeProps } from '@xyflow/react';
import { colorOf, type GNode, type Index } from './data';
import { FiltersContext } from './filters';
import { ColorModeContext } from './colormode';
import { CodeDrawer, type CodeInfo } from './CodeDrawer';
import { useCodeTabs } from './codetabs';
import { CenterButton } from './CenterButton';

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
      className={`apinode ${data.fileId ? 'file' : ''} ${data.dashed ? 'dashed' : ''}`}
      style={{ borderColor: data.color }}
      onClick={() => data.fileId && data.onOpen?.(data.fileId)}
      title={data.fileId ? 'Open in Relations' : undefined}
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
        {data.title}
      </div>
      {data.sub && <div className="s">{data.sub}</div>}
      <Handle type="source" position={Position.Right} style={{ background: data.color }} />
    </div>
  );
}
const nodeTypes = {
  api: ApiNode,
  note: ({ data }: NodeProps<Node<{ text: string }>>) => <div className="colnote">{data.text}</div>,
  head: ({ data }: NodeProps<Node<{ label: string }>>) => <div className="colhead">{data.label}</div>,
};

const COL = { client: 0, endpoint: 470, handler: 940 };
const ROW = 88;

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
  const flow = useRef<{ fitView: (o?: { padding?: number; duration?: number }) => unknown }>(undefined);
  const f = useContext(FiltersContext);
  const mode = useContext(ColorModeContext);
  const { nodes, edges, count, total } = useMemo(() => {
    const allEndpoints = idx.g.nodes.filter((n) => n.kind === 'endpoint');
    const text = f.apiText.trim().toLowerCase();
    const endpoints = allEndpoints
      .filter((n) => !f.hideMethods.includes(n.name.split(' ')[0]))
      .filter((n) => n.symKind === 'route' || (n.symKind === 'unmatched' ? f.showUnmatched : f.showExternalApi))
      .filter((n) => !text || n.name.toLowerCase().includes(text))
      .sort(
        (a, b) =>
          a.name.replace(/^\w+ /, '').localeCompare(b.name.replace(/^\w+ /, '')) || a.name.localeCompare(b.name),
      );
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
    head('📞 Who calls it', COL.client);
    head('🌐 Endpoints', COL.endpoint);
    head('⚙️ Who handles it', COL.handler);

    const fileNode = (id: string, x: number, y: number, role: string, g: GNode | undefined, sub?: string) =>
      ns.push({
        id: `${role}:${id}`,
        type: 'api',
        position: { x, y },
        data: {
          title: g?.kind === 'symbol' ? g.name : (g?.path ?? id),
          sub: sub ?? (g?.kind === 'symbol' ? g.path : g?.lang),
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

    clients.forEach((id, i) => fileNode(id, COL.client, i * ROW, 'c', idx.byId.get(id)));
    handlers.forEach((id, i) => fileNode(id, COL.handler, i * ROW, 'r', idx.byId.get(id)));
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
    if (!clients.length) note(COL.client, 'No callers found in this project.');
    if (!handlers.length) note(COL.handler, 'No handlers found.');
    const scale = Math.max(clients.length, handlers.length, endpoints.length) * ROW;
    endpoints.forEach((e, i) => {
      const [method, ...rest] = e.name.split(' ');
      const kind = e.symKind;
      ns.push({
        id: e.id,
        type: 'api',
        position: {
          x: COL.endpoint,
          y: endpoints.length > 1 ? (i / (endpoints.length - 1)) * Math.max(scale - ROW, 0) : 0,
        },
        data: {
          title: rest.join(' '),
          badge: method,
          color: kind === 'route' ? (METHOD_COLOR[method] ?? '#64748b') : '#f43f5e',
          sub:
            kind === 'route' ? e.path : kind === 'external-api' ? 'another service' : 'no matching server route found',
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
    return { nodes: ns, edges: es, count: endpoints.length, total: allEndpoints.length };
  }, [idx, onOpenFile, f, highlight, mode]);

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
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        fitView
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
            padding: 0.15,
            duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 400,
          })
        }
      />
      {code && (
        <CodeDrawer idx={idx} info={code} onClose={() => setCode(undefined)} onBlast={onBlast} onPath={onPath} />
      )}
      <div className="hint" style={{ left: 60 }}>
        Solid line: a sure match · dashed: a best guess · red dashed box: called, but no matching server route · click a
        file to open it · {'</>'} shows its code
      </div>
    </div>
  );
}
