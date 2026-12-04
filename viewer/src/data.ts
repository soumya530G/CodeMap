export interface GNode {
  id: string;
  kind: 'dir' | 'file' | 'symbol' | 'external' | 'endpoint';
  name: string;
  path?: string;
  lang?: string;
  symKind?: string;
  line?: number;
  endLine?: number;
  exported?: boolean;
  loc?: number;
  raw?: RawDebug;
}
export interface RawDebug {
  imports: {
    spec: string;
    names: string[];
    line: number;
    usage?: Record<string, number[]>;
    resolved: string[];
    external?: string;
    stdlib?: boolean;
    dir?: string;
    unresolved?: boolean;
    guarded?: boolean;
    missing?: { name: string; in: string; suggest?: string }[];
  }[];
  routes: { method: string; path: string; written: string; line: number; handler?: string }[];
  calls: { method: string; path: string; line: number; heuristic?: boolean }[];
  mounts: { prefix: string; target?: string; line: number }[];
  /** calls that cannot work: a method the class (and everything it inherits from in the project) does not have, or a member the project package does not have */
  missingRefs?: {
    kind: 'method' | 'package';
    name: string;
    owner: string;
    line: number;
    in?: string;
    suggest?: string;
  }[];
}
export interface GEdge {
  from: string;
  to: string;
  kind: 'contains' | 'imports' | 'uses' | 'calls' | 'handles';
  confidence: 'exact' | 'heuristic';
  samePkg?: boolean;
  sameFile?: boolean;
  names?: string[];
  lines?: number[];
}
export interface GraphStats {
  files: number;
  parsed: number;
  skippedByGitignore: number;
  skippedByPatterns: number;
  skippedTooBigOrMinified: number;
}
export interface Graph {
  version: 1;
  root: string;
  stats?: GraphStats;
  nodes: GNode[];
  edges: GEdge[];
}

export const LANG_NAMES: Record<string, string> = {
  python: 'Python',
  go: 'Go',
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  tsx: 'TSX',
  html: 'HTML',
  css: 'CSS',
  other: 'Other files',
};

export type ColorMode = 'type' | 'file';
let mode: ColorMode = 'type';
export const setColorMode = (m: ColorMode) => {
  mode = m;
};

// Known file types get a fixed, recognisable colour; any other extension gets a stable generated one.
const EXT_COLOR: Record<string, string> = {
  py: '#3b82f6',
  go: '#06b6d4',
  js: '#eab308',
  jsx: '#f59e0b',
  mjs: '#eab308',
  cjs: '#eab308',
  ts: '#6366f1',
  tsx: '#8b5cf6',
  html: '#f97316',
  htm: '#f97316',
  css: '#ec4899',
  json: '#84cc16',
  md: '#14b8a6',
  yaml: '#ef4444',
  yml: '#ef4444',
  sh: '#22c55e',
  sql: '#a855f7',
  txt: '#78716c',
  mod: '#0891b2',
  sum: '#0e7490',
  svg: '#d946ef',
  png: '#d946ef',
  jpg: '#d946ef',
};
function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
const hsl = (key: string) => `hsl(${hash(key) % 360} 70% 50%)`;

export const colorOf = (n: GNode) => {
  if (n.kind === 'dir') return '#10b981';
  if (n.kind === 'external') return '#94a3b8';
  const file = n.kind === 'symbol' ? `file:${n.path}` : n.id;
  if (mode === 'file') return hsl(file);
  const ext = (n.path ?? n.name).split('.').pop()!.toLowerCase();
  return EXT_COLOR[ext] ?? hsl(ext);
};

export interface Index {
  g: Graph;
  byId: Map<string, GNode>;
  children: Map<string, string[]>; // contains: dir->dirs/files, file->symbols
  imports: Map<string, GEdge[]>; // file -> imports edges
  uses: Map<string, GEdge[]>; // file -> uses edges
  importedBy: Map<string, GEdge[]>; // file -> imports edges pointing AT it
  calls: GEdge[]; // file -> endpoint
  handles: GEdge[]; // endpoint -> handler symbol/file
  full?: Index; // set on the view without test files: the complete index (questions like dead code still read the real thing)
}

export function index(g: Graph): Index {
  const byId = new Map(g.nodes.map((n) => [n.id, n]));
  const children = new Map<string, string[]>();
  const imports = new Map<string, GEdge[]>();
  const uses = new Map<string, GEdge[]>();
  const calls: GEdge[] = [],
    handles: GEdge[] = [];
  const importedBy = new Map<string, GEdge[]>();
  const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => (m.get(k) ?? m.set(k, []).get(k)!).push(v);
  // hierarchy is implied by paths: dir -> dirs/files, file -> its symbols
  for (const n of g.nodes) {
    if ((n.kind === 'dir' && n.path) || n.kind === 'file') {
      const slash = (n.path ?? '').lastIndexOf('/');
      push(children, `dir:${slash < 0 ? '.' : n.path!.slice(0, slash)}`, n.id);
    } else if (n.kind === 'symbol') push(children, `file:${n.path}`, n.id);
  }
  for (const e of g.edges) {
    if (e.kind === 'imports') {
      push(imports, e.from, e);
      push(importedBy, e.to, e);
    } else if (e.kind === 'calls') calls.push(e);
    else if (e.kind === 'handles') handles.push(e);
    else if (!e.sameFile) push(uses, e.from, e);
  }
  return { g, byId, children, imports, uses, importedBy, calls, handles };
}

const TEST_PATH = (p: string) =>
  /(^|\/)(tests?|__tests__|spec|e2e)\//i.test(p) ||
  /\.(test|spec)\.[cm]?[jt]sx?$/.test(p) ||
  /_test\.(go|py)$/.test(p) ||
  /(^|\/)(test_[^/]*\.py|conftest\.py)$/.test(p);
export const isTestFile = (path: string | undefined) => !!path && TEST_PATH(path);

/** The same project without its test files (their functions, folders that held only tests, and every link to or from them). The complete index stays reachable as `.full`. */
export function withoutTests(idx: Index): Index {
  const gone = new Set<string>();
  for (const n of idx.g.nodes) if ((n.kind === 'file' || n.kind === 'symbol') && isTestFile(n.path)) gone.add(n.id);
  if (!gone.size) return idx;
  const keepFiles = idx.g.nodes.filter((n) => n.kind === 'file' && !gone.has(n.id)).map((n) => n.path ?? '');
  const nodes = idx.g.nodes.filter((n) => {
    if (gone.has(n.id)) return false;
    if (n.kind === 'dir' && n.path && n.path !== '.') return keepFiles.some((f) => f.startsWith(`${n.path}/`)); // a folder with only tests in it goes too
    return true;
  });
  const ids = new Set(nodes.map((n) => n.id));
  const out = index({ ...idx.g, nodes, edges: idx.g.edges.filter((e) => ids.has(e.from) && ids.has(e.to)) });
  out.full = idx;
  return out;
}
