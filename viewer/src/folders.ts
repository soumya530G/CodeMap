import type { GNode, Index } from './data.js';

/** File-to-file links, both ways: `deps` = files a file uses, `rdeps` = files that use it. Built from imports and uses; externals and self-links are left out. */
export interface FileGraph {
  deps: Map<string, Set<string>>;
  rdeps: Map<string, Set<string>>;
}
const graphs = new WeakMap<Index, FileGraph>();
export function fileGraph(idx: Index): FileGraph {
  const hit = graphs.get(idx);
  if (hit) return hit;
  const deps = new Map<string, Set<string>>(),
    rdeps = new Map<string, Set<string>>();
  const link = (from: string, to: string) => {
    if (from === to) return;
    (deps.get(from) ?? deps.set(from, new Set()).get(from)!).add(to);
    (rdeps.get(to) ?? rdeps.set(to, new Set()).get(to)!).add(from);
  };
  for (const [from, edges] of idx.imports)
    for (const e of edges) if (idx.byId.get(e.to)?.kind === 'file') link(from, e.to);
  for (const [from, edges] of idx.uses)
    for (const e of edges) {
      const s = idx.byId.get(e.to);
      if (s?.path && idx.byId.get(`file:${s.path}`)?.kind === 'file') link(from, `file:${s.path}`);
    }
  const g = { deps, rdeps };
  graphs.set(idx, g);
  return g;
}

/** Folders that hold at least one code file, and the code files (those with a language: what the progress count uses) directly in / below a folder. */
const below = new WeakMap<Index, Map<string, string[]>>();
export function codeFilesUnder(idx: Index, dirId: string): string[] {
  const memo = below.get(idx) ?? below.set(idx, new Map()).get(idx)!;
  const hit = memo.get(dirId);
  if (hit) return hit;
  const out: string[] = [];
  for (const c of idx.children.get(dirId) ?? []) {
    const n = idx.byId.get(c);
    if (n?.kind === 'file' && n.lang) out.push(c);
    else if (n?.kind === 'dir') out.push(...codeFilesUnder(idx, c));
  }
  memo.set(dirId, out);
  return out;
}
export const directFiles = (idx: Index, dirId: string) =>
  (idx.children.get(dirId) ?? [])
    .filter((c) => {
      const n = idx.byId.get(c);
      return n?.kind === 'file' && !!n.lang;
    })
    .sort((a, b) => idx.byId.get(a)!.name.localeCompare(idx.byId.get(b)!.name));
export const subDirs = (idx: Index, dirId: string) =>
  (idx.children.get(dirId) ?? [])
    .filter((c) => idx.byId.get(c)?.kind === 'dir' && codeFilesUnder(idx, c).length > 0)
    .sort((a, b) => idx.byId.get(a)!.name.localeCompare(idx.byId.get(b)!.name));

/** Every folder (at any depth) inside a folder. */
export function allSubDirs(idx: Index, dirId: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const s of subDirs(idx, d)) {
      out.push(s);
      walk(s);
    }
  };
  walk(dirId);
  return out;
}

export interface FolderStats {
  files: number;
  usesOutside: number;
  usedByOutside: number;
}
/** "12 files · uses 5 files outside · used by 9 files outside" */
export function folderStats(idx: Index, dirId: string): FolderStats {
  const inside = new Set(codeFilesUnder(idx, dirId));
  const g = fileGraph(idx),
    uses = new Set<string>(),
    usedBy = new Set<string>();
  for (const f of inside) {
    for (const t of g.deps.get(f) ?? []) if (!inside.has(t)) uses.add(t);
    for (const t of g.rdeps.get(f) ?? []) if (!inside.has(t)) usedBy.add(t);
  }
  return { files: inside.size, usesOutside: uses.size, usedByOutside: usedBy.size };
}

