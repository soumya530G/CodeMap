# CodeMap

**See how a codebase fits together.** Point CodeMap at a project folder and explore it in your browser: a folder tree, floating boxes that show what each file
uses from the others (click a row to follow it to where it is defined), and a map of which files call which server endpoints.

Everything is worked out by reading the code (no AI, no network, nothing leaves your machine), and the same project always gives the same picture.

![The tree, with the "Start here" card](docs/screenshots/tree-start.png)

## Quick start

You need **Node.js** and npm. It was developed and tested on Node 26; I haven't tried older versions.

```bash
git clone <this repo> codemap && cd codemap
npm install        # also builds the web page and the command
npm link           # once: makes the `codemap` command available everywhere
```

Then, in any project folder (for example the terminal inside VS Code, which opens in your workspace):

```bash
codemap            # reads the current folder and opens it in your browser
```

You do the clone, install and link **once**, not per project: nothing is installed into, or written to, your projects. Next time, just run `codemap` in whichever project you want to look at.
Looking at several projects at once? Run `codemap` in each folder (separate terminals); each gets its own port and browser tab.

That's it: it picks a free port (4173 if available), opens the page, and keeps running until you press `Ctrl+C`. The page picks up your latest code when you press the **Sync latest code** button (the two circling arrows, top right), and only re-parses the files that changed. Reloading the page reads the project again, so a reload shows your latest edits too; the project is read in the background as soon as `codemap` starts (so the page opens sooner), and requests that arrive together share one reading.

Prefer not to link it? `npm run serve -- /path/to/your/project` does the same from inside the CodeMap folder (run `npm run build` first if you changed anything).

<details>
<summary>`codemap: command not found`?</summary>

1. **Did the build run?** After `npm install` there must be a `dist/cli.js` file in the CodeMap folder. If not, run `npm run build` (newer npm versions print a warning about blocked install scripts; the one about `esbuild` is harmless).
2. **Is the command linked?** `ls "$(npm prefix -g)/bin"` should list `codemap`. If it doesn't, run `npm link` again *after* the build.
3. **Is that folder on your `PATH`?** `echo "$(npm prefix -g)/bin"` must appear in `echo $PATH`. With a version manager (mise, nvm, asdf) you may need a new terminal, or `mise reshim` / `hash -r`.
4. **Is it the current version?** The command needs `"bin"` in `package.json` and a `src/launch.ts` file; an older clone doesn't have them. `git pull`.

Without linking, `npm run serve -- /path/to/your/project` always works from inside the CodeMap folder.
</details>

<details>
<summary>Open it from VS Code with one click (optional)</summary>

Add this to your project's `.vscode/tasks.json`, then run it from **Terminal → Run Task** or the Command Palette (**Tasks: Run Task → codemap**):

```json
{
  "version": "2.0.0",
  "tasks": [{ "label": "codemap", "type": "shell", "command": "codemap", "problemMatcher": [], "isBackground": true }]
}
```
</details>

## What you get

**Tree.** Your folders and files, colour-coded by type. Click a folder to open it, a file to see what it connects to. Small rings show how much of each
folder you have explored, and finishing a folder gets a little celebration.

**Relations.** Each file is a box that lists, in the order they appear in the file, the things it uses from other files, with a small tag for what kind of
thing each one is (`func`, `struct`, `class`, `const`...). Click a row to open the file that defines it; an arrow shows the link and the box you are on gets a yellow halo.
Hover a row to preview where it goes. A trail at the top remembers the path you followed.

**Folders.** Hover a folder in the Tree and press **↗** (or open `/?file=dir:src`, or `dir:.` for the whole project): the folder becomes a panel of small file boxes,
with a dashed chip for each sub-folder. Click a chip to open that folder next to it (✕ closes it again), or **open all folders** to open everything inside
(it asks first when that would be a lot of boxes). Nothing is drawn between files until you point at one: its arrows appear, the files it uses are outlined
in blue and the files that use it in purple, and the rest quieten. The Relations tab then has two pages, **Map | Files**: the Map holds the folder panels and small file boxes, and the Files page holds the full boxes you open, so the two never overlap
and each keeps its own camera. Click a small file box (or press **open files** on a folder) to open full boxes on the Files page; the small box stays on the Map, marked as open.
A folder with more than 150 files shows the most connected ones first, with a "+ show N more" button.

