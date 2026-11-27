/** "Did you mean…?": the closest real name to a name that does not exist. Deterministic: same letters ignoring case and `_`/`-`, or a letter or two off. */
const norm = (s: string) => s.toLowerCase().replace(/[_-]/g, '');

/** Edit distance where swapping two neighbouring letters (aera / area) counts as one slip. */
function distance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  return d[a.length][b.length];
}

export function similarName(name: string, candidates: Iterable<string>): string | undefined {
  const n = norm(name);
  let best: { c: string; d: number } | undefined;
  for (const c of new Set(candidates)) {
    if (c === name) continue;
    const m = norm(c);
    const d = m === n ? 0 : n.length < 4 || m.length < 4 ? 99 : distance(n, m);          // very short names are too easy to confuse
    const limit = n.length >= 6 ? 2 : 1;
    if (d > limit) continue;
    if (!best || d < best.d || (d === best.d && c < best.c)) best = { c, d };
  }
  return best?.c;
}
