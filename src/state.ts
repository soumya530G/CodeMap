import { sanitizeCanvas, type SavedCanvas } from './shared/canvas.js';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';

/**
 * Saved UI state (what you have explored, filters, colour mode, notes...). It lives in the user's own folders, never inside a project:
 *   <config>/codemap/settings.json            preferences that follow you everywhere (colour mode, density, toolbar)
 *   <data>/codemap/projects/<hash>.json       per project (filters, progress, canvas, notes, code tabs), keyed by the project's FULL
 *                                             path (so two folders named "app" don't mix, and it does not depend on the port)
 * <config> is $XDG_CONFIG_HOME (default ~/.config); <data> is $XDG_DATA_HOME (default ~/.local/share). On Windows they are
 * %APPDATA% and %LOCALAPPDATA%. Older versions kept the project files in <config>/codemap/projects: they are still read when
 * there is no newer file, and the first save writes the new place. Override both with CODEMAP_HOME (the tests do).
 */
export function configHome(): string {
  if (process.env.CODEMAP_HOME) return process.env.CODEMAP_HOME;
  if (process.platform === 'win32') return join(process.env.APPDATA ?? homedir(), 'codemap');
  return join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'codemap');
}

/** Where your own per-project data (notes, canvas, filters, progress) is kept: the "data" folder, not the "config" one. */
export function dataHome(): string {
  if (process.env.CODEMAP_HOME) return process.env.CODEMAP_HOME;
  if (process.platform === 'win32')
    return join(process.env.LOCALAPPDATA ?? process.env.APPDATA ?? homedir(), 'codemap');
  return join(process.env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share'), 'codemap');
}

export interface GlobalPrefs {
  colorMode?: 'type' | 'file';
  density?: 'cozy' | 'compact';
  bar?: boolean;
}
export interface ProjectState {
  filters?: Record<string, unknown>;
  explored?: string[];
  celebrated?: string[];
  canvas?: SavedCanvas | null; // the Relations canvas, kept across a reload (null: cleared)
  startDismissed?: boolean;
  treePins?: string[]; // folders pinned in the Tree (shown as their own roots)
  notes?: SavedNotes; // the Notes panel: pages of Markdown, kept per project
  codeTabs?: SavedCodeTabs; // the files open in the code panel
}
/** The code panel's open files (just which file, and which function in it) and which one is showing. */
export interface SavedCodeTabs {
  tabs: { fileId: string; symbolId?: string }[];
  active: number;
  split?: boolean; // "view side by side": the active file and one other, in two columns
  partner?: number; // the tab shown next to the active one while split
}
export const CODE_TABS_MAX = 3;

export function sanitizeCodeTabs(c: unknown): SavedCodeTabs | string {
  if (typeof c !== 'object' || c === null || Array.isArray(c)) return 'codeTabs must be an object';
  const o = c as Record<string, unknown>;
  if (!Array.isArray(o.tabs) || o.tabs.length > CODE_TABS_MAX)
    return `codeTabs can have at most ${CODE_TABS_MAX} files`;
  const tabs: SavedCodeTabs['tabs'] = [];
  for (const t of o.tabs as unknown[]) {
    const q = t as Record<string, unknown>;
    if (typeof t !== 'object' || t === null || typeof q.fileId !== 'string' || q.fileId.length > MAX_STR)
      return 'a code tab needs a fileId';
    if (q.symbolId !== undefined && (typeof q.symbolId !== 'string' || q.symbolId.length > MAX_STR))
      return 'a code tab symbolId must be a string';
    tabs.push(q.symbolId === undefined ? { fileId: q.fileId } : { fileId: q.fileId, symbolId: q.symbolId });
  }
  if (o.split !== undefined && typeof o.split !== 'boolean') return 'codeTabs.split must be true or false';
  const a = typeof o.active === 'number' && Number.isInteger(o.active) ? o.active : 0;
  const active = Math.min(Math.max(a, 0), Math.max(tabs.length - 1, 0));
  const out: SavedCodeTabs = { tabs, active };
  if (o.split) out.split = true;
  if (
    typeof o.partner === 'number' &&
    Number.isInteger(o.partner) &&
    o.partner >= 0 &&
    o.partner < tabs.length &&
    o.partner !== active
  )
    out.partner = o.partner;
  return out;
}
/** The Notes panel: pages of Markdown plus whether it is open and how wide. */
export interface SavedNotes {
  pages: { id: string; title: string; text: string; closed?: boolean }[];
  active: string;
  open: boolean;
  width?: number;
  side?: 'left' | 'right';
}
export const NOTES_MAX_PAGES = 20;
export const NOTES_MAX_TEXT = 200_000; // characters per page
export const NOTES_MAX_TOTAL = 1_000_000; // characters per project

export function sanitizeNotes(n: unknown): SavedNotes | string {
  if (typeof n !== 'object' || n === null || Array.isArray(n)) return 'notes must be an object';
  const o = n as Record<string, unknown>;
  if (!Array.isArray(o.pages) || o.pages.length > NOTES_MAX_PAGES)
    return `notes can have at most ${NOTES_MAX_PAGES} pages`;
  const pages: SavedNotes['pages'] = [];
  const seen = new Set<string>();
  let total = 0;
  for (const pg of o.pages as unknown[]) {
    const q = pg as Record<string, unknown>;
    if (typeof pg !== 'object' || pg === null) return 'a note page must be an object';
    if (typeof q.id !== 'string' || !/^[\w-]{1,40}$/.test(q.id) || seen.has(q.id))
      return 'a note page needs a unique short id';
    if (typeof q.title !== 'string' || q.title.length > 80)
      return 'a note title must be a string of at most 80 characters';
    if (typeof q.text !== 'string' || q.text.length > NOTES_MAX_TEXT)
      return `a note page can hold at most ${NOTES_MAX_TEXT} characters`;
    total += q.text.length;
    if (total > NOTES_MAX_TOTAL) return 'the notes are too big in total';
    if (q.closed !== undefined && typeof q.closed !== 'boolean') return 'a note page closed flag must be true or false';
    seen.add(q.id);
    pages.push(
      q.closed ? { id: q.id, title: q.title, text: q.text, closed: true } : { id: q.id, title: q.title, text: q.text },
    );
  }
  if (typeof o.active !== 'string') return 'notes.active must be a string';
  if (typeof o.open !== 'boolean') return 'notes.open must be true or false';
  // the page showing is always an open one (closed pages only live in the Pages list)
  const shown = pages.find((p) => p.id === o.active && !p.closed) ?? pages.find((p) => !p.closed);
  const out: SavedNotes = { pages, active: shown?.id ?? '', open: o.open };
  if (o.width !== undefined) {
    if (typeof o.width !== 'number' || !Number.isFinite(o.width)) return 'notes.width must be a number';
    out.width = Math.round(Math.min(Math.max(o.width, 240), 4000));
  }
  if (o.side !== undefined) {
    if (o.side !== 'left' && o.side !== 'right') return 'notes.side must be "left" or "right"';
    out.side = o.side;
  }
  return out;
}
export interface SavedState {
  global: GlobalPrefs;
  project: ProjectState;
  meta: { root: string; id: string };
}

const FILTER_BOOLS = [
  'showStd',
  'showExternal',
  'showSamePkg',
  'showInside',
  'showUsedBy',
  'showSource',
  'showDebug',
  'showLines',
  'groupByFile',
  'showUnmatched',
  'showExternalApi',
  'showTests',
];
const FILTER_STRINGS = ['treeText', 'apiText'];
const FILTER_LISTS = ['hideLangs', 'hideMethods'];
const MAX_LIST = 50_000,
  MAX_STR = 1000;

const strList = (v: unknown, max = MAX_LIST): string[] | undefined =>
  Array.isArray(v) && v.length <= max && v.every((x) => typeof x === 'string' && x.length <= MAX_STR)
    ? (v as string[])
    : undefined;

/** Keep only what we know how to store, with the right types. Returns the cleaned patch, or an error message. */
export function sanitize(body: unknown): { global: GlobalPrefs; project: ProjectState } | string {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return 'expected a JSON object';
  const b = body as Record<string, any>;
  const global: GlobalPrefs = {},
    project: ProjectState = {};
  const g = b.global ?? {},
    p = b.project ?? {};
  const plain = (x: unknown) => typeof x === 'object' && x !== null && !Array.isArray(x);
  if (!plain(g) || !plain(p)) return 'global and project must be objects';

  if ('colorMode' in g) {
    if (g.colorMode !== 'type' && g.colorMode !== 'file') return 'colorMode must be "type" or "file"';
    global.colorMode = g.colorMode;
  }
  if ('density' in g) {
    if (g.density !== 'cozy' && g.density !== 'compact') return 'density must be "cozy" or "compact"';
    global.density = g.density;
  }
  if ('bar' in g) {
    if (typeof g.bar !== 'boolean') return 'bar must be true or false';
    global.bar = g.bar;
  }

  if ('explored' in p) {
    const l = strList(p.explored);
    if (!l) return 'explored must be a list of strings';
    project.explored = l;
  }
  if ('celebrated' in p) {
    const l = strList(p.celebrated, 5000);
    if (!l) return 'celebrated must be a list of strings';
    project.celebrated = l;
  }
  if ('canvas' in p) {
    if (p.canvas === null) project.canvas = null;
    else {
      const c = sanitizeCanvas(p.canvas);
      if (typeof c === 'string') return c;
      project.canvas = c;
    }
  }
  if ('codeTabs' in p) {
    const ct = sanitizeCodeTabs(p.codeTabs);
    if (typeof ct === 'string') return ct;
    project.codeTabs = ct;
  }
  if ('notes' in p) {
    const nt = sanitizeNotes(p.notes);
    if (typeof nt === 'string') return nt;
    project.notes = nt;
  }
  if ('treePins' in p) {
    const l = strList(p.treePins, 8);
    if (!l) return 'treePins must be a short list of strings';
    project.treePins = l;
  }
  if ('startDismissed' in p) {
    if (typeof p.startDismissed !== 'boolean') return 'startDismissed must be true or false';
    project.startDismissed = p.startDismissed;
  }
  if ('filters' in p) {
    const f = p.filters;
    if (typeof f !== 'object' || f === null || Array.isArray(f)) return 'filters must be an object';
    const out: Record<string, unknown> = {};
    for (const k of FILTER_BOOLS)
      if (k in f) {
        if (typeof f[k] !== 'boolean') return `filters.${k} must be true or false`;
        out[k] = f[k];
      }
    for (const k of FILTER_STRINGS)
      if (k in f) {
        if (typeof f[k] !== 'string' || f[k].length > MAX_STR) return `filters.${k} must be a short string`;
        out[k] = f[k];
      }
    if ('v' in f) {
      if (typeof f.v !== 'number' || !Number.isInteger(f.v) || f.v < 0 || f.v > 1000)
        return 'filters.v must be a small whole number';
      out.v = f.v;
    }
    for (const k of FILTER_LISTS)
      if (k in f) {
        const l = strList(f[k], 100);
        if (!l) return `filters.${k} must be a short list of strings`;
        out[k] = l;
      }
    project.filters = out;
  }
  return { global, project };
}

export const hashOf = (projectDir: string) => {
  let real = projectDir;
  try {
    real = realpathSync(projectDir);
  } catch {
    /* keep as given */
  }
  return createHash('sha256').update(real).digest('hex').slice(0, 20);
};
const projectFile = (dir: string) => join(dataHome(), 'projects', `${hashOf(dir)}.json`);
/** Where older versions kept it (still read, until a save writes the new place). */
const legacyProjectFile = (dir: string) => join(configHome(), 'projects', `${hashOf(dir)}.json`);
const readProject = (dir: string) => readJson(projectFile(dir)) ?? readJson(legacyProjectFile(dir));
const settingsFile = () => join(configHome(), 'settings.json');

const readJson = (file: string): any => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
};
/** Write atomically (temp file + rename) so a crash or two servers writing at once never leave half a file. */
function writeJson(file: string, data: unknown) {
  mkdirSync(join(file, '..'), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, JSON.stringify(data));
  renameSync(tmp, file);
}

