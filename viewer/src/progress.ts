import type { Index } from './data.js';

/**
 * "Explored" progress. A file counts once you've opened its box. Only code files count (a README you open isn't progress,
 * and a project's total shouldn't include logs or images). Folders show how many of their code files you've opened.
 */
export interface Progress {
  filesUnder: Map<string, string[]>;   // dir id (including 'dir:.') -> code file ids anywhere below it
  total: number;                       // all code files
}

const parentDirs = (path: string): string[] => {
  const parts = path.split('/');
  const out = ['dir:.'];
  for (let i = 1; i < parts.length; i++) out.push(`dir:${parts.slice(0, i).join('/')}`);
  return out;                          // 'a/b/c.go' -> dir:., dir:a, dir:a/b
};

export function buildProgress(idx: Index): Progress {
  const filesUnder = new Map<string, string[]>();
  let total = 0;
  for (const n of idx.g.nodes) {
    if (n.kind !== 'file' || !n.lang || !n.path) continue;
    total++;
    for (const d of parentDirs(n.path)) (filesUnder.get(d) ?? filesUnder.set(d, []).get(d)!).push(n.id);
  }
  return { filesUnder, total };
}

export function dirProgress(p: Progress, explored: ReadonlySet<string>, dirId: string): { done: number; total: number } {
  const files = p.filesUnder.get(dirId) ?? [];
  let done = 0;
  for (const f of files) if (explored.has(f)) done++;
  return { done, total: files.length };
}

export const exploredCount = (p: Progress, explored: ReadonlySet<string>) => dirProgress(p, explored, 'dir:.').done;

/**
 * Folders that are now fully explored and haven't been celebrated yet, deepest first (so finishing the last file of
 * `a/b` celebrates `a/b` before `a`). A folder needs at least 2 code files to be worth a party.
 */
export function newlyCompleted(p: Progress, explored: ReadonlySet<string>, celebrated: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const [dir, files] of p.filesUnder) {
    if (files.length < 2 || celebrated.has(dir)) continue;
    if (files.every(f => explored.has(f))) out.push(dir);
  }
  const depth = (d: string) => (d === 'dir:.' ? 0 : d.split('/').length);
  return out.sort((a, b) => depth(b) - depth(a) || (a < b ? -1 : 1));
}