**What breaks, and how A reaches B.** Open the code drawer (`</>`) on a function or a file and press **💥 What breaks if I change this?**: after a few seconds of a radar animation
(click or Esc to skip; it is not shown when your system asks for reduced motion) you get an **Impact** page: the thing you change on the left, then the things that use
it directly, then the users of those, step by step to the right, with routes last and arrows pointing at what each box uses. Point at a box to light the chain back to the
thing you change; click a box to open its file. Dashed boxes are best guesses. **🧭 Path to…** asks for another function or file and shows the shortest chain from one to
the other (or says there is none, and whether the other direction exists). The compass button (bottom right of the Tree, Relations and API views) brings every block back into view if you zoomed out too far or panned away; it moves the camera only, never the blocks. The 💥 button in the action strip asks it about the file you are on, and every box on the API tab has a `</>` button that shows the code behind it (an endpoint shows its handler) with the same two questions. **Got an error?** Open the **🧯 Error** tab next to Map, Files and Impact (or paste the trace straight into the search box) and paste its stack trace (Python, Node, Firefox or Go); **Try an example** shows it working on a made-up trace built from your own code. CodeMap reads the frames, keeps the ones in your project (library frames are counted and skipped), and shows them as a row of boxes in call order, with the one where it failed in red; `</>` on a box shows the code, with the failing line marked, and 💥 on the red box shows what else it could break. You can also type the question in the search box: `blast Config`, `path handler db` (or `path A -> B`), `dead` for what nothing seems to use, or `missing` for things that are used but are not there (the classic mistake in AI-written code: importing or calling a function nobody wrote, with a "did you mean…?"). It only lists what it can prove: it found nothing wrong in about 17,000 files of real Python, JavaScript/TypeScript and Go code that are known to work. The same answers are available in the terminal as `codemap blast`, `codemap path` and `codemap dead`. The Impact page stays with your canvas while you visit other tabs. Your boxes stay put while you look at the Tree or API tabs, and are there when you come back (until you reload the page).

On the canvas toolbar: **Undo**, **🔭 Visualize all** (opens every file the boxes use, then the files those use, and so on until nothing new turns up, and tidies them; a lot of new boxes asks first. A box's own **open all** opens just the files that one file uses),
**✨ Tidy up** and **🧹 Clear all**. Opening more than 12 new boxes at once asks first: the 12 most used, all of them, or cancel.

![Following a call from file to file](docs/screenshots/relations.png)

**Code drawer.** Hover a row and click `</>` to read the code behind it, in a panel on the right, next to the exact lines that use it.

![The code drawer](docs/screenshots/code-drawer.png)

**API.** Client files on the left, endpoints in the middle, the server code that handles them on the right. Calls that match no route, and calls to other
services, are shown too.

![The API view](docs/screenshots/api.png)

Also: **search** across files, functions, folders and endpoints; **filters** per tab; a **Start here** card with a best-guess place to begin; ⓘ on any box (turn on **Details for debugging** in Filters) to see
what the analyzer found in that file; **Tidy up** to arrange boxes neatly; PNG export; light and dark (follows your system) and a **Compact** text size (in ⚙ Filters).

![Dark mode](docs/screenshots/relations-dark.png)

### Reading the picture

| You see | It means |
|---|---|
| Solid arrow | A sure match: this exact name is defined there |
| Dashed arrow, **best guess** chip | Likely, but inferred: through a re-export, a wildcard, or from how a variable was created (`w = new Widget(); w.run()`) |
| `×4 · line 49` | Used 4 times; the first use is on line 49 of this file (hover for all lines) |
| Red dashed box (API view) | An endpoint is called but no server route matches it |
| 📦 Packages | Libraries a file imports from outside your project, one row per package (click it for the names, `</>` for where the file uses it). Off by default (tick **Packages** in Filters); folded when on, and the language's built-in libraries join it once ticked too |
| Ring on a folder | Green arc: part explored. Gold ring: all of it |

### Keyboard

| Keys | Does |
|---|---|
| `/` or `Ctrl`/`⌘`+`K` | Search (↑ ↓ to choose, Enter to open) |
| `Esc` | Close the code drawer, the Start card or the search results |
| `Alt`+`←` / `Alt`+`→` | Back / forward through the tabs and files you've visited (same as the ← button and your browser's Back) |
| `Alt`+`Shift`+`←` / `→` | Previous / next file along your trail |
| `Ctrl`+`Z` | Undo your last change on the canvas (also the Undo button) |

