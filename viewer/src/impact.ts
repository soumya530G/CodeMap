import type { Blast, Confidence, PathResult, QueryIndex } from '../../src/shared/query.js';
import type { TraceFrame } from '../../src/shared/trace.js';
import { isTestFile } from './data.js';

/**
 * The Impact page: the answers to "what breaks if I change X" and "how does A reach B", laid out as small boxes in columns.
 * Pure (no React), so it can be tested: the same answer always gives the same boxes.
 */
export const IW = 214,
  IH = 48,
  IGAP_Y = 12,
  ICOL_GAP = 118,
  ICAP = 40;

export interface INode {
  id: string;
  kind: 'target' | 'affected' | 'endpoint' | 'step' | 'more';
  label: string;
  sub: string;
  confidence: Confidence;
  col: number;
  line?: number;
  layer?: number;
  hidden?: number;
  x: number;
  y: number;
  w: number;
  h: number;
  real?: string;
}
export interface IEdge {
  id: string;
  from: string;
  to: string;
  confidence: Confidence;
  label?: string;
} // from DEPENDS ON to (a caller points at what it calls)
export interface IHead {
  id: string;
  text: string;
  x: number;
  y: number;
}
export interface ImpactLayout {
  nodes: INode[];
  edges: IEdge[];
  heads: IHead[];
  headline: string;
  detail: string;
}

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
export const impactId = (id: string) => `impact:${id}`;

function describe(ix: QueryIndex, id: string): { label: string; sub: string } {
  const n = ix.byId.get(id);
  if (!n) return { label: id, sub: '' };
  if (n.kind === 'file') return { label: n.name, sub: n.path ?? '' };
  if (n.kind === 'endpoint') return { label: n.name, sub: 'route' };
  return { label: n.name, sub: `${n.path ?? ''}${n.line ? `:${n.line}` : ''}` };
}

