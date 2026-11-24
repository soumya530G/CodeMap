# codemap

**See how a codebase fits together.** Point codemap at a project folder and explore it in your browser: a folder tree, floating boxes that show what each file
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

That's it: it picks a free port (4173 if available), opens the page, and keeps running until you press `Ctrl+C`. The page re-reads the project when you press **↻**, and only re-parses the files that changed.

Prefer not to link it? `npm run serve -- /path/to/your/project` does the same from inside the codemap folder (run `npm run build` first if you changed anything).

<details>
<summary>`codemap: command not found`?</summary>

1. **Did the build run?** After `npm install` there must be a `dist/cli.js` file in the codemap folder. If not, run `npm run build` (newer npm versions print a warning about blocked install scripts; the one about `esbuild` is harmless).
2. **Is the command linked?** `ls "$(npm prefix -g)/bin"` should list `codemap`. If it doesn't, run `npm link` again *after* the build.
3. **Is that folder on your `PATH`?** `echo "$(npm prefix -g)/bin"` must appear in `echo $PATH`. With a version manager (mise, nvm, asdf) you may need a new terminal, or `mise reshim` / `hash -r`.
4. **Is it the current version?** The command needs `"bin"` in `package.json` and a `src/launch.ts` file; an older clone doesn't have them. `git pull`.

Without linking, `npm run serve -- /path/to/your/project` always works from inside the codemap folder.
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

![Following a call from file to file](docs/screenshots/relations.png)

**Code drawer.** Hover a row and click `</>` to read the code behind it, in a panel on the right, next to the exact lines that use it.

![The code drawer](docs/screenshots/code-drawer.png)

**API.** Client files on the left, endpoints in the middle, the server code that handles them on the right. Calls that match no route, and calls to other
services, are shown too.

![The API view](docs/screenshots/api.png)

Also: **search** across files, functions, folders and endpoints; **filters** per tab; a **Start here** card with a best-guess place to begin; ⓘ on any box to see
what the analyzer found in that file; **Tidy up** to arrange boxes neatly; PNG export; light and dark (follows your system) and a **Compact** mode for small text.

![Dark mode](docs/screenshots/relations-dark.png)

### Reading the picture

| You see | It means |
|---|---|
| Solid arrow | A sure match: this exact name is defined there |
| Dashed arrow, **best guess** chip | Likely, but inferred: through a re-export, a wildcard, or from how a variable was created (`w = new Widget(); w.run()`) |
| `×4 · line 49` | Used 4 times; the first use is on line 49 of this file (hover for all lines) |
| Red dashed box (API view) | An endpoint is called but no server route matches it |
| 📚 Built-in libraries | The language's standard library, folded away by default |
| Ring on a folder | Green arc: part explored. Gold ring: all of it |

### Keyboard

| Keys | Does |
|---|---|
| `/` or `Ctrl`/`⌘`+`K` | Search (↑ ↓ to choose, Enter to open) |
| `Esc` | Close the code drawer, the Start card or the search results |
| `Alt`+`←` / `Alt`+`→` | Back / forward along your trail |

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
```

A thing is a symbol name, a file path or name, `path#name` (e.g. `a.py#helper`), or an endpoint such as `"GET /users"`. If a name matches several things you get the list
and exit code 2 instead of a guess. `--dir <folder>` analyses another project, `--depth <n>` limits how far `blast` follows callers.
Every use is attributed to the function around it, and answers marked **[best guess]** involve at least one inferred link.

| Flag | Meaning |
|---|---|
| `-p`, `--port <n>` | Port to listen on. Default 4173; if that is busy the next free one is used. An explicit port is respected exactly (and is an error if taken). |
| `--no-open` | Don't open the browser (also: set `CODEMAP_NO_OPEN=1`) |

Working on codemap itself: `npm run dev -- <dir>` runs the server plus a hot-reloading viewer at http://localhost:5173; `npm run build` rebuilds the page and the command.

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
- codemap remembers a few things for you: which files you have explored, your filters, whether you closed the Start card, and your colour/size/toolbar choices. They are saved in your user config folder (`~/.config/codemap/` on Linux, per project and keyed by the project's full path, so they survive a port change and two folders with the same name never mix). Nothing is ever written inside your project. Set `CODEMAP_HOME` to move the folder; delete it to forget everything.

## Limitations

codemap reads code; it does not run it. That means:

- **No type inference across functions.** `w.run()` is linked only when the type of `w` is visible in the same file (`new Widget()`, a typed parameter, `var c pkg.Client`). Calls through interfaces are not followed.
- **Usage counts are name matches,** not scope analysis: a local variable with the same name as an import is counted too.
- **Function-level callers see same-file calls and cross-file uses, not method-to-method calls.** `a()` calling `b()` in the same file is found; `self.b()`, `this.b()` and a Go receiver calling its own method are not yet, and calls through interfaces (for example `net/http` calling your `ServeHTTP`) are invisible. "Nothing uses this" therefore means "no direct reference", not "safe to delete".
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
