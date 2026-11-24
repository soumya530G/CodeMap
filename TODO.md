# Todo

**Where we are:** the core app is built and tested (tree, relations, API map, search, filters, Start here, code drawer, trail, progress, tidy-up, `codemap` command, README with screenshots).
Everything finished is kept in the **Done** archive at the bottom. This page is the plan, **ordered by priority: higher impact first**.

**Direction (the wedge):** *the trust layer for code you didn't write yourself, including AI-written code*: answer "what did it change, do I understand it, is it safe?" with exact,
checkable facts (no guessing, no LLM in the core). Ranking = impact on that wedge, then what it unlocks, then cost, then credibility. Token figures are rough estimates.
Item numbers are stable IDs (earlier messages refer to them); the order of rows is the priority.

## Decisions waiting on you

- **License**: none yet; without one others have no right to use the code (MIT is the usual choice).
- **Commit email** for the public repo: the global git identity is a personal Gmail; a GitHub no-reply address can be set for this repo only.
- **Is `TODO.md` public?** It is a working log (it says "the user"): keep, trim or leave out of the repo.
- **The wedge and the order below** ("the trust layer for code you didn't write yourself, including AI-written code"): confirm or reorder.
- **Learnings mode default**: suggestion is Beginner on the first visit, with a Beginner/Senior switch that is remembered.
- **Icon**: install `vtracer` or write our own tracer; white or transparent face; where it goes; keep the name "codemap"?; is the drawing yours.

## Tier 1: do next. The foundation, and what makes codemap useful for AI-era code  (about 72k tokens still to do, before the "+" ones)

> Questions mode: *"People don't open a tool to see a graph; they ask: If I change this, what breaks? How does A reach B? What happens when the user clicks this? What's dead, what's cyclic, what breaks the architecture rules?"*

| Rank | # | Item | What it is | Tokens | Status |
|---|---|---|---|---|---|
| 1 | 79 | **Per-project saved state (bug)** | Your progress, "Start here" choice and preferences are saved in the browser under the folder's *name*, and browsers keep that per port. So two projects with the same folder name (two `app` folders) share progress, and if the port changes between runs (4173 busy, so 4174) everything looks reset. Save the state per project (keyed by the full folder path) on the server side instead, e.g. in the user's config folder; not inside the project. | ~4k | ✅ |
| 2 | 25 | **Function-level callers** | Turn "this file uses that symbol" into "this function calls that function" (each use is matched to the function around it). Almost everything below needs it.  **Done** (2026-11-24): uses are attributed to the enclosing function, including same-file calls (new analyzer pass for Go, JS/TS, Python); engine in `src/shared/query.ts`. | ~3k | ✅ |
| 3 | 26 | **"If I change this, what breaks?"** | Blast radius: everything that depends on a function, type or file, transitively, with counts of files and endpoints affected.  **Engine + command line done; the boxes view in the viewer is still to do.** | ~5k | 🟡 |
| 4 | 27 | **"How does A reach B?"** | The shortest chain between any two things, drawn as boxes; says so when there is no path.  **Engine + command line done; drawing the path as boxes in the viewer is still to do.** | ~3k | 🟡 |
| 5 | 80 | **Same-file method calls** | Calls between methods of one class (`self.b()`, `this.b()`, a Go receiver calling its own method) are not linked yet, so blast radius misses those callers. Add them (typed receiver / `self` / `this` resolved to the enclosing class). Found while testing item 25. | ~4k | ⬜ |
| 6 | 49 | **Command-line queries** | `codemap who-uses X`, `blast X`, `path A B` with JSON output: the same answers in a terminal, in CI and for AI agents (this replaces a TUI).  **Done**: `codemap who-uses | blast | path`, `--json`, `--dir`, `--depth`. | ~5k | ✅ |
| 7 | 41 | **Our own MCP server** | The questions above as read-only tools any AI client (Claude Code, Cursor...) can call, so AI gets exact, checkable facts instead of guessing. We ship no model. | ~10k | ⬜ |
| 8 | 50 | **Hallucination check** | Finds references to things that don't exist (an import of a missing function, a call to a method nobody defined): the classic AI-code mistake. | ~5k | ⬜ |
| 9 | 29 | **What's dead?** | Files nothing imports, exports nothing uses, endpoints nobody calls (dynamic use stays invisible, and we say so). | ~3k | ⬜ |
| 10 | 35 | **Accuracy benchmark** | Compare our links with compiler-level ground truth on known repos and publish precision/recall: turns "trust us" into numbers. | ~8k | ⬜ |
| 11 | 38 | **Structural PR diff + surprise detector** | What a change does to the structure: new dependencies, endpoints, network/file/shell calls, broken links, on one screen for review. | ~15k | ⬜ |
| 12 | 28 | **"What happens when the user clicks this?"** | Trace one request end to end: UI, API call, endpoint, handler, what the handler calls, database (adds database-access detection: database/sql, gorm, SQLAlchemy, Prisma, literal SQL). | ~10k | ⬜ |
| 13 | 51 | **Agent context pack** | A compact, token-budgeted map of the code sized for an AI's limited memory, plus a generated `AGENTS.md` / `CLAUDE.md` overview that never goes stale. | ~4k | ⬜ |
| 14 | 52 | **Stack-trace paste** | Paste an error's stack trace and see the path light up on the map. | ~5k | ⬜ |