/** Columns left to right: what you change, then the things that use it, then what uses those...; routes last. */
export function layoutBlast(ix: QueryIndex, b: Blast, expanded: ReadonlySet<number> = new Set()): ImpactLayout {
  const nodes: INode[] = [],
    edges: IEdge[] = [],
    heads: IHead[] = [];
  const t = describe(ix, b.target);
  const shown = new Set<string>([b.target]);
  // asking about a file also means everything defined in it: a user reached "through" one of its functions hangs off the file box
  const inside = new Set<string>(
    b.target.startsWith('file:') ? (ix.symbolsOf?.get(b.target) ?? []).map((s) => s.id) : [],
  );
  const parentOf = (id: string) => (shown.has(id) ? id : inside.has(id) ? b.target : undefined);
  nodes.push({
    id: impactId(b.target),
    kind: 'target',
    ...t,
    confidence: 'exact',
    col: 0,
    x: 0,
    y: 0,
    w: IW,
    h: IH,
    real: b.target,
  });
  const cols: INode[][] = [[nodes[0]]];
  b.layers.forEach((layer, i) => {
    const col = i + 1;
    // show first the ones whose parent is on screen (so every box has a line to something), then the rest, up to the cap
    const withParent = layer.filter((a) => parentOf(a.viaId)),
      orphans = layer.filter((a) => !parentOf(a.viaId));
    const ordered = [...withParent, ...orphans];
    const limit = expanded.has(i) ? ordered.length : ICAP;
    const visible = ordered.slice(0, limit);
    const column: INode[] = [];
    for (const a of visible) {
      shown.add(a.id);
      const n: INode = {
        id: impactId(a.id),
        kind: 'affected',
        ...describe(ix, a.id),
        confidence: a.confidence,
        col,
        layer: i,
        x: 0,
        y: 0,
        w: IW,
        h: IH,
        real: a.id,
      };
      column.push(n);
      const parent = parentOf(a.viaId);
      if (parent)
        edges.push({
          id: `ie:${a.id}>${parent}`,
          from: impactId(a.id),
          to: impactId(parent),
          confidence: a.confidence,
        });
    }
    if (ordered.length > visible.length)
      column.push({
        id: impactId(`more:${i}`),
        kind: 'more',
        label: `+ ${ordered.length - visible.length} more`,
        sub: 'click to show',
        confidence: 'exact',
        col,
        layer: i,
        hidden: ordered.length - visible.length,
        x: 0,
        y: 0,
        w: IW,
        h: IH,
      });
    nodes.push(...column);
    cols.push(column);
  });
  // routes whose handler is affected: one more column
  const routeCol = b.layers.length + 1;
  if (b.endpoints.length) {
    const column: INode[] = [];
    for (const ep of b.endpoints) {
      const n: INode = {
        id: impactId(ep.id),
        kind: 'endpoint',
        ...describe(ix, ep.id),
        confidence: ep.confidence,
        col: routeCol,
        x: 0,
        y: 0,
        w: IW,
        h: IH,
        real: ep.id,
      };
      column.push(n);
      const handler = ix.handlerOf.get(ep.id);
      const hit =
        handler && parentOf(handler)
          ? parentOf(handler)
          : handler?.startsWith('file:')
            ? [...shown].find((s) => s.startsWith('sym:') && ix.byId.get(s)?.path === ix.byId.get(handler)?.path)
            : undefined;
      if (hit)
        edges.push({ id: `ie:${ep.id}>${hit}`, from: impactId(ep.id), to: impactId(hit), confidence: ep.confidence });
    }
    nodes.push(...column);
    cols.push(column);
  }
  // positions: each column stacked top to bottom, centred on the tallest one
  const colH = (c: INode[]) => c.length * IH + Math.max(0, c.length - 1) * IGAP_Y;
  const tallest = Math.max(...cols.map(colH));
  cols.forEach((c, i) => {
    const x = i * (IW + ICOL_GAP),
      top = (tallest - colH(c)) / 2;
    c.forEach((n, k) => {
      n.x = x;
      n.y = top + k * (IH + IGAP_Y);
    });
    const text =
      i === 0
        ? 'what you change'
        : i === cols.length - 1 && b.endpoints.length
          ? `routes (${b.endpoints.length})`
          : `${i === 1 ? 'use it directly' : `${i} steps away`} (${b.layers[i - 1]?.length ?? 0})`;
    heads.push({ id: `ihead:${i}`, text, x, y: -34 });
  });
  const fns = b.layers.flat().filter((a) => a.id.startsWith('sym:')).length;
  const total = b.layers.flat().length;
  const headline =
    total === 0
      ? 'Nothing else depends on it, as far as CodeMap can see.'
      : `${plural(total, 'thing')} depend${total === 1 ? 's' : ''} on it${fns !== total ? ` (${plural(fns, 'function')})` : ''}, in ${plural(b.files.length, 'file')}${b.endpoints.length ? `, and ${plural(b.endpoints.length, 'route')} would change` : ''}`;
  const detail = [
    b.clients.length ? `${plural(b.clients.length, 'file')} call${b.clients.length === 1 ? 's' : ''} those routes` : '',
    b.truncated ? 'The chain goes deeper than shown.' : '',
    b.layers.flat().some((a) => a.confidence === 'heuristic') ? 'Dashed boxes are best guesses.' : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return { nodes, edges, heads, headline, detail };
}

/** One row of boxes, left to right: A, what A uses, ..., B. With no path, the other direction if there is one, else just the two ends. */
export function layoutPath(ix: QueryIndex, p: PathResult, fromId: string, toId: string): ImpactLayout {
  const nodes: INode[] = [],
    edges: IEdge[] = [],
    heads: IHead[] = [];
  const steps = p.found ? p.steps : (p.reverse ?? []);
  const ends = p.found ? [fromId, toId] : p.reverse ? [toId, fromId] : [fromId, toId];
  const ids = steps.length ? [steps[0].from, ...steps.map((s) => s.to)] : ends;
  ids.forEach((id, i) => {
    const kind = i === 0 || i === ids.length - 1 ? 'step' : 'step';
    nodes.push({
      id: impactId(`${i}:${id}`),
      kind,
      ...describe(ix, id),
      confidence: 'exact',
      col: i,
      x: i * (IW + ICOL_GAP),
      y: 0,
      w: IW,
      h: IH,
      real: id,
    });
    heads.push({
      id: `ihead:${i}`,
      text: i === 0 ? (p.found || !p.reverse ? 'from' : 'starts here') : i === ids.length - 1 ? 'to' : `step ${i}`,
      x: i * (IW + ICOL_GAP),
      y: -34,
    });
  });
  steps.forEach((s, i) =>
    edges.push({
      id: `ie:${i}`,
      from: nodes[i].id,
      to: nodes[i + 1].id,
      confidence: s.confidence,
      label: `${s.kind === 'imports' ? 'imports' : 'uses'}${s.line ? ` · line ${s.line}` : ''}`,
    }),
  );
  const a = describe(ix, fromId).label,
    b = describe(ix, toId).label;
  const headline = p.found
    ? `${a} reaches ${b} in ${plural(steps.length, 'step')}`
    : p.reverse
      ? `No path from ${a} to ${b}. The other way round, ${b} reaches ${a} in ${plural(p.reverse.length, 'step')}.`
      : `No path between ${a} and ${b}, in either direction.`;
  const detail =
    p.found && steps.some((s) => s.confidence === 'heuristic')
      ? 'Dashed links are best guesses.'
      : p.found
        ? ''
        : 'Only direct references are followed: calls through interfaces or dynamic code are invisible.';
  return { nodes, edges, heads, headline, detail };
}

/** A pasted error trace: the frames in your code as one row of boxes, in call order; the red box is where it failed. */
export function layoutTrace(ix: QueryIndex, frames: TraceFrame[], skipped: number): ImpactLayout {
  const nodes: INode[] = [],
    edges: IEdge[] = [],
    heads: IHead[] = [];
  frames.forEach((f, i) => {
    const id = f.symbolId ?? f.fileId,
      last = i === frames.length - 1,
      d = describe(ix, id);
    nodes.push({
      id: impactId(`${i}:${id}`),
      kind: last ? 'target' : 'step',
      label: d.label,
      sub: `${f.path}:${f.line}`,
      confidence: 'exact',
      col: i,
      line: f.line,
      x: i * (IW + ICOL_GAP),
      y: 0,
      w: IW,
      h: IH,
      real: id,
    });
    heads.push({
      id: `ihead:${i}`,
      text: last ? 'it failed here' : i === 0 ? 'started here' : `then`,
      x: i * (IW + ICOL_GAP),
      y: -34,
    });
    if (i > 0)
      edges.push({
        id: `ie:${i}`,
        from: nodes[i - 1].id,
        to: nodes[i].id,
        confidence: 'exact',
        label: `calls · line ${frames[i - 1].line}`,
      });
  });
  const suspect = frames[frames.length - 1];
  const headline = frames.length
    ? `Error trace: ${plural(frames.length, 'step')} in your code, ending in ${describe(ix, suspect.symbolId ?? suspect.fileId).label}`
    : 'None of the files in this trace are in this project';
  const detail = frames.length
    ? `The red box is where it failed (${suspect.path}, line ${suspect.line}). ${skipped ? `${plural(skipped, 'library frame')} skipped. ` : ''}Click </> to read the failing line.`
    : '';
  return { nodes, edges, heads, headline, detail };
}

/** The same answer without anything that lives in a test file (what the Test files filter hides). */
export function withoutTestHits(ix: QueryIndex, b: Blast): Blast {
  const real = (id: string) => !isTestFile(ix.byId.get(id)?.path);
  const layers = b.layers.map((l) => l.filter((a) => real(a.id)));
  while (layers.length && !layers[layers.length - 1].length) layers.pop();
  return {
    ...b,
    layers,
    files: b.files.filter((f) => !isTestFile(f)),
    clients: b.clients.filter((f) => !isTestFile(f.replace(/^file:/, ''))),
  };
}