/** A short stable tag for a project's full path: lets a second CodeMap tell whether a running one serves the same folder, without telling a web page the path. */
export const projectId = (projectDir: string): string =>
  createHash('sha1').update(resolve(projectDir)).digest('hex').slice(0, 16);

export function readState(projectDir: string): SavedState {
  const g = readJson(settingsFile())?.global ?? {};
  const p = readProject(projectDir)?.project ?? {};
  return { global: g, project: p, meta: { root: basename(projectDir), id: projectId(projectDir) } };
}

/** Merge a (sanitized) patch into what is saved. Lists replace, objects merge by key. */
export function mergeState(projectDir: string, patch: { global: GlobalPrefs; project: ProjectState }) {
  if (Object.keys(patch.global).length) {
    const cur = readJson(settingsFile())?.global ?? {};
    writeJson(settingsFile(), { global: { ...cur, ...patch.global } });
  }
  if (Object.keys(patch.project).length) {
    const file = projectFile(projectDir);
    const cur = readProject(projectDir)?.project ?? {};
    const next = {
      ...cur,
      ...patch.project,
      ...(patch.project.filters ? { filters: { ...(cur.filters ?? {}), ...patch.project.filters } } : {}),
    };
    writeJson(file, { path: projectDir, project: next, updated: new Date().toISOString() });
  }
}

export const stateExists = (projectDir: string) =>
  existsSync(projectFile(projectDir)) || existsSync(legacyProjectFile(projectDir));