## Tier 2: high impact next. Provenance, security, learning, sharing  (about 140k tokens still to do, before the "+" ones)

| Rank | # | Item | What it is | Tokens | Status |
|---|---|---|---|---|---|
| 15 | 53 | **AI-code provenance map** | Colour the map by who wrote what using commit attribution (e.g. `Co-Authored-By` lines): where the AI code is, how tested it is, how often it changes. Novel, and a study across open-source repos is publishable. Only works where commits carry attribution; shows its confidence. | ~8k | ⬜ |
| 16 | 54 | **Scanner-result overlay** | Overlay results from existing scanners (SARIF, `npm audit`, `pip-audit`) on the map and mark which are reachable from a public endpoint, to cut alert noise. We do not write our own scanner. | ~10k | ⬜ |
| 17 | 81 | **Runtime freshness (offline)** | Find the language/runtime versions a project uses (`.python-version`, `pyproject.toml` `requires-python`, `Dockerfile` `FROM python:3.9`, CI `setup-python`, `go.mod`, `package.json` engines, `.nvmrc`, `.tool-versions`) and say whether each is current, still supported, security-fixes-only or end-of-life, with the dates. Uses a **dated snapshot** shipped with codemap and labelled "as of <date>"; the code never hardcodes what "latest" is (it goes stale, and it can't be known from the code). Suggestion only, never an auto-upgrade. | ~4k | ⬜ |
| 18 | 82 | **Dependency freshness (opt-in online) + upgrade impact** | `codemap --check-updates`: compare each declared dependency (`requirements.txt`, `pyproject.toml`, `go.mod`, `package.json`) with the latest release from public registries (PyPI, npm, the Go proxy, endoflife.date). Sends only package names and versions, never code; off by default. Each finding says how far behind it is and that a major bump may need changes, and adds what only we can: **"upgrading this touches these N files"** (from where the package is imported / the blast radius). Pair with the scanner overlay (item 54) for known-vulnerable versions. | ~8-11k | ⬜ |
| 19 | 42 | **Learnings: engine** | Catalogue format and detection: imported libraries, call names, syntax-tree features, code shapes. | ~8k | ⬜ |
| 20 | 43 | **Learnings: starter catalogue** | 40-60 reviewed concepts for Python, Go, JS/TS incl. security signals; each has a short explanation, a category, a level and an "assumed for seniors" flag. | ~8k | ⬜ |
| 21 | 44 | **Learnings tab (with Beginner / Senior modes)** | Cards with the explanation, where it is used in THIS project ("open example" opens the real code), and "got it" progress. Beginner mode shows every concept; Senior mode hides the basics a senior is assumed to know. Mode is remembered. | ~9k | ⬜ |
| 22 | 39 | **Distribution** | Publish to npm (`npx codemap`), a gallery run on well-known open-source repos, a demo GIF, a more distinctive name: how people find it. | ~10k+ | ⬜ |
| 23 | 34 | **Shareable export** | A single self-contained HTML file (no server) to send or attach to a PR. | ~10k | ⬜ |
| 24 | 56 | **Show doc comments** | Show the comment or docstring above a function in the drawer and on hover: the author's own explanation of intent, no AI. | ~2k | ⬜ |
| 25 | 57 | **File profiles** | One deterministic sentence per file, e.g. "A leaf: used by 9 files, uses only the standard library". | ~4k | ⬜ |
| 26 | 58 | **Input sources** | `codemap <git URL | zip | PR number>`: analyse without cloning by hand (GitLab and others work through plain git). | ~4k | ⬜ |
| 27 | 30 | **What's cyclic?** | Dependency loops between files and folders, each one openable. | ~2k | ⬜ |
| 28 | 31 | **Architecture rules** | Layer rules you write in `codemap.config.json` (e.g. "ui must not import db"); lists every violating link. | ~4k | ⬜ |
| 29 | 55 | **Architecture map** | A zoomed-out view: folders as boxes, arrows weighted by how much one uses another, drill down to files; exportable as a one-page diagram for a README. | ~10k | ⬜ |
| 30 | 32 | **Git history overlay** | Hotspots (churn), files that change together, who knows what; local and deterministic. | ~12k | ⬜ |
| 31 | 33 | **Tour mode** | An auto-ordered reading path through the project (dependencies first), using the trail and progress we already have. | ~10k | ⬜ |
| 32 | 59 | **Coverage import + heat modes** | Read an existing coverage file; colour the tree by size, complexity, coverage or churn. | ~6k | ⬜ |
| 33 | 47 | **Risky and untested** | Risky calls (shell, SQL built by joining strings, file paths, deserialisation) that tests never run; needs the coverage import. | ~6k | ⬜ |
| 34 | 60 | **"Where are the tests for this?"** | Map a function to the test files that reference it. | ~5k | ⬜ |

## Tier 3: valuable, later  (about 204k tokens still to do, before the "+" ones)

| Rank | # | Item | What it is | Tokens | Status |
|---|---|---|---|---|---|
| 35 | 45 | **Concept chips on boxes** | "Concepts in this file" chips on each box and in the drawer, linking to the Learnings card. | ~3k | ⬜ |
| 36 | 46 | **Pattern and algorithm clues** | Singleton, middleware chain, factory, heap/tree/queue use, recursion, caching: shown as "looks like", never as fact. | ~8k | ⬜ |
| 37 | 61 | **Configuration map** | Every environment variable and config key: where it is read, and its default. Helps new people and whoever runs the service. | ~4k | ⬜ |
| 38 | 62 | **Dependency hygiene** | Packages the code imports but doesn't declare, and ones declared but never used. | ~4k | ⬜ |
| 39 | 63 | **A tiny query language** | Typed queries like `uses:Agg`, `path:A->B`, `dead:`, `cycle:`; deterministic and shareable as links; the same engine as the MCP tools. | ~6k | ⬜ |
| 40 | 64 | **Config-defined patterns** | Let users teach codemap their own framework in a config file ("functions named `handleX` are endpoints"): covers the long tail without us writing each framework. | ~8k | ⬜ |
| 41 | 65 | **Monorepo awareness** | Workspaces and packages as real units, with links between them. | ~8k | ⬜ |
| 42 | 66 | **Deployment layer** | Read `Dockerfile` / `docker-compose.yml` (Kubernetes later): services, ports, dependencies, each linked to the code folder it builds. | ~10k | ⬜ |
| 43 | 67 | **Attack-surface map** | Every entry point and the dangerous calls it can reach (shell, SQL, file write); heuristic, and labelled so. | ~10k | ⬜ |
| 44 | 68 | **Copy as Markdown with permalinks** | Turn what you are viewing (a trail, a blast radius) into a snippet with links to the exact lines on GitHub, for PRs and incident notes. | ~4k | ⬜ |
| 45 | 69 | **VS Code extension + follow mode** | "Show in codemap" from the editor, and the canvas follows your cursor. | ~10k | ⬜ |
| 46 | 70 | **CI report** | A GitHub Action that posts the structural PR diff as a comment. | ~6k | ⬜ |
| 47 | 71 | **Quiz me** | After a tour, questions built from the graph ("Which file defines `Agg`?"): onboarding that sticks. | ~6k | ⬜ |
| 48 | 72 | **Milestone badges** | "Found the entry point", "Followed a request end to end", "Explored a whole package": meaningful, never nagging. | ~3k | ⬜ |
| 49 | 73 | **Authored tours** | Human-written walkthroughs stored in a `.codemap/` file in the repo and shared with the team; each stop is anchored to a symbol, so the tour survives edits. | ~10k | ⬜ |
| 50 | 74 | **Architecture over time** | A slider that replays how the structure changed across git history (when a dependency or cycle appeared). Great demo. | ~15k | ⬜ |
| 51 | 75 | **More API frameworks** | Django, Spring, Next.js, Rails, Laravel. | ~10-15k each | ⬜ |
| 52 | 76 | **Default-export resolution** | Link `import x from './y'` to the symbol that is the default export. | ~6k | ⬜ |
| 53 | 77 | **Scope-aware usage tracking** | Stop counting a local variable that shadows an import. | ~12k | ⬜ |
| 54 | 36 | **Precise backends (optional)** | Use SCIP indexers for TypeScript / Go / Python when installed, fall back to tree-sitter; the "best guess" chip already marks the difference. | ~20k+ each | ⬜ |
| 55 | 37 | **More languages** | Java first, then C#, then Rust and C/C++. | ~20k+ each | ⬜ |
| 56 | 40 | **Scale** | Parse in worker threads, persist the per-file cache on disk (first load on huge repos is ~35s). | ~16k | ⬜ |
| 57 | 48 | **AI review through our MCP server** | Deterministic triage first, then an AI reviews only that shortlist with the evidence; results always marked as AI-made. | later | ⬜ |
| 58 | 78 | **Cow icon / mascot** | Parked: needs the image cleaned and traced to SVG (see future_improvements.md), then used as favicon, header logo and in empty states and celebrations. | ~5k | ⬜ |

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

