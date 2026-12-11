/**
 * Saved UI state, kept by the codemap server (in the user's config folder, keyed by the project's full path), not in the browser:
 * browser storage is per port and was keyed by the folder's name, so progress vanished when the port changed and two projects
 * with the same folder name shared it. Loaded once before the page renders; changes are sent back a moment later.
 */
export interface GlobalPrefs {
  colorMode?: 'type' | 'file';
  density?: 'cozy' | 'compact';
  bar?: boolean;
}
import type { SavedCanvas } from '../../src/shared/canvas.js';
import type { SavedCodeTabs, SavedNotes } from '../../src/state.js';
export type { SavedCanvas };
export interface ProjectState {
  filters?: Record<string, unknown>;
  explored?: string[];
  celebrated?: string[];
  startDismissed?: boolean;
  treePins?: string[];
  canvas?: SavedCanvas | null;
  notes?: SavedNotes;
  codeTabs?: SavedCodeTabs;
}
interface Bundle {
  global: GlobalPrefs;
  project: ProjectState;
}

let cache: Bundle = { global: {}, project: {} };
let pending: Bundle = { global: {}, project: {} };
let timer: ReturnType<typeof setTimeout> | undefined;

export const getGlobal = <K extends keyof GlobalPrefs>(k: K): GlobalPrefs[K] => cache.global[k];
export const getProject = <K extends keyof ProjectState>(k: K): ProjectState[K] => cache.project[k];

export function setGlobal(patch: GlobalPrefs) {
  Object.assign(cache.global, patch);
  Object.assign(pending.global, patch);
  schedule();
}
export function setProject(patch: ProjectState) {
  Object.assign(cache.project, patch);
  Object.assign(pending.project, patch);
  schedule();
}

function schedule() {
  clearTimeout(timer);
  timer = setTimeout(flush, 200);
}

/** Send what changed. Failures are ignored: the page keeps working, it just won't remember. */
export function flush(): Promise<void> {
  clearTimeout(timer);
  if (!Object.keys(pending.global).length && !Object.keys(pending.project).length) return Promise.resolve();
  const body = JSON.stringify(pending);
  pending = { global: {}, project: {} };
  // keepalive lets the request finish while the page is closing (the browser caps it at 64 KB; bigger ones are sent normally)
  return fetch('/state', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body,
    keepalive: body.length < 60_000,
  })
    .then(() => undefined)
    .catch(() => {
      /* not saved */
    });
}
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });
}

/** One-time import of what older versions kept in the browser, so nobody loses their progress. */
function importLegacy(root: string | undefined) {
  if (!root) return;
  const read = (k: string): string | null => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  };
  const list = (k: string): string[] | undefined => {
    try {
      const v = JSON.parse(read(k) ?? 'null');
      return Array.isArray(v) ? v : undefined;
    } catch {
      return undefined;
    }
  };
  if (!Object.keys(cache.project).length) {
    const patch: ProjectState = {};
    const explored = list(`explored:${root}`),
      celebrated = list(`celebrated:${root}`);
    if (explored) patch.explored = explored;
    if (celebrated) patch.celebrated = celebrated;
    if (read(`start:${root}`) === '1') patch.startDismissed = true;
    try {
      const f = JSON.parse(read('filters') ?? 'null');
      if (f && typeof f === 'object' && !Array.isArray(f)) patch.filters = f;
    } catch {
      /* ignore */
    }
    if (Object.keys(patch).length) setProject(patch);
  }
  if (!Object.keys(cache.global).length) {
    const patch: GlobalPrefs = {};
    const c = read('colorMode'),
      d = read('density'),
      b = read('bar');
    if (c === 'type' || c === 'file') patch.colorMode = c;
    if (d === 'cozy' || d === 'compact') patch.density = d;
    if (b === '0' || b === '1') patch.bar = b === '1';
    if (Object.keys(patch).length) setGlobal(patch);
  }
}

export async function initState(): Promise<void> {
  try {
    const r = await fetch('/state');
    if (!r.ok) return;
    const j = await r.json();
    cache = { global: j.global ?? {}, project: j.project ?? {} };
    importLegacy(j.meta?.root);
  } catch {
    /* the server is not reachable: start with defaults */
  }
}
