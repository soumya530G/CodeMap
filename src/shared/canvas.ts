/**
 * The Relations canvas as it is kept across a reload: which boxes are open and where, how they are joined, the folders opened on the Map,
 * the trail and the camera. Small and plain on purpose (ids and numbers only); the boxes themselves are rebuilt from the project when it loads.
 */
export interface SavedCanvas {
  v: 1;
  focus: { id: string; sym?: string };
  page: 'map' | 'files';
  trail: { stops: { id: string; sym?: string }[]; index: number };
  files: { id: string; x: number; y: number }[];
  links: { id: string; s: string; sh: string; t: string; th: string; d?: 1 }[];
  folders?: { root: string; open: [string, string[] | null][] };
  views?: { map?: [number, number, number]; files?: [number, number, number] };
}

const MAX_STR = 1000;
const str = (x: unknown): x is string => typeof x === 'string' && x.length <= MAX_STR;
const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) < 1e7;
const plain = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/** Keep only what a canvas can contain, with the right types and sizes. Returns the cleaned canvas, or a message saying what is wrong. */
export function sanitizeCanvas(c: unknown): SavedCanvas | string {
  if (!plain(c) || c.v !== 1) return 'canvas must be an object with v: 1';
  if (!plain(c.focus) || !str(c.focus.id)) return 'canvas.focus needs an id';
  if (c.page !== 'map' && c.page !== 'files') return 'canvas.page must be "map" or "files"';
  if (!plain(c.trail) || !Array.isArray(c.trail.stops) || c.trail.stops.length > 40 || !num(c.trail.index))
    return 'canvas.trail is malformed';
  const stops = (c.trail.stops as unknown[]).map((s) =>
    plain(s) && str(s.id) ? { id: s.id, ...(str(s.sym) ? { sym: s.sym } : {}) } : undefined,
  );
  if (stops.some((s) => !s)) return 'canvas.trail.stops are malformed';
  if (!Array.isArray(c.files) || c.files.length > 500) return 'canvas.files must be a list of at most 500';
  const files = (c.files as unknown[]).map((f) =>
    plain(f) && str(f.id) && num(f.x) && num(f.y) ? { id: f.id, x: Math.round(f.x), y: Math.round(f.y) } : undefined,
  );
  if (files.some((f) => !f)) return 'canvas.files are malformed';
  if (!Array.isArray(c.links) || c.links.length > 3000) return 'canvas.links must be a list of at most 3000';
  const links = (c.links as unknown[]).map((l) =>
    plain(l) && str(l.id) && str(l.s) && str(l.sh) && str(l.t) && str(l.th)
      ? { id: l.id, s: l.s, sh: l.sh, t: l.t, th: l.th, ...(l.d ? { d: 1 as const } : {}) }
      : undefined,
  );
  if (links.some((l) => !l)) return 'canvas.links are malformed';
  const out: SavedCanvas = {
    v: 1,
    focus: { id: c.focus.id, ...(str(c.focus.sym) ? { sym: c.focus.sym } : {}) },
    page: c.page,
    trail: { stops: stops as { id: string; sym?: string }[], index: Math.max(0, Math.round(c.trail.index)) },
    files: files as SavedCanvas['files'],
    links: links as SavedCanvas['links'],
  };
  if (c.folders !== undefined) {
    const f = c.folders;
    if (!plain(f) || !str(f.root) || !Array.isArray(f.open) || f.open.length > 500)
      return 'canvas.folders is malformed';
    const open: [string, string[] | null][] = [];
    for (const o of f.open as unknown[]) {
      if (
        !Array.isArray(o) ||
        !str(o[0]) ||
        !(o[1] === null || (Array.isArray(o[1]) && o[1].length <= 400 && o[1].every(str)))
      )
        return 'canvas.folders.open is malformed';
      open.push([o[0], o[1] as string[] | null]);
    }
    out.folders = { root: f.root, open };
  }
  if (c.views !== undefined) {
    if (!plain(c.views)) return 'canvas.views is malformed';
    const views: NonNullable<SavedCanvas['views']> = {};
    for (const k of ['map', 'files'] as const) {
      const v = (c.views as Record<string, unknown>)[k];
      if (v === undefined) continue;
      if (!Array.isArray(v) || v.length !== 3 || !v.every(num)) return `canvas.views.${k} is malformed`;
      views[k] = [v[0], v[1], v[2]];
    }
    out.views = views;
  }
  return out;
}
