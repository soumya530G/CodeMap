# Todo

**Where we are:** the core app is built and tested (tree, relations, API map, search, filters, Start here, code drawer, trail, progress, tidy-up, `codemap` command, README with screenshots).
Everything finished is kept in the **Done** archive at the bottom. This page is the plan, **ordered by priority: higher impact first**.

**Direction (the wedge):** *the trust layer for code you didn't write yourself, including AI-written code*: answer "what did it change, do I understand it, is it safe?" with exact,
checkable facts (no guessing, no LLM in the core). Ranking = impact on that wedge, then what it unlocks, then cost, then credibility. Token figures are rough estimates.
Item numbers are stable IDs (earlier messages refer to them); the order of rows is the priority.

## Decisions waiting on you

- **The wedge and the order below** ("the trust layer for code you didn't write yourself, including AI-written code"): confirm or reorder.
- **Learnings mode default**: suggestion is Beginner on the first visit, with a Beginner/Senior switch that is remembered.
- **Icon**: the cow emoji stays for now (decided 2026-11-26); our own drawn cow is parked (item 78).

## Tier 1: do next. The foundation, and what makes codemap useful for AI-era code  (about 66k tokens still to do, before the "+" ones)

> Questions mode: *"People don't open a tool to see a graph; they ask: If I change this, what breaks? How does A reach B? What happens when the user clicks this? What's dead, what's cyclic, what breaks the architecture rules?"*

