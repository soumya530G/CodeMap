export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS'];

export interface Norm {
  path: string;
  host?: string;
}

/**
 * Normalize a URL or route path so server routes and client calls can be compared:
 *   http://localhost:3000/api/users/:id?x=1  ->  /api/users/{}
 * Parameters (:id, {id}, <id>, <int:id>, [id], ${x}) all become `{}`. A non-local host is kept.
 */
export function normalizePath(raw: string): Norm | undefined {
  let s = raw.trim();
  let host: string | undefined;
  const m = /^(?:[a-z][a-z0-9+.-]*:)?\/\/([^/?#]+)(.*)$/i.exec(s);
  if (m) {
    const h = m[1].toLowerCase();
    if (!/^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?$/.test(h) && !h.startsWith('{}')) host = h;
    s = m[2] || '/';
  }
  s = s.split(/[?#]/)[0];
  if (!s.startsWith('/')) {
    if (host === undefined && !s.startsWith('{}')) return undefined; // not path-like (e.g. a bare dict key)
    s = '/' + s;
  }
  const segs = s
    .split('/')
    .filter((x, i) => x !== '' || i === 0)
    .map((seg) => {
      if (seg === '') return '';
      if (/^[:*]/.test(seg) || /^\{.*\}$/.test(seg) || /^<.*>$/.test(seg) || /^\[.*\]$/.test(seg)) return '{}';
      return seg.replace(/\{[^}]*\}/g, '{}');
    });
  let path = segs.join('/');
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
  return { path: path || '/', host };
}

const segs = (p: string) => p.split('/').filter(Boolean);
const segEq = (a: string, b: string) => a === b || a === '{}' || b === '{}' || a.includes('{}') || b.includes('{}');

/** exact: same segments (wildcards allowed). heuristic: one path ends with the other (base-URL / mount prefix). */
export function matchPaths(route: string, call: string): 'exact' | 'heuristic' | undefined {
  const r = segs(route),
    c = segs(call);
  if (r.length === c.length && r.every((x, i) => segEq(x, c[i]))) return 'exact';
  const [long, short] = r.length > c.length ? [r, c] : [c, r];
  if (
    short.length >= 1 &&
    long.length > short.length &&
    short.every((x, i) => segEq(x, long[long.length - short.length + i]))
  )
    return 'heuristic';
}

export const methodsCompatible = (a: string, b: string) => a === 'ANY' || b === 'ANY' || a === b;