/** The files of a folder most worth showing first when there are too many: the most connected. */
export function mostConnected(idx: Index, files: string[], n: number): string[] {
  const g = fileGraph(idx),
    weight = (f: string) => (g.deps.get(f)?.size ?? 0) + (g.rdeps.get(f)?.size ?? 0);
  return [...files].sort((a, b) => weight(b) - weight(a) || a.localeCompare(b)).slice(0, n);
}

// ---------- layout (pure: the same input always gives the same boxes) ----------
export const CELL_W = 176,
  CELL_H = 38,
  CELL_GAP = 10,
  PAD = 14,
  HEAD_H = 62,
  COL_GAP = 120,
  ROW_GAP = 40,
  MAX_COLS = 4;
export type ItemKind = 'panel' | 'chip' | 'mini';
export interface LayoutItem {
  id: string;
  kind: ItemKind;
  dirId?: string;
  fileId?: string;
  x: number;
  y: number;
  w: number;
  h: number;
}
/** Which folders are open; a folder maps to the files shown in it (undefined = all of its code files). */
export type Expanded = ReadonlyMap<string, readonly string[] | undefined>;
export const miniId = (fileId: string) => `mini:${fileId}`;

/**
 * Lay out a folder view: an open folder is a panel (title + a grid of mini boxes for its files and a small chip for each closed sub-folder);
 * open sub-folders become panels in the next column to the right, stacked under each other. Absolute positions, no overlaps.
 */
export function layoutFolders(idx: Index, rootId: string, expanded: Expanded): LayoutItem[] {
  const items: LayoutItem[] = [];
  /** places the folder's panel at (x, y); returns how tall everything it brought along is */
  const place = (dirId: string, x: number, y: number): number => {
    const shown = expanded.get(dirId);
    const files = shown ? directFiles(idx, dirId).filter((f) => shown.includes(f)) : directFiles(idx, dirId);
    const dirs = subDirs(idx, dirId);
    const closed = dirs.filter((d) => !expanded.has(d)); // an open sub-folder has its own panel: it takes no cell here
    const cells = closed.length + files.length;
    const cols = Math.min(MAX_COLS, Math.max(2, cells)),
      rows = Math.max(1, Math.ceil(cells / cols)); // (at least two wide, so the title and summary have room)
    const w = cols * CELL_W + (cols - 1) * CELL_GAP + 2 * PAD,
      h = HEAD_H + rows * (CELL_H + CELL_GAP) + PAD - CELL_GAP + 4;
    items.push({ id: dirId, kind: 'panel', dirId, x, y, w, h });
    [...closed.map((d) => ({ d })), ...files.map((f) => ({ f }))].forEach((c, i) => {
      const cx = x + PAD + (i % cols) * (CELL_W + CELL_GAP),
        cy = y + HEAD_H + Math.floor(i / cols) * (CELL_H + CELL_GAP);
      if ('d' in c) items.push({ id: c.d, kind: 'chip', dirId: c.d, x: cx, y: cy, w: CELL_W, h: CELL_H });
      else items.push({ id: miniId(c.f), kind: 'mini', fileId: c.f, x: cx, y: cy, w: CELL_W, h: CELL_H });
    });
    let next = y,
      used = h;
    for (const d of dirs)
      if (expanded.has(d)) {
        const sub = place(d, x + w + COL_GAP, next);
        next += sub + ROW_GAP;
        used = Math.max(used, next - ROW_GAP - y);
      }
    return used;
  };
  place(rootId, 0, 0);
  return items;
}

/** What a related file stands for on screen: its mini box, else the closed folder chip that holds it, else nothing (it is outside this view). */
export function representative(idx: Index, fileId: string, visible: ReadonlySet<string>): string | undefined {
  if (visible.has(miniId(fileId))) return miniId(fileId);
  let n: GNode | undefined = idx.byId.get(fileId);
  let path = n?.path ?? '';
  while (path.includes('/')) {
    path = path.slice(0, path.lastIndexOf('/'));
    if (visible.has(`dir:${path}`)) return `dir:${path}`;
  }
  return visible.has('dir:.') ? 'dir:.' : undefined;
}