You can also link straight to a view: `/?file=file:src/app.ts` opens a file in Relations, `/?tab=api` opens the API view.

## What it understands

| Language | Reads | API detection |
|---|---|---|
| **Python** | `import`, `from ... import` (including relative), classes, functions and methods | Flask and FastAPI routes (including `Blueprint`/`APIRouter` prefixes); `requests` / `httpx` calls |
| **Go** | imports (resolved through `go.mod`), functions, methods, structs, interfaces, types, constants; uses of names from other files of the same package | `net/http`, gin, echo and chi routes (including `Group` / `Route` prefixes); `net/http` client calls |
| **JavaScript / TypeScript / TSX** | `import`, re-exports, `require`, `import()` with a literal path, `tsconfig` paths, classes, functions, types | Express and Fastify routes (including `app.use('/api', router)` mounts); `fetch`, `axios`, and local fetch helpers |
| **HTML** | `<script src>`, `<link href>`, and which CSS rules each `class=` / `id=` uses | |
| **CSS** | `@import`, class and id selectors | |

Anything else still appears in the tree, just without relations.

## Command line

```bash
codemap [dir]                              # the visualizer; dir defaults to the current folder
codemap analyze [dir] -o graph.json        # just write the graph, no UI
codemap --help
```

### Ask questions from the terminal

The same exact answers as in the viewer, for the terminal, scripts, CI and AI agents (add `--json` for machine-readable output):

```bash
codemap who-uses Summarize          # who references it: functions (or files), with lines
codemap blast Summarize             # if you change it: callers of callers, files affected, endpoints and the files that call them
codemap path main.go Render         # how A reaches B: the shortest chain of calls / imports (or "no path", and whether B reaches A)
codemap dead                        # what nothing seems to use: files, functions/classes, endpoints (tests and entry points left out)
codemap missing                     # things used but not there: an import of a name or file that does not exist, a call to a method the class does not have, a Go package member that is not defined, with "did you mean…?" (exit code 3 if any, so CI can use it)
```

A thing is a symbol name, a file path or name, `path#name` (e.g. `a.py#helper`), or an endpoint such as `"GET /users"`. If a name matches several things you get the list
and exit code 2 instead of a guess. `--dir <folder>` analyses another project, `--depth <n>` limits how far `blast` follows callers.
Every use is attributed to the function around it, and answers marked **[best guess]** involve at least one inferred link.

| Flag | Meaning |
|---|---|
| `-p`, `--port <n>` | Port to listen on. Default 4173; if that is busy the next free one is used. An explicit port is respected exactly (and is an error if taken). |
| `--no-open` | Don't open the browser (also: set `CODEMAP_NO_OPEN=1`) |

Working on CodeMap itself: `npm run dev -- <dir>` runs the server plus a hot-reloading viewer at http://localhost:5173; `npm run build` rebuilds the page and the command.

Tuning (flags, or a `codemap.config.json` in the project folder):

| Flag | Config key | Meaning |
|---|---|---|
| `--ignore <pattern>` (repeatable) | `"ignore": ["generated/", "*.pb.go"]` | Extra `.gitignore`-style patterns to skip |
| `--no-gitignore` | `"respectGitignore": false` | Don't read `.gitignore` files (root and nested ones are honoured by default) |
| `--max-file-kb <n>` | `"maxFileKB": 1000` | Skip files bigger than this |

`node_modules`, `.git`, `dist`, `build`, `vendor` and similar folders are always skipped, and minified or bundled files are listed but not parsed.
`CODEMAP_PROFILE=1` prints how long each phase took.

**Big projects.** On a Go repository with about 6,400 files after `.gitignore` (about 58,000 on disk), the first load takes roughly 35 seconds and a refresh about 2.5 seconds,
because only changed files are parsed again.

## Privacy and safety

