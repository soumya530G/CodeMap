# Future improvements

Ideas parked for later. Not planned, not scheduled.

## More API frameworks

- Django (`urls.py` `path()` / `re_path()`), Spring (`@GetMapping`), Next.js file-based routes, Rails, Laravel.
- Estimated ~10–15k tokens each.

## API page: group names from the code's router structure

- Use each framework's own grouping (FastAPI `APIRouter(prefix, tags)`, echo/chi groups, Flask blueprints, Express routers) for better group names on the API page. The page already groups by shared path prefix, then by handler file, and an OpenAPI spec file covers frameworks we do not detect, so this only polishes names.
- Not worth hand-writing per framework. If built, keep it as data: tree-sitter query files (`.scm`) on the parser we already ship, one small file per framework. Other options looked at: ast-grep (`@ast-grep/napi`, a new native dependency), Semgrep rule packs and OWASP Noir (separate heavy tools, not embeddable).

## More languages

- Java, Rust, C/C++ extractors + import resolvers (tree-sitter grammars exist in `tree-sitter-wasms`).
- Estimated ~15–25k tokens each.

## Analysis precision (known limits today)

- Usage sites are name matches; shadowing by parameters/locals is not detected.
- Method calls need a variable whose type is visible in the same file; no cross-function type inference, no interface dispatch.
- Go same-package references are found by a text scan (comments/strings stripped, `x.Name` and struct keys skipped), not the AST: interface method specs and multi-name field lists like `A, B int` can produce a false reference when a package-level name matches.
- Default exports are not resolved to a symbol.

## Performance

- Parse files in worker threads (tree-sitter parsing is ~35% of cold time). Only the very first open of a huge project would gain: restarts and reloads are already fast thanks to the on-disk parse cache. Each worker needs its own copy of the WebAssembly grammars.

## Tree and folder view

- **Fold single-child folder chains** in the Tree: a folder whose only content is another folder (Java's `src/main/java/com/acme`, deep monorepo paths) would show as one node labelled with the whole path. Mostly useful once Java or Kotlin are supported.
- **Folder view polish**: "open one more level" and "close all" buttons on a folder panel. (The other ideas under this name are done or obsolete: the Map draws no lines any more, and opened folders already come back after a reload.)

## Draggable side panels

- Let people drag the notes and code panels to reorder them (for example code in the middle, notes at the side). Parked: it needs drag handles, drop zones, a saved layout and extra tests, and resizable panels already cover the three-way split. A small "swap sides" button on the notes panel is planned instead.

## Friendly guide character (mascot)

- A small original guide character for empty states, celebrations and hints. Parked on purpose: add only after the rest of the UI feels warm.

## App icon / mascot: the cow (moo.jpg)

- Parked by the user for now. Findings so far: 736x736 JPG on white, art only ~367x378 in the middle; the outline has gaps up to ~6px, so removing the
  white needs the gaps closed first (otherwise the white face goes see-through). A true SVG needs a tracer (vtracer via pip, or our own numpy tracer);
  no tracing tool is installed. Dark mode needs a light "sticker" edge around the cow; a separate head-only, thicker-line version for the 16-32px favicon.
- Open questions: install vtracer or write our own; white vs transparent face; where it goes (tab icon, header logo, Start card, empty states, toasts);
  keep the name "codemap"?; is the drawing the user's / licensed.

## AI, the codemap way: our own MCP server

- For people who want AI in this, ship a **local MCP server** (stdio, read-only) instead of building a chat of our own. Any MCP client (Claude Code, Cursor, an IDE) can then
  ask codemap for exact facts, and the answers are checkable because every tool returns the files, lines and confidence it is based on.
- Tools would mirror the questions mode in TODO.md (items 25-31): `find_symbol`, `who_uses` / `blast_radius`, `path_between`, `trace_endpoint` (UI -> API -> handler -> database),
  `dead_code`, `cycles`, `rule_violations`, `file_summary` (what it defines, uses, and who uses it), `read_code` (a slice, with the same path restrictions as `/source`).
- Safety: read-only, project folder only, same Host/path rules, no network; the default product stays deterministic and LLM-free. We never ship or call a model ourselves.
- Why this and not a built-in chat: AI tools are good at explaining but guess at structure; codemap is exact at structure. Put together, the AI can say _why_ with _facts_.

## Learnings tab: AI part

- With the MCP server (see above) an AI client could use the concept hits as a map for review: explain a concept in the user's own words, suggest a better approach for a hit,
  and look at the risky-and-untested shortlist for bugs and security gaps tests missed. Always with the file/line evidence, and marked as AI-made so it is never mistaken
  for a deterministic finding.
