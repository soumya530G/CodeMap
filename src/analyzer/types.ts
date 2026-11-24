export type Lang = 'python' | 'go' | 'javascript' | 'typescript' | 'tsx' | 'html' | 'css';

export type NodeKind = 'dir' | 'file' | 'symbol' | 'external' | 'endpoint';
export type EdgeKind = 'contains' | 'imports' | 'uses' | 'calls' | 'handles';

/** What the analyzer saw in one file, kept on the file node so the viewer can explain itself. */
export interface RawDebug {
  imports: { spec: string; names: string[]; line: number; usage?: Record<string, number[]>; resolved: string[]; external?: string; stdlib?: boolean; dir?: string; unresolved?: boolean }[];
  routes: { method: string; path: string; written: string; line: number; handler?: string }[];
  calls: { method: string; path: string; line: number; heuristic?: boolean }[];
  mounts: { prefix: string; target?: string; line: number }[];
}

export interface GNode {
  id: string;
  kind: NodeKind;
  name: string;
  path?: string;       // repo-relative path (dir/file/symbol)
  lang?: Lang;
  symKind?: string;    // function | class | type | ...
  line?: number;
  endLine?: number;
  exported?: boolean;
  loc?: number;        // lines of code (files)
  raw?: RawDebug;      // files: raw extracted facts (for the viewer's "how was this read" panel)
}

export interface GEdge {
  from: string;
  to: string;
  kind: EdgeKind;
  confidence: 'exact' | 'heuristic';
  samePkg?: boolean;   // Go: reference to another file of the SAME package (no import involved)
  sameFile?: boolean;  // a reference to something defined in the SAME file (kept for call/impact queries; hidden from the box rows)
  names?: string[];    // imported names (imports edges)
  lines?: number[];    // lines in `from` where it happens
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
  stats?: GraphStats;
  root: string;
  nodes: GNode[];
  edges: GEdge[];
}

/** What a language extractor reports about a single file. */
export interface RawImport {
  spec: string;        // module specifier as written
  names: string[];     // imported names ('*' = namespace/whole module, 'default' = default import)
  line: number;
  alias?: string;      // local alias for the module (Go pkg alias, `import * as x`)
  locals?: string[];   // local names this import binds (JS/Python), used to follow mounted routers
  usage?: Record<string, number[]>; // importedName -> lines where its local name is referenced (JS/Python)
  kind?: 'import' | 'script' | 'style';
}
export interface RawDef {
  name: string;
  symKind: string;
  line: number;
  endLine?: number;    // last line of the definition (the viewer's code drawer shows line..endLine)
  exported: boolean;
}
export interface RawUse { alias: string; name: string; line: number } // alias.name usage (Go)
/** A server route registered in a file, e.g. app.get('/users/:id', getUser). */
export interface RawRoute { method: string; path: string; line: number; handler?: string; owner?: string /* variable the route is registered on */ }
/** A router mounted under a prefix: app.use('/api', apiRouter) / include_router(r, prefix='/v1'). */
export interface RawMount { prefix: string; local?: string; spec?: string; line: number }
/** An outgoing HTTP request in a file, e.g. fetch('/api/users'). `path` uses {} for dynamic parts. */
export interface RawCall { method: string; path: string; line: number; heuristic?: boolean }

/** `ident.member` access where `ident` is an import's local name or a variable with a known type. */
export interface RawMember { ident: string; member: string; line: number }
/** A variable whose type we can read off the code: `w = new Widget()`, `var c pkg.Client`, `func f(s *Server)`. */
export interface RawInstance { v: string; cls: string; pkg?: string }

export interface FileFacts {
  selfRefs?: Record<string, number[]>;   // name defined in THIS file -> lines where it is referenced (function-level callers need same-file calls)
  goIdents?: Record<string, number[]>;  // Go: candidate package-level references (name -> first lines), see go-idents.ts
  goLocal?: string[];                   // Go: names this file also declares locally (references to them are heuristic)
  members?: RawMember[];
  instances?: RawInstance[];
  routes?: RawRoute[];
  mounts?: RawMount[];
  ownerPrefix?: Record<string, string>; // same-file router prefixes: APIRouter(prefix='/x'), Blueprint(url_prefix='/x')
  calls?: RawCall[];
  pkg?: string;        // Go package name
  imports: RawImport[];
  defs: RawDef[];
  uses: RawUse[];
}
