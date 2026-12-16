/**
 * "Tidy up": arrange boxes left to right along their arrows (like n8n's tidy), stack each column without overlap.
 *   1. columns: a box sits one column right of the boxes pointing at it (cycles are broken by ignoring the edge that closes them),
 *   2. order: inside a column, boxes are sorted by where their parents are, so arrows run roughly straight,
 *   3. spacing: boxes are stacked using their real heights, with a gap, and each tries to sit level with its parents,
 *   4. wrapping: a column taller than `maxColHeight` continues in a new lane to its right, so a hub with many children stays a sensible shape.
 * Pure and deterministic: same boxes and arrows in, same positions out.
 */
export interface LBox {
  id: string;
  height: number;
}
export interface LEdge {
  source: string;
  target: string;
}

export function tidyLayout(
  boxes: LBox[],
  edges: LEdge[],
  opts: { colWidth: number; gapX: number; gapY: number; maxColHeight?: number },
): Map<string, { x: number; y: number }> {
  const ids = boxes.map((b) => b.id);
  const known = new Set(ids);
  const height = new Map(boxes.map((b) => [b.id, b.height]));
  const out = new Map<string, string[]>(),
    parents = new Map<string, string[]>();
  for (const id of ids) {
    out.set(id, []);
    parents.set(id, []);
  }
  for (const e of edges) {
    if (e.source === e.target || !known.has(e.source) || !known.has(e.target)) continue;
    if (!out.get(e.source)!.includes(e.target)) {
      out.get(e.source)!.push(e.target);
      parents.get(e.target)!.push(e.source);
    }
  }

  // --- break cycles: DFS from boxes nobody points at (then from whatever is left); an edge back to the DFS stack is dropped
  const dropped = new Set<string>(); // "a>b"
  const state = new Map<string, 0 | 1 | 2>(); // 1 = on stack, 2 = done
  const dfs = (u: string) => {
    state.set(u, 1);
    for (const v of out.get(u)!) {
      if (state.get(v) === 1) dropped.add(`${u}>${v}`);
      else if (!state.get(v)) dfs(v);
    }
    state.set(u, 2);
  };
  for (const id of ids) if (parents.get(id)!.length === 0 && !state.get(id)) dfs(id);
  for (const id of ids) if (!state.get(id)) dfs(id);
  const par = (id: string) => parents.get(id)!.filter((p) => !dropped.has(`${p}>${id}`));

  // --- columns: longest path from the left, memoised
  const layer = new Map<string, number>();
  const colOf = (id: string): number => {
    const c = layer.get(id);
    if (c !== undefined) return c;
    layer.set(id, 0); // guard (the graph is acyclic after dropping)
    const ps = par(id);
    const v = ps.length ? 1 + Math.max(...ps.map(colOf)) : 0;
    layer.set(id, v);
    return v;
  };
  for (const id of ids) colOf(id);

  // --- rows: left to right, each column sorted by the parents' vertical centre, then stacked with real heights
  const pos = new Map<string, { x: number; y: number }>();
  const columns = new Map<number, string[]>();
  for (const id of ids) (columns.get(layer.get(id)!) ?? columns.set(layer.get(id)!, []).get(layer.get(id)!)!).push(id);
  const order = new Map(ids.map((id, i) => [id, i])); // original order breaks ties, keeping results stable
  const step = opts.colWidth + opts.gapX;
  let baseLane = 0; // lanes used by the columns to the left
  for (const col of [...columns.keys()].sort((a, b) => a - b)) {
    const members = columns.get(col)!;
    const want = (id: string) => {
      const ps = par(id).filter((p) => pos.has(p));
      return ps.length
        ? ps.reduce((s, p) => s + pos.get(p)!.y + height.get(p)! / 2, 0) / ps.length - height.get(id)! / 2
        : undefined;
    };
    members.sort((a, b) => (want(a) ?? Infinity) - (want(b) ?? Infinity) || order.get(a)! - order.get(b)!);
    let lane = 0,
      bottom = -Infinity,
      laneTop = 0,
      colTop: number | undefined;
    for (const id of members) {
      const h = height.get(id)!;
      let y = Math.max(
        want(id) ?? (bottom === -Infinity ? 0 : bottom + opts.gapY),
        bottom === -Infinity ? -Infinity : bottom + opts.gapY,
      );
      if (opts.maxColHeight !== undefined && bottom !== -Infinity && y + h - laneTop > opts.maxColHeight) {
        // too tall: start a new lane
        lane++;
        bottom = -Infinity;
        y = colTop ?? 0;
      }
      if (bottom === -Infinity) laneTop = y;
      colTop ??= y;
      pos.set(id, { x: (baseLane + lane) * step, y });
      bottom = y + h;
    }
    baseLane += lane + 1;
  }
  // --- clear lines: a line must not run behind a box that is not one of its two ends (it reads as if that box were connected).
  // A line is taken as straight from the right edge of its source to the left edge of its target (at the boxes' middle height); a box in a
  // column between them that it crosses is moved just above or below it (whichever is nearer), then the column is stacked again so boxes
  // do not overlap. A few passes; boxes only ever move up or down, so the columns stay where they are.
  const W = opts.colWidth,
    MARGIN = 18;
  for (let pass = 0; pass < 8; pass++) {
    let moved = false;
    for (const [s, targets] of out)
      for (const t of targets) {
        if (dropped.has(`${s}>${t}`)) continue;
        const ps = pos.get(s)!,
          pt = pos.get(t)!;
        const x1 = ps.x + W,
          x2 = pt.x;
        if (x2 - x1 < 1) continue; // same column (or backwards): nothing sits between them
        const y1 = ps.y + height.get(s)! / 2,
          y2 = pt.y + height.get(t)! / 2;
        const yAt = (x: number) => y1 + ((y2 - y1) * (x - x1)) / (x2 - x1);
        for (const id of ids) {
          if (id === s || id === t) continue;
          const p = pos.get(id)!;
          if (p.x < x1 - 1 || p.x + W > x2 + 1) continue; // only boxes that stand between the two ends
          const hb = height.get(id)!;
          const lo = Math.min(yAt(p.x), yAt(p.x + W)),
            hi = Math.max(yAt(p.x), yAt(p.x + W));
          if (hi < p.y - MARGIN || lo > p.y + hb + MARGIN) continue; // the line passes clear of it
          const up = lo - MARGIN - hb,
            down = hi + MARGIN;
          p.y = Math.abs(up - p.y) <= Math.abs(down - p.y) ? up : down;
          moved = true;
        }
      }
    if (!moved) break;
    const byX = new Map<number, string[]>();
    for (const id of ids) (byX.get(pos.get(id)!.x) ?? byX.set(pos.get(id)!.x, []).get(pos.get(id)!.x)!).push(id);
    for (const col of byX.values()) {
      col.sort((a, b) => pos.get(a)!.y - pos.get(b)!.y || order.get(a)! - order.get(b)!);
      let bottom = -Infinity;
      for (const id of col) {
        const p = pos.get(id)!;
        if (p.y < bottom + opts.gapY) p.y = bottom + opts.gapY;
        bottom = p.y + height.get(id)!;
      }
    }
  }
  // shift so the whole thing starts at y = 0
  const top = Math.min(...[...pos.values()].map((p) => p.y));
  if (isFinite(top)) for (const p of pos.values()) p.y -= top;
  return pos;
}