| Rank | # | Item | What it is | Tokens | Status |
|---|---|---|---|---|---|
| 1 | 79 | **Per-project saved state (bug)** | Your progress, "Start here" choice and preferences are saved in the browser under the folder's *name*, and browsers keep that per port. So two projects with the same folder name (two `app` folders) share progress, and if the port changes between runs (4173 busy, so 4174) everything looks reset. Save the state per project (keyed by the full folder path) on the server side instead, e.g. in the user's config folder; not inside the project. | ~4k | ✅ |
| 2 | 25 | **Function-level callers** | Turn "this file uses that symbol" into "this function calls that function" (each use is matched to the function around it). Almost everything below needs it.  **Done** (2026-11-24): uses are attributed to the enclosing function, including same-file calls (new analyzer pass for Go, JS/TS, Python); engine in `src/shared/query.ts`. | ~3k | ✅ |
| 3 | 85 | **Blank page on a big project (bug)** | On a large project (agx: 51,528 nodes, a file using 79 others) the page went completely blank after dragging a box, with no message; it did not reproduce in our tests. (Done: error screen) Add an error screen that shows what went wrong with a Reload button (so a crash is never a blank page), then find the cause with the real project. | ~4k | ✅ (probable cause fixed 2026-11-26: the Tree's drag-to-pan read a value after you let go of the mouse, "drag.current is null"; the error screen stays) |
| 4 | 86 | **Sync latest code updates open boxes (bug)** | After the ↻ "Sync latest code" button, boxes already on the Relations canvas keep showing the old data until you close and reopen them. Refresh them in place (and drop boxes whose file is gone). | ~2k | ✅ |
| 5 | 26 | **"If I change this, what breaks?"** | Blast radius: everything that depends on a function, type or file, transitively, with counts of files and endpoints affected.  **Engine + command line done; the boxes view in the viewer is still to do.** **Done (2026-11-26)**: the Impact page (columns by distance, arrows, routes last, chain lights up on hover, "+ N more" past 40 per column) opened from the code drawer, with the radar animation. | ~5k | ✅ |
| 6 | 27 | **"How does A reach B?"** | The shortest chain between any two things, drawn as boxes; says so when there is no path.  **Engine + command line done; drawing the path as boxes in the viewer is still to do.** **Done (2026-11-26)**: "Path to…" in the code drawer draws the chain as one row of boxes with labelled links; no path says so and shows the reverse. | ~3k | ✅ |
| 7 | 83 | **Folders and the whole project in Relations** | Two new pieces: a **folder box** (folder name + "12 files · used by 5 files outside") and **mini boxes** (just the file name as a small coloured pill, grouped by folder). Open a folder from the Tree ("Open in Relations"), from search, or 🔭 on a folder box, and it expands into its files as mini boxes; click a pill to grow it into the full box in place. The root folder is the whole project: **all files appear at once**. Arrows are drawn only for the pill you hover or select (all arrows at once is a hairball), with an optional "all arrows" toggle. Discussed 2026-11-25. **Done (2026-11-26)**: a folder (or the whole project, `dir:.`) opens as panels of small file boxes; ↗ on a Tree folder opens it; arrows only for the file you point at or click; a click opens the full box beside the panels. | ~8k | ✅ |
| 8 | 84 | **Safety cap for huge projects** | Over a few hundred files, don't draw every pill: start at folder level and let you drill in (agx has 3,526 files). Pairs with item 83; the zoomed-out folder view proper is the Architecture map (item 55). **Done (2026-11-26)**: a folder shows its 150 most connected files first (+ show N more); "open all folders" asks first above 300 file boxes (next level / all / cancel). | ~3k | ✅ |
| 9 | 80 | **Same-file method calls** | Calls between methods of one class (`self.b()`, `this.b()`, a Go receiver calling its own method) are not linked yet, so blast radius misses those callers. Add them (typed receiver / `self` / `this` resolved to the enclosing class). Found while testing item 25. **Done (2026-11-26)**: `self.`/`this.`/`super`/`Class.`/Go receiver calls link the caller method to the method (exact when the class defines it, best guess through a base class, same file or imported). | ~4k | ✅ |
| 10 | 49 | **Command-line queries** | `codemap who-uses X`, `blast X`, `path A B` with JSON output: the same answers in a terminal, in CI and for AI agents (this replaces a TUI).  **Done**: `codemap who-uses | blast | path`, `--json`, `--dir`, `--depth`. | ~5k | ✅ |
| 11 | 41 | **MCP server: let your AI assistant ask CodeMap** | A small program you add to Claude Code, Cursor or similar. Your AI can then ask CodeMap exact questions ("who calls `save_user`?", "what breaks if I change `config.py`?", "explain this error trace") and get checked answers from your code instead of guessing. Read-only, runs on your machine, no AI inside CodeMap. **You'd see:** the AI's answers quote real files and lines. | ~10k | ⬜ |
| 12 | 50 | **Catch things that don't exist** | Lists places where the code uses something that isn't there: an import of a function nobody wrote, a call to a method that doesn't exist, a Go package member that isn't defined, an import of a file that isn't there. The classic mistake in AI-written code. **You'd see:** a list like "`report.py:42` calls `render_pdf()`, which isn't defined anywhere", each openable, with "did you mean…?". | ~5k | ✅ **Done (2026-11-27)**: `codemap missing` (exit code 3 when something is found) and `missing` in the search box. Only what can be proved is listed; zero false alarms on ~17,000 real files (Python stdlib + site-packages, `node_modules`, Go stdlib). **Not covered:** calls on other objects (`thing.nope()`, needs types), wrong argument counts. |
| 13 | 29 | **What's dead?** | Files nothing imports, exports nothing uses, endpoints nobody calls (dynamic use stays invisible, and we say so). | ~3k | ✅ **Done (2026-11-26)**: `codemap dead` and `dead` in the search box: files nothing imports, functions/classes/types nothing references, endpoints no file calls; tests, entry points and methods left out. || ✅ **Done (2026-11-26)**: `codemap dead` and `dead` in the search box; tests, entry points and methods left out. |
| 14 | 35 | **How accurate is CodeMap? (measured)** | Compare the links CodeMap draws against a compiler's exact answer on well-known open-source projects, and publish the numbers (e.g. "finds 96% of real calls, 4% of its guesses are wrong"). **You'd see:** a table in the README, and a way to re-run the check. Turns "trust us" into evidence. | ~8k | ⬜ |
| 15 | 38 | **"What did this change do?" for a pull request** | Give CodeMap two versions of the code (before and after a change) and it shows what changed in the *structure*: new files that now depend on each other, new endpoints, new network, file or shell calls, links that broke. **You'd see:** one screen to review an AI's (or a colleague's) change in a minute instead of reading every line. | ~15k | ⬜ |
| 16 | 28 | **"What happens when the user clicks this?"** | Pick a button or a page action and follow it end to end: the click, the request it sends, the endpoint that receives it, the function that handles it, what that function calls, and the database it touches. **You'd see:** one chain across the front end, back end and database. **Not done yet:** today we have the pieces (the Path page between two things, the API tab linking callers to endpoints to handlers) but nothing that joins them from a click to the database, and no database detection (database/sql, gorm, SQLAlchemy, Prisma, raw SQL). | ~10k | ⬜ |
| 17 | 51 | **A short map for AI assistants** | A compact summary of your project (folders, main files, how they connect) sized to fit an AI's limited memory, plus a generated `AGENTS.md` / `CLAUDE.md` overview that you can re-generate any time so it never goes stale. **You'd see:** a file you drop in the repo, or a command that prints it. | ~4k | ⬜ |
| 18 | 52 | **Paste an error, see where it went wrong** (merged with the old item 94) | Paste a stack trace into the search box (a multi-line paste is recognised as one). We read the frames deterministically (Python `File "x.py", line 12, in fn`; JS `at fn (src/a.ts:12:5)`; Go `main.go:41`), match them to your files and functions, and skip library frames (saying so). It shows **the chain of frames first** (the Path layout), the innermost frame marked as the prime suspect, each box with `</>` (the failing frame opens its code with the line highlighted), and one click on the suspect for **💥 what else could break**. Non-trace errors such as `ImportError: cannot import name X` belong to the hallucination check (item 50). Decided 2026-11-26. | ~6k | 🟡 **Built (2026-11-27) as the 🧯 Error page (tab next to Map / Files / Impact, paste box, example button), waiting for you to try a real trace**: paste a trace (Python, Node, Firefox, Go) into the search box; the steps in your code as a row, the failing one red, `</>` marks the failing line; library frames counted and skipped. |
| 18a | 97 | **Catch errors automatically (no pasting)** | Run your tests or app through CodeMap (e.g. `codemap run -- pytest`, or watch a log file); when an error trace appears, it opens the "trace this error" page by itself. The MCP server (#41) could offer the same to an AI. **Later, after the paste version works well for you.** | ~6k | ⬜ |

## Tier 2: high impact next. Provenance, security, learning, sharing  (about 140k tokens still to do, before the "+" ones)

| Rank | # | Item | What it is | Tokens | Status |
|---|---|---|---|---|---|
| 19 | 53 | **AI-code provenance map** | Colour the map by who wrote what using commit attribution (e.g. `Co-Authored-By` lines): where the AI code is, how tested it is, how often it changes. Novel, and a study across open-source repos is publishable. Only works where commits carry attribution; shows its confidence. | ~8k | ⬜ |
| 20 | 54 | **Scanner-result overlay** | Overlay results from existing scanners (SARIF, `npm audit`, `pip-audit`) on the map and mark which are reachable from a public endpoint, to cut alert noise. We do not write our own scanner. | ~10k | ⬜ |
| 21 | 81 | **Runtime freshness (offline)** | Find the language/runtime versions a project uses (`.python-version`, `pyproject.toml` `requires-python`, `Dockerfile` `FROM python:3.9`, CI `setup-python`, `go.mod`, `package.json` engines, `.nvmrc`, `.tool-versions`) and say whether each is current, still supported, security-fixes-only or end-of-life, with the dates. Uses a **dated snapshot** shipped with codemap and labelled "as of <date>"; the code never hardcodes what "latest" is (it goes stale, and it can't be known from the code). Suggestion only, never an auto-upgrade. | ~4k | ⬜ |
| 22 | 82 | **Dependency freshness (opt-in online) + upgrade impact** | `codemap --check-updates`: compare each declared dependency (`requirements.txt`, `pyproject.toml`, `go.mod`, `package.json`) with the latest release from public registries (PyPI, npm, the Go proxy, endoflife.date). Sends only package names and versions, never code; off by default. Each finding says how far behind it is and that a major bump may need changes, and adds what only we can: **"upgrading this touches these N files"** (from where the package is imported / the blast radius). Pair with the scanner overlay (item 54) for known-vulnerable versions. | ~8-11k | ⬜ |
| 23 | 42 | **Learnings: engine** | Catalogue format and detection: imported libraries, call names, syntax-tree features, code shapes. | ~8k | ⬜ |
| 24 | 43 | **Learnings: starter catalogue** | 40-60 reviewed concepts for Python, Go, JS/TS incl. security signals; each has a short explanation, a category, a level and an "assumed for seniors" flag. | ~8k | ⬜ |
| 25 | 44 | **Learnings tab (with Beginner / Senior modes)** | Cards with the explanation, where it is used in THIS project ("open example" opens the real code), and "got it" progress. Beginner mode shows every concept; Senior mode hides the basics a senior is assumed to know. Mode is remembered. | ~9k | ⬜ |
| 26 | 39 | **Distribution** | Publish to npm (`npx codemap`), a gallery run on well-known open-source repos, a demo GIF, a more distinctive name: how people find it. | ~10k+ | ⬜ |
| 27 | 34 | **Shareable export** | A single self-contained HTML file (no server) to send or attach to a PR. | ~10k | ⬜ |
| 28 | 56 | **Show doc comments** | Show the comment or docstring above a function in the drawer and on hover: the author's own explanation of intent, no AI. | ~2k | ⬜ |
| 29 | 57 | **File profiles** | One deterministic sentence per file, e.g. "A leaf: used by 9 files, uses only the standard library". | ~4k | ⬜ |
| 30 | 58 | **Input sources** | `codemap <git URL | zip | PR number>`: analyse without cloning by hand (GitLab and others work through plain git). | ~4k | ⬜ |
| 31 | 30 | **What's cyclic?** | Dependency loops between files and folders, each one openable. | ~2k | ⬜ |
| 32 | 31 | **Architecture rules** | Layer rules you write in `codemap.config.json` (e.g. "ui must not import db"); lists every violating link. | ~4k | ⬜ |
| 33 | 55 | **Architecture map** | A zoomed-out view: folders as boxes, arrows weighted by how much one uses another, drill down to files; exportable as a one-page diagram for a README. | ~10k | ⬜ |
| 34 | 32 | **Git history overlay** | Hotspots (churn), files that change together, who knows what; local and deterministic. | ~12k | ⬜ |
| 35 | 33 | **Tour mode** | An auto-ordered reading path through the project (dependencies first), using the trail and progress we already have. | ~10k | ⬜ |
| 36 | 59 | **Coverage import + heat modes** | Read an existing coverage file; colour the tree by size, complexity, coverage or churn. | ~6k | ⬜ |
| 37 | 47 | **Risky and untested** | Risky calls (shell, SQL built by joining strings, file paths, deserialisation) that tests never run; needs the coverage import. | ~6k | ⬜ |
| 38 | 60 | **"Where are the tests for this?"** | Map a function to the test files that reference it. | ~5k | ⬜ |

## Tier 3: valuable, later  (about 219k tokens still to do, before the "+" ones)

| Rank | # | Item | What it is | Tokens | Status |
|---|---|---|---|---|---|
| 39 | 45 | **Concept chips on boxes** | "Concepts in this file" chips on each box and in the drawer, linking to the Learnings card. | ~3k | ⬜ |
| 40 | 46 | **Pattern and algorithm clues** | Singleton, middleware chain, factory, heap/tree/queue use, recursion, caching: shown as "looks like", never as fact. | ~8k | ⬜ |
| 41 | 61 | **Configuration map** | Every environment variable and config key: where it is read, and its default. Helps new people and whoever runs the service. | ~4k | ⬜ |
| 42 | 62 | **Dependency hygiene** | Packages the code imports but doesn't declare, and ones declared but never used. | ~4k | ⬜ |
| 43 | 63 | **A tiny query language** | Typed queries like `uses:Agg`, `path:A->B`, `dead:`, `cycle:`; deterministic and shareable as links; the same engine as the MCP tools. | ~6k | ⬜ |
| 44 | 64 | **Config-defined patterns** | Let users teach codemap their own framework in a config file ("functions named `handleX` are endpoints"): covers the long tail without us writing each framework. | ~8k | ⬜ |
| 45 | 65 | **Monorepo awareness** | Workspaces and packages as real units, with links between them. | ~8k | ⬜ |
| 46 | 66 | **Deployment layer** | Read `Dockerfile` / `docker-compose.yml` (Kubernetes later): services, ports, dependencies, each linked to the code folder it builds. | ~10k | ⬜ |
| 47 | 67 | **Attack-surface map** | Every entry point and the dangerous calls it can reach (shell, SQL, file write); heuristic, and labelled so. | ~10k | ⬜ |
| 48 | 68 | **Copy as Markdown with permalinks** | Turn what you are viewing (a trail, a blast radius) into a snippet with links to the exact lines on GitHub, for PRs and incident notes. | ~4k | ⬜ |
| 49 | 69 | **VS Code extension + follow mode** | "Show in codemap" from the editor, and the canvas follows your cursor. | ~10k | ⬜ |
| 50 | 70 | **CI report** | A GitHub Action that posts the structural PR diff as a comment. | ~6k | ⬜ |
| 51 | 71 | **Quiz me** | After a tour, questions built from the graph ("Which file defines `Agg`?"): onboarding that sticks. | ~6k | ⬜ |
| 52 | 72 | **Milestone badges** | "Found the entry point", "Followed a request end to end", "Explored a whole package": meaningful, never nagging. | ~3k | ⬜ |
| 53 | 73 | **Authored tours** | Human-written walkthroughs stored in a `.codemap/` file in the repo and shared with the team; each stop is anchored to a symbol, so the tour survives edits. | ~10k | ⬜ |
| 54 | 74 | **Architecture over time** | A slider that replays how the structure changed across git history (when a dependency or cycle appeared). Great demo. | ~15k | ⬜ |
| 55 | 75 | **More API frameworks** | Django, Spring, Next.js, Rails, Laravel. | ~10-15k each | ⬜ |
| 56 | 76 | **Default-export resolution** | Link `import x from './y'` to the symbol that is the default export. | ~6k | ⬜ |
| 57 | 77 | **Scope-aware usage tracking** | Stop counting a local variable that shadows an import. | ~12k | ⬜ |
| 58 | 36 | **Precise backends (optional)** | Use SCIP indexers for TypeScript / Go / Python when installed, fall back to tree-sitter; the "best guess" chip already marks the difference. | ~20k+ each | ⬜ |
| 59 | 37 | **More languages** | Java first, then C#, then Rust and C/C++. | ~20k+ each | ⬜ |
| 60 | 40 | **Scale** | Parse in worker threads, persist the per-file cache on disk (first load on huge repos is ~35s). | ~16k | ⬜ |
| 61 | 48 | **AI review through our MCP server** | Deterministic triage first, then an AI reviews only that shortlist with the evidence; results always marked as AI-made. | later | ⬜ |
| 62 | 87 | **Keep canvases across page reloads** | Boxes, positions and trail survive tab switches already; save them in the per-project saved state so a reload (or restarting codemap) brings them back too. | ~4k | ⬜ |
| 63 | 88 | **"open all" shows how many files it will open** | A small count on the box's open-all button (and a tooltip), so a big "open all" is no surprise. | ~1k | ⬜ |
| 64 | 89 | **Folder search opens in Relations too** | Searching for a folder still reveals it in the Tree (kept on purpose); offer "open in Relations" as a second result action. | ~1k | ⬜ |
| 65 | 90 | **Folder view polish** | Arrows between two files in the same row cross the boxes between them (route them around); "open one more level" / "close all" controls on a panel; remember which folders were open across page reloads (with item 87). | ~3k | ⬜ |
| 66 | 91 | **Folder-view arrows are easier to read** | Lines on the Map have no arrowheads (direction is only the colour) and pass behind the boxes in between, so they look like they end at the wrong box. Add small arrowheads, draw lines over dimmed boxes, and a one-line legend (blue: uses, purple: used by). Reported 2026-11-26. | ~2k | ⬜ |
| 67 | 92 | **Ask from the search box** | `blast <name>` and `path <a> <b>` typed in the search box, so you can start an Impact page without opening the code drawer first; also a 💥 on rows. | ~2k | ✅ **Done (2026-11-26)**: `blast X`, `path A B` / `path A -> B` and `dead` in the search box. (A 💥 on rows is still open.) |
| 68 | 93 | **Impact page survives tab switches** | The Impact page is dropped when you leave the Relations tab (boxes and Map are kept). Keep it with the canvas, and let several questions be open at once. | ~2k | ✅ **Done (2026-11-26)**: the Impact page is kept with the canvas. (Several questions open at once is still open.) |
| 69 | 78 | **Cow icon / mascot** | The cow face emoji 🐮 is now the logo and the browser tab icon (2026-11-25). Still parked: our own drawn cow (needs the image cleaned and traced to SVG (see future_improvements.md), then used as favicon, header logo and in empty states and celebrations. | ~5k | ⬜ |

## Won't do (and why)

| Idea | Why not |
|---|---|
| Our own vulnerability scanner or full data-flow (taint) analysis | Semgrep and CodeQL do it deeply; our value is overlaying their results (item 54). |
| Detecting AI-written code by writing style | Unreliable. Provenance comes from commit attribution only (item 53). |
| Runtime tracing / instrumentation | Hard, and it would end "static, local, deterministic". |
| An AI that auto-fixes your code | Crowded, hard to trust, and the opposite of our identity. |
| A full terminal UI (TUI) | It loses the boxes, which are our strength; command-line queries (item 49) give most of the benefit. |
| Google Drive / GitLab-API-specific connections | Drives don't hold code; plain `git` already covers GitLab (item 58). |
| More graph layouts, or a generic AI chat of our own | Neither is a differentiator; the MCP server (item 41) lets people bring their own AI. |
| A per-box "close what only this box uses" action | Dropped (2026-11-26): the box's button shows "✓ all open", and ✕, 🧹 and Undo already close things. |
| An "unused" marker inside a box's "Defined here" list | Dropped (2026-11-25); what nothing uses is covered by "What's dead?" (item 29), which looks across the whole project. |

---

# Done (archive)

Direction: make the UI cheery, guided and supportive (the Duolingo spirit: one clear next step, small chunks, friendly feedback,
visible progress, kind wording), while keeping a Compact density for power users. Own palette and wording, not Duolingo's brand.

| # | Item | Tokens | Status |
|---|---|---|---|
| 1 | New look: warmer palette, rounder shapes, bigger readable text, contrast, dark mode, Compact/Comfortable toggle | ~8k | ✅ |
| 2 | Collapsible rows in boxes: grouped by source file, small first view, "+N more" | ~7k | ✅ |
| 3 | Friendly voice: plain-language labels/tooltips, kind empty and error states | ~4k | ✅ |
| 1a | Boxes calm by default: "What's inside" and "Used by" made optional checkboxes; "What's inside" now in file order | ~4k | ✅ |
| 1b | Flat list in file order as the default (grouping optional) + "Uses 43 things from 7 files" summary line | ~4k | ✅ |
| 1c | Slim rows: file name moved to hover (optional checkbox), `×10 · line 49` on the right | ~3k | ✅ |
| 1d | Close a box (✕) and 🧹 Clear all | ~3k | ✅ |
| 1e | ✨ Tidy up (n8n-style auto-layout with lane wrapping), boxes make room for each other, arrows behind boxes | ~12k | ✅ |
| 4 | "Start here" panel (summary built from the graph, suggested first click) | ~8k | ✅ |
| 5 | Trail + back/forward (`main.go → report.go → render.go`) | ~7k | ✅ |
| 6 | Explored progress rings on folders + gentle celebration | ~5k | ✅ |
| 6a | ← back arrow (tabs and files, mirrors the browser's Back) and undo on the canvas (open, close, clear, tidy, drag; one "open all" = one step) | ~6k | ✅ |
| 6b | 🔭 Visualize all (whole canvas) + a big "open all" asks first (12 most used / all / cancel); one undo step; box row logic shared in `rows.ts` | ~7k | ✅ |
| 6c | Relations canvas kept while you visit other tabs (boxes, positions, arrows, path, undo, camera); back arrow restores it | ~5k | ✅ |
| 6d | Boxes: project rows only in the main list; libraries in a folded 📦 Packages list (one row per package, names on click, `</>` shows where the file uses it); built-ins merged in | ~6k | ✅ |
| 6e | Tree opens centred, and refits itself (glides) whenever you open or close a folder; Back/Undo icons drawn (not emoji); Reset all covers every Relations option; Cozy moved into Filters | ~5k | ✅ |
| 6f | Progress pill is display-only (not clickable); the logo and tab icon are a cow face 🐮; the name is written "CodeMap" in the app, README and messages (the command stays `codemap`) | ~2k | ✅ |
| 6g | Box file names in a green rounded pill; classic two-arrow ⟳ Sync latest code icon; Home label; optional Line numbers ("line 184", "334 lines") off by default; folder/refit and centring of the Tree | ~4k | ✅ |
| 6h | Folders and the whole project in Relations (items 83 and 84): panels of small file boxes, chips for closed folders, arrows only for the file you point at, size caps that ask first | ~14k | ✅ |
| 6i | Relations pages Map | Files (folder panels and full boxes never overlap, each page keeps its camera); "open files" on a folder panel; "open all" greyed out with a reason when a file uses nothing else | ~6k | ✅ |
| 6j | Optional extras in Filters, off by default: Packages (folded 📦 list), Details for debugging (the ⓘ), Line numbers; Reset all covers them | ~4k | ✅ |
| 6k | Toolbar: actions (undo, 🔭, ✨, 🧹) in a vertical strip under the top bar; ← climbs Files → Map → Tree; 🧹 clears only the page you are on; `</>` on every box opens the whole file; "open/close all folders" toggles; short progress tooltip | ~5k | ✅ |
| 6l | Fix: folder panels and chips ignored the real mouse (React Flow switches pointer events off on non-draggable boxes); folder tests now click with a real mouse; camera fit keeps panels clear of the toolbar | ~3k | ✅ |
| 6m | Same-file method calls (item 80); the Impact page and radar (items 26 and 27); fix: Line numbers and Details for debugging were never remembered across reloads (the server dropped unknown filter keys) | ~14k | ✅ |
| 6n | 2026-11-26 round: search-box questions (`blast`, `path`, `dead`) and `codemap dead` (items 29, 92); Impact page kept across tabs (93); `</>` on API and Impact boxes; 💥 in the action strip; compass (center view) on Tree, Relations, API; Tidy up fits below the bar; 🔭 follows the whole chain; "✓ all open"; box sections share one inset (no strips, no bullets); crash screen and the Tree drag crash fixed (85); Sync updates open boxes (86); no-cache for the page | ~30k | ✅ |
| 7 | Motion polish (pop-in, edges draw themselves, camera glides) | ~5k | ✅ |
| 8 | Update UI tests for all of the above | ~5k | ✅ |
| 9 | Code drawer: click a symbol -> its code (highlighted) beside the caller's use lines; needs end lines, a /source endpoint, a small highlighter | ~14k | ✅ |

## Round 2: feedback from first real use (2026-11-23)

Found while using it; two of these are my bugs. Questions for the user are listed under the table; nothing here is built yet.

| # | Item | Tokens | Status |
|---|---|---|---|
| 10 | **Bug:** every clickable row is at 50% opacity (the tree's `.link` rule leaks onto `.row.link`), which is why names look grey | ~1k | ✅ |
| 11 | **Bug:** switching colour mode ("by type") rebuilds the canvas and wipes all boxes but the first; recolour in place, keep boxes, arrows and trail | ~3k | ✅ |
| 12 | Code drawer: file name beside the "What it does" heading (like "Where it's called · findings.go") | ~1k | ✅ |
| 13 | Boxes show only the top 4 rows then "+x more"; "+x more" and "show less" are a real toggle | ~3k | ✅ |
| 14 | "+4 built-in library imports" becomes a collapsible group (▸/▾) that expands underneath and folds back | ~2k | ✅ |
| 15 | Kind tags on rows (func, method, struct, interface, type, class, const, var, enum); analyzer: tell Go struct / interface / alias apart. Also makes labels like `Design.Explain` and `Unknown` self-explanatory | ~5k | ✅ |
| 16 | Click a row: highlight the box it leads to (halo) and its arrow (brighter/thicker), glide there if off-screen; maybe a lighter highlight on hover | ~4k | ✅ |
| 17 | Arrows don't animate (static); solid for sure matches, dashed only for best guesses | ~1k | ✅ |
| 18 | Top bar (Tidy up / Clear all / trail) collapsible with a small chevron, remembered | ~3k | ✅ |
| 19 | Project name: move out of the header next to "codemap" (proposal: browser tab title + inside the progress pill) | ~1k | ✅ |

Decisions taken (the user did not answer; veto any): arrows solid = sure / static dashed = best guess (importer arrows solid purple); hover highlight AND click highlight; project name in the tab title and the progress pill; toolbar collapses behind a ⌃ chevron.

## Round 3: getting ready to publish (2026-11-23)

| # | Item | Tokens | Status |
|---|---|---|---|
| 20 | README rewritten (quick start, what you get, how to read it, shortcuts, languages, CLI, privacy, honest limitations, how it works, dev) + 5 screenshots of codemap analysing itself in `docs/screenshots/` | ~7k | ✅ |
| 21 | `package.json`: stale `bin` removed, description updated | ~0.5k | ✅ |
| 22 | Server refuses any `Host` other than localhost / 127.0.0.1 / [::1] (DNS-rebinding guard) + test | ~1.5k | ✅ |
| 23 | Found while taking screenshots: two boxes showed the halo at once (library selection vs ours), cramped titles (`analyz…`, `getPar…`); fixed + test (mutation-checked) | ~2k | ✅ |
| 24 | **`codemap` command**: run `codemap` inside any folder (e.g. from the VS Code terminal) and it analyses the current directory, picks a free port and opens the browser. Needs: default dir = cwd, auto-open (`xdg-open`/`open`/`start`, `--no-open`), free-port fallback, a real build (compile CLI + ship `viewer/dist`) with a working `bin`, `npm link` instructions, optional VS Code task, a CLI test. Discussed only | ~5k | ✅ |

Before pushing (the user's calls): choose and add a LICENSE; decide which commit email to use (the global git identity is a personal Gmail); decide whether `TODO.md` stays public (it is written as a working log).
Item 24 is done: `npm install` builds the command, `npm link` registers it, `codemap` in any folder opens it (README has the steps and an optional VS Code task).

## Round 4 progress (2026-11-24, finished from the backlog above)

| # | Item | Notes |
|---|---|---|
| 79 | Per-project saved state | Progress, filters, Start-card choice and colour/size/toolbar are saved by the server in the user's config folder keyed by the project's full path (survives port changes; same-named folders no longer mix); old browser-stored values are imported once; same-origin-only writes |
| 25 | Function-level callers | Same-file references for Go / JS-TS / Python, uses attributed to the enclosing function |
| 49 | Command-line questions | `codemap who-uses / blast / path`, `--json` |
| - | Emoji buttons | Tidy up (sparkles), Clear all (broom) and colours (palette) are icon-only with hover tooltips; the size button stays as it was |
| - | Fresh-clone check | Found that the GitHub snapshot was older than the code (pushed 2026-11-23 18:45, before the `codemap` command), and that two ignore-tests failed in a real clone because they relied on files git itself ignores; tests now create those files; README got a `command not found` troubleshooting section. Verified: clone, install (builds), 131 tests, link, run |

