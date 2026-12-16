export type Lang = 'python' | 'go' | 'javascript' | 'typescript' | 'tsx' | 'html' | 'css';

export type NodeKind = 'dir' | 'file' | 'symbol' | 'external' | 'endpoint';
export type EdgeKind = 'contains' | 'imports' | 'uses' | 'calls' | 'handles';

/** What the analyzer saw in one file, kept on the file node so the viewer can explain itself. */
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
  }[]; // missing: names imported from a project file (`in`) that does not define them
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

export interface GNode {
  id: string;
  kind: NodeKind;
  name: string;
  path?: string; // repo-relative path (dir/file/symbol)
  lang?: Lang;
  symKind?: string; // function | class | type | ...
  line?: number;
  endLine?: number;
  exported?: boolean;
  loc?: number; // lines of code (files)
  raw?: RawDebug; // files: raw extracted facts (for the viewer's "how was this read" panel)
}

export interface GEdge {
  from: string;
  to: string;
  kind: EdgeKind;
  confidence: 'exact' | 'heuristic';
  samePkg?: boolean; // Go: reference to another file of the SAME package (no import involved)
  guessLines?: number[]; // the lines of `lines` that are inferred (an edge can mix sure and guessed references; `confidence` is the worst of them)
  sameFile?: boolean; // a reference to something defined in the SAME file (kept for call/impact queries; hidden from the box rows)
  names?: string[]; // imported names (imports edges)
  lines?: number[]; // lines in `from` where it happens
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
  spec: string; // module specifier as written
  names: string[]; // imported names ('*' = namespace/whole module, 'default' = default import)
  line: number;
  alias?: string; // local alias for the module (Go pkg alias, `import * as x`)
  locals?: string[]; // local names this import binds (JS/Python), used to follow mounted routers
  usage?: Record<string, number[]>; // importedName -> lines where its local name is referenced (JS/Python)
  kind?: 'import' | 'script' | 'style';
  guarded?: boolean; // written inside try/if: a fallback that is allowed to fail (Python 2 names, optional packages, TYPE_CHECKING)
}
export interface RawDef {
  name: string;
  symKind: string;
  line: number;
  endLine?: number; // last line of the definition (the viewer's code drawer shows line..endLine)
  exported: boolean;
}
export interface RawUse {
  alias: string;
  name: string;
  line: number;
} // alias.name usage (Go)
/** A server route registered in a file, e.g. app.get('/users/:id', getUser). */
export interface RawRoute {
  method: string;
  path: string;
  line: number;
  handler?: string;
  owner?: string; /* variable the route is registered on */
}
/** A router mounted under a prefix: app.use('/api', apiRouter) / include_router(r, prefix='/v1'). */
export interface RawMount {
  prefix: string;
  local?: string;
  spec?: string;
  line: number;
}
/** An outgoing HTTP request in a file, e.g. fetch('/api/users'). `path` uses {} for dynamic parts. */
export interface RawCall {
  method: string;
  path: string;
  line: number;
  heuristic?: boolean;
}

/** `ident.member` access where `ident` is an import's local name or a variable with a known type. */
export interface RawMember {
  ident: string;
  member: string;
  line: number;
}
/** A variable whose type we can read off the code: `w = new Widget()`, `var c pkg.Client`, `func f(s *Server)`. */
export interface RawInstance {
  v: string;
  cls: string;
  pkg?: string;
}

/** A parameter with a written type annotation: `def f(store: NoteStore)`. Inside that function (`from`..`to`) the variable is that class, for certain. */
export interface RawTypedParam {
  v: string;
  cls: string;
  from: number;
  to: number;
}

/** A call (or access) on the object itself: `self.m()` / `this.m()` / `super().m()` / `Cls.m()` / a Go method's receiver `r.m()`. Resolved later to a method of `cls` (or of a base class). */
export interface RawSelfCall {
  cls: string;
  member: string;
  line: number;
  super?: boolean;
  call?: boolean;
} // call: it is written as a call, self.m(...), not just mentioned or assigned

export interface FileFacts {
  selfCalls?: RawSelfCall[]; // calls on the enclosing class's own object (see RawSelfCall)
  classBases?: Record<string, string[]>; // class -> the base classes named in its declaration (same file or imported)
  selfRefs?: Record<string, number[]>; // name defined in THIS file -> lines where it is referenced (function-level callers need same-file calls)
  goIdents?: Record<string, number[]>; // Go: candidate package-level references (name -> first lines), see go-idents.ts
  goLocal?: string[]; // Go: names this file also declares locally (references to them are heuristic)
  members?: RawMember[];
  instances?: RawInstance[];
  typedParams?: RawTypedParam[];
  routes?: RawRoute[];
  mounts?: RawMount[];
  ownerPrefix?: Record<string, string>; // same-file router prefixes: APIRouter(prefix='/x'), Blueprint(url_prefix='/x')
  calls?: RawCall[];
  pkg?: string; // Go package name
  imports: RawImport[];
  defs: RawDef[];
  uses: RawUse[];
}
