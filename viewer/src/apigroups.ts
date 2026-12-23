/**
 * Groups for the API page. Pure (no page, no graph): the same endpoints always give the same groups.
 * Needs no framework knowledge: it reads only the endpoint's own "METHOD /path", so it works for any code (and, later, for a spec file).
 * Order of attempts: the first path segment (after the segments every endpoint shares, like /api/v1), then the handler file when the paths
 * give no useful split. Calls to other services and calls with no matching route get a group each. A big group is not split here: its tab
 * gets a header per resource instead (see subGroups).
 */

export interface EpInfo {
  id: string;
  name: string; // "GET /orders/{id}"
  symKind?: string; // route | external-api | unmatched
  file?: string; // the file of the handler (for the fallback)
}
export interface Group {
  key: string;
  label: string;
  ids: string[];
  methods: [string, number][]; // method and how many, most used first
  prefix: boolean; // the label is a path start ("/orders"), so it can be left out of the paths shown inside the group
}

/** Up to this many endpoints the page stays flat, as it always was: grouping only helps when there are many. */
export const GROUP_MIN = 15;
const BIG = 15; // more routes than this in one path group: try the handler files instead
const MANY_GROUPS = 8; // above this many groups, single-endpoint groups are gathered into one

const isParam = (s: string) => /^[{:<[]/.test(s);
const method = (name: string) => name.split(' ')[0];
const segments = (name: string) =>
  name
    .slice(name.indexOf(' ') + 1)
    .split(/[?#]/)[0]
    .split('/')
    .filter(Boolean);

function make(key: string, label: string, eps: EpInfo[], prefix = false): Group {
  const count = new Map<string, number>();
  for (const e of eps) count.set(method(e.name), (count.get(method(e.name)) ?? 0) + 1);
  return {
    key,
    label,
    ids: eps.map((e) => e.id),
    prefix,
    methods: [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
  };
}

/** How many leading path segments every route shares (/api/v1/...), never counting a {parameter} and never all of a path. */
function sharedStart(all: string[][]): number {
  let skip = 0;
  while (
    all.length > 1 &&
    all.every((s) => s.length > skip + 1) &&
    !isParam(all[0][skip]) &&
    all.every((s) => s[skip] === all[0][skip])
  )
    skip++;
  return skip;
}

/** The path of each route without the start they all share, for the boxes ("/api/v1/orders/{}" -> "/orders/{}"). Others keep their name. */
export function shortPaths(eps: EpInfo[]): Map<string, string> {
  const routes = eps.filter((e) => (e.symKind ?? 'route') === 'route');
  const all = routes.map((e) => segments(e.name));
  const skip = sharedStart(all);
  return new Map(routes.map((e, i) => [e.id, `/${all[i].slice(skip).join('/')}`]));
}

interface Bucket {
  label: string;
  list: EpInfo[];
}

export function groupEndpoints(eps: EpInfo[]): Group[] {
  const routes = eps.filter((e) => (e.symKind ?? 'route') === 'route');
  const outside = eps.filter((e) => e.symKind === 'external-api');
  const unmatched = eps.filter((e) => e.symKind === 'unmatched');

  // the segments every route starts with (/api/v1/...) say nothing about what an endpoint is for
  const segs = new Map(routes.map((e) => [e.id, segments(e.name)]));
  const at = (e: EpInfo, i: number) => segs.get(e.id)![i];
  const skip = sharedStart(routes.map((e) => segs.get(e.id)!));

  // group by the first name segment(s) (a {param} is not a name)
  const byPrefix = (list: EpInfo[], depth: number) => {
    const m = new Map<string, Bucket>();
    for (const e of list) {
      const names = segs
        .get(e.id)!
        .slice(skip, skip + depth)
        .filter((x) => !isParam(x));
      const label = names.length ? `/${names.join('/')}` : '/ (root)';
      (m.get(label) ?? m.set(label, { label, list: [] }).get(label)!).list.push(e);
    }
    return m;
  };
  let buckets = byPrefix(routes, 1);
  let byPath = true; // the groups are path starts (false once the handler's file takes over)
  // paths that give no split at all (one big group): the handler's file is the next best thing
  if (buckets.size <= 1 && routes.length > BIG && routes.every((e) => e.file)) {
    const byFile = new Map<string, Bucket>();
    for (const e of routes)
      (byFile.get(e.file!) ?? byFile.set(e.file!, { label: e.file!, list: [] }).get(e.file!)!).list.push(e);
    if (byFile.size > 1) {
      buckets = byFile;
      byPath = false;
    }
  }

  let list = [...buckets.values()].sort((a, b) => a.label.localeCompare(b.label));
  // many tiny groups are noise: gather the single-endpoint ones
  const singles = list.filter((b) => b.list.length === 1);
  const rest = list.filter((b) => b.list.length > 1);
  const out: Group[] = [];
  const pre = (b: Bucket) => byPath && b.label.startsWith('/') && b.label !== '/ (root)'; // a path start, not a file
  if (list.length > MANY_GROUPS && singles.length > 1) {
    list = rest;
    out.push(...list.map((b) => make(`r:${b.label}`, b.label, b.list, pre(b))));
    out.push(
      make(
        'r:other',
        'Other endpoints',
        singles.flatMap((b) => b.list),
      ),
    );
  } else out.push(...list.map((b) => make(`r:${b.label}`, b.label, b.list, pre(b))));
  if (outside.length) out.push(make('x:external', 'Other services', outside));
  if (unmatched.length) out.push(make('x:unmatched', 'No matching route', unmatched));
  return out;
}

/** A tab with more endpoints than this gets headers inside it (see subGroups). */
export const SUB_MIN = 12;
export interface SubGroup {
  key: string;
  label: string;
  ids: string[];
}

/**
 * Headers inside one big group tab: the endpoints of a tab (/auth) share a resource (/roles, /permissions, /me), so cluster them by the
 * first name of the path left once the tab's own start is taken off. Only clusters of two or more get a header; the rest are gathered
 * under "Other endpoints". Not worth it (undefined) for a small tab, or when nothing clusters.
 */
export function subGroups(items: { id: string; rel: string }[]): SubGroup[] | undefined {
  if (items.length <= SUB_MIN) return undefined;
  const m = new Map<string, string[]>();
  for (const it of items) {
    const first = it.rel.split('/').filter((x) => x && !isParam(x))[0] ?? '';
    (m.get(first) ?? m.set(first, []).get(first)!).push(it.id);
  }
  const clusters = [...m].filter(([k, ids]) => k && ids.length > 1).sort((a, b) => a[0].localeCompare(b[0]));
  if (!clusters.length) return undefined;
  const clustered = new Set(clusters.map(([k]) => k));
  const rest = items
    .filter((it) => !clustered.has(it.rel.split('/').filter((x) => x && !isParam(x))[0] ?? ''))
    .map((it) => it.id);
  const out: SubGroup[] = clusters.map(([k, ids]) => ({ key: k, label: `/${k}`, ids }));
  if (rest.length) out.push({ key: '\u0000other', label: 'Other endpoints', ids: rest });
  return out;
}
