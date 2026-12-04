import type { Index } from './data';

/** One line of a box: something this file uses (a name from another file, a whole-file import, a package...). */
export interface Row {
  key: string;
  label: string; // imported name, or "the whole file"
  targetId: string;
  symbol?: string; // defined-symbol name in target, when resolved
  lines: number[];
  heuristic: boolean;
  samePkg?: boolean; // Go: defined in another file of the same package (no import)
}

/** Everything file `fileId` uses from elsewhere, in the order it appears in the file (filters are applied by the caller). */
export function buildRows(idx: Index, fileId: string): Row[] {
  const rows: Row[] = [];
  // 1) one row per imported symbol we could pin to its definition
  const covered = new Set<string>();
  for (const u of idx.uses.get(fileId) ?? []) {
    const s = idx.byId.get(u.to);
    if (!s) continue;
    covered.add(s.name);
    rows.push({
      key: u.to,
      label: s.name,
      targetId: `file:${s.path}`,
      symbol: s.name,
      lines: u.lines ?? [],
      heuristic: u.confidence === 'heuristic',
      samePkg: u.samePkg,
    });
  }
  // 2) imports (or parts of imports) we couldn't resolve to a definition: whole-module, default, external, etc.
  for (const e of idx.imports.get(fileId) ?? []) {
    if (!idx.byId.has(e.to)) continue;
    const rest = (e.names ?? []).filter((n) => !covered.has(n));
    if ((e.names ?? []).length > 0 && rest.length === 0) continue;
    if ((e.names ?? []).length === 0 && rows.some((r) => r.targetId === e.to)) continue; // e.g. <link> already shown via its .class rows
    rows.push({
      key: `${e.to}#mod`,
      label: rest.length ? rest.join(', ') : 'the whole file',
      targetId: e.to,
      lines: e.lines ?? [],
      heuristic: e.confidence === 'heuristic',
    });
  }
  rows.sort((a, b) => (a.lines[0] ?? 0) - (b.lines[0] ?? 0));
  return rows;
}
