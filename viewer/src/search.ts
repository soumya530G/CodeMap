import type { Graph } from './data.js';

export type ItemKind = 'file' | 'symbol' | 'dir' | 'endpoint';
export interface Item {
  id: string;
  kind: ItemKind;
  label: string;
  sub: string;
  key: string;
  nameLower: string;
}
export interface Hit extends Item {
  score: number;
}

const KIND_BONUS: Record<ItemKind, number> = { file: 5, endpoint: 4, symbol: 3, dir: 1 };

/** Flatten the graph into searchable items (files, symbols, folders, API endpoints). */
export function buildItems(g: Graph): Item[] {
  const out: Item[] = [];
  for (const n of g.nodes) {
    let kind: ItemKind | undefined,
      sub = '';
    if (n.kind === 'file') {
      kind = 'file';
      sub = n.path ?? '';
    } else if (n.kind === 'symbol') {
      kind = 'symbol';
      sub = `${n.symKind ?? ''} · ${n.path ?? ''}`;
    } else if (n.kind === 'dir' && n.path) {
      kind = 'dir';
      sub = n.path;
    } else if (n.kind === 'endpoint') {
      kind = 'endpoint';
      sub = n.path ?? n.symKind ?? '';
    }
    if (!kind) continue;
    out.push({
      id: n.id,
      kind,
      label: n.name,
      sub,
      key: `${n.name} ${sub}`.toLowerCase(),
      nameLower: n.name.toLowerCase(),
    });
  }
  return out;
}

const isSubsequence = (q: string, s: string) => {
  let i = 0;
  for (const ch of s) if (ch === q[i] && ++i === q.length) return true;
  return q.length === 0;
};

function scoreOne(it: Item, q: string, tokens: string[]): number {
  let s = 0;
  const path = it.kind === 'file' || it.kind === 'dir' ? it.sub.toLowerCase() : '';
  if (path && (path === q || path.endsWith('/' + q)))
    s = 98; // typed an exact path (or its tail)
  else if (it.nameLower === q) s = 100;
  else if (it.nameLower.startsWith(q)) s = 80;
  else if (it.nameLower.includes(q))
    s = 60 + (/[^a-z0-9]/.test(it.nameLower[it.nameLower.indexOf(q) - 1] ?? ' ') ? 5 : 0);
  else if (tokens.every((t) => it.key.includes(t)))
    s = it.kind === 'symbol' ? 20 : 40; // in name or path; a symbol that only matches via its file's path is weak
  // fuzzy (letters in order) only for names of similar length: in a big project almost any long name contains "servehttp" as a subsequence
  else if (q.length >= 3 && it.nameLower.length <= q.length * 3 + 4 && isSubsequence(q, it.nameLower)) s = 10;
  else return 0;
  return s + KIND_BONUS[it.kind] - it.label.length * 0.05;
}

/** Deterministic ranking: exact > prefix > substring > all-words > fuzzy; ties broken by id. */
export function search(items: Item[], query: string, limit = 30): Hit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const tokens = q.split(/\s+/);
  const hits: Hit[] = [];
  for (const it of items) {
    const score = scoreOne(it, q, tokens);
    if (score > 0) hits.push({ ...it, score });
  }
  hits.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
  return hits.slice(0, limit);
}