- It runs only on your machine and makes no network requests. There is no telemetry; fonts and the syntax highlighter are bundled.
- The server listens on `127.0.0.1` only, and refuses any request whose `Host` header is not `localhost`, `127.0.0.1` or `[::1]`, so a web page you visit cannot reach it by rebinding a name to your machine.
- The code drawer reads files through `/source`, which serves only **code files the analyzer found inside the project folder**. It refuses `..`, absolute paths, `.env`-style files and anything else, and never returns more than 400 lines at once.
- CodeMap remembers a few things for you: which files you have explored, your filters, whether you closed the Start card, and your colour/size/toolbar choices. They are saved in your user config folder (`~/.config/codemap/` on Linux, per project and keyed by the project's full path, so they survive a port change and two folders with the same name never mix). Nothing is ever written inside your project. Set `CODEMAP_HOME` to move the folder; delete it to forget everything.

## Limitations

CodeMap reads code; it does not run it. That means:

- **No type inference across functions.** `w.run()` is linked only when the type of `w` is visible in the same file (`new Widget()`, a typed parameter, `var c pkg.Client`). Calls through interfaces are not followed.
- **Usage counts are name matches,** not scope analysis: a local variable with the same name as an import is counted too.
- **Function-level callers** see same-file calls, cross-file uses, and calls between the methods of a class: `self.b()`, `this.b()`, `super().b()`, `Class.b()` and a Go method calling its receiver's other methods (also across the files of a package). A method found on a base class is marked as a best guess, since a subclass may override it. Calls through interfaces (for example `net/http` calling your `ServeHTTP`), calls on a variable that merely holds an instance of the class, and dynamic dispatch are invisible, so "nothing uses this" means "no direct reference", not "safe to delete".
- **Go references within a package** (no import involved) are found with a text scan of each file, comment- and string-aware, and are marked as a best guess when the file also declares that name locally.
  An interface method spec or a multi-name field list (`A, B int`) can occasionally look like a reference.
- **Default exports** are not resolved to a symbol, and `import(variable)` or other computed paths are skipped.
- **API detection** covers the frameworks listed above and string-literal URLs. Other frameworks, URLs built entirely from variables, and calls in test files are not shown.
- **Languages:** Python, Go, JavaScript/TypeScript, HTML and CSS only (for now).

## How it works

```
project folder ──► analyzer ──► graph.json ──► viewer (React)
                   tree-sitter   nodes + edges   tree · relations · API
```

1. **Analyzer** (`src/analyzer/`). Parses each file with tree-sitter (WebAssembly grammars, so no native build), extracts imports and definitions, resolves imports to files
   (`tsconfig` paths, Python packages, `go.mod`, relative paths), then links names to where they are defined. Output is sorted, so the same input always gives byte-identical output.
2. **Graph.** Nodes are folders, files, symbols, external packages and API endpoints. Edges are `imports`, `uses`, `calls` and `handles`, each marked `exact` or `heuristic`.
   Folder/file/symbol nesting is implied by paths and is not stored.
3. **Server** (`src/serve.ts`). Serves the viewer and `/graph.json`, caches parsed files between refreshes, and serves code slices through `/source`.
4. **Viewer** (`viewer/src/`). React, [React Flow](https://reactflow.dev) for the boxes and arrows, d3-hierarchy for the tree, highlight.js for the code drawer.

## Development

```bash
npm test          # over 100 automated tests
npm run dev -- <dir>
```

The tests cover the analyzer (fixture projects in `test/fixtures/`), search ranking, the tidy-up layout, progress, the syntax highlighter, the server and its `/source` safety rules,
and the whole UI end to end. The UI tests drive a real headless Chrome/Chromium over the DevTools protocol, with no extra dependency; they skip themselves if no browser is installed.

```
src/analyzer/    parsing, per-language extractors, import resolution, graph assembly
src/cli.ts       the `codemap` command; src/launch.ts opens the browser and finds a free port
src/serve.ts     local server (graph, source slices, static viewer)
viewer/src/      the web app
test/            unit, server and browser tests, plus fixtures/
docs/            screenshots
```

Plans and parked ideas live in [`TODO.md`](TODO.md) and [`future_improvements.md`](future_improvements.md).
