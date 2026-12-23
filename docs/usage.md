# Using CodeMap

[Home](../README.md) · [Install](install.md) · [Usage](usage.md) · [AI assistants](AI.md)

## The views

**Tree.** Your folders and files, every file has its own colour (the same one in the Tree, the boxes and the API page). Click a folder to open it, a file to see what it connects to. Small rings show how much of each
folder you have explored, and finishing a folder gets a little celebration. Zoom with the mouse wheel or the **+ / −** buttons (bottom left); the compass brings everything back into view. Clicking the **CodeMap** name or logo, or the 🏠 button, takes you home (the Tree with the Start card).

**Relations.** Each file is a box that lists, in the order they appear in the file, the things it uses from other files, with a small tag for what kind of
thing each one is (`func`, `struct`, `class`, `const`...). Click a row to open the file that defines it; an arrow shows the link and the box you are on gets a yellow halo.
Hover a row to preview where it goes. A trail at the top remembers the path you followed.

**Big trees, kept small.** In a big project the Tree opens as a compact overview instead of thousands of boxes. Hover a folder and press **📌** to _pin_ it: it becomes its own root, and you can pin up to four folders to compare them side by side (**＋** adds another, **✓ Done** finishes). **← Back** returns to the whole project, **Level 1 / 2 / 3 / All** opens the tree to that depth, and your pins are remembered per project. A search or a file-type filter opens the matching folders for you (capped, so a huge project never freezes).

**Test files are hidden by default** in the Tree, Relations, API and Impact views, so you see the real code first. Tick **Test files** in ⚙ Filters to bring them back (Impact shows a small note about this for a few seconds, with a ✕ to close it). Opening a test file by search or link turns them on for you.

**Folders.** Hover a folder in the Tree and press **↗** (or open `/?file=dir:src`, or `dir:.` for the whole project): the folder becomes a panel of small file boxes,
with a dashed chip for each sub-folder. Click a chip to open that folder next to it (✕ closes it again), or **open all folders** to open everything inside
(it asks first when that would be a lot of boxes). Nothing is drawn between files until you point at one: its arrows appear, the files it uses are outlined
in blue and the files that use it in purple, and the rest quieten. The Relations tab then has two pages, **Map | Files**: the Map holds the folder panels and small file boxes, and the Files page holds the full boxes you open, so the two never overlap
and each keeps its own camera. Click a small file box (or press **open files** on a folder) to open full boxes on the Files page; the small box stays on the Map, marked as open.
A folder with more than 150 files shows the most connected ones first, with a "+ show N more" button.

**What breaks, and how A reaches B.** Open the code drawer (`</>`) on a function or a file and press **💥 What breaks if I change this?**: after a few seconds of a radar animation
(click or Esc to skip; it is not shown when your system asks for reduced motion) you get an **Impact** page: the thing you change on the left, then the things that use
it directly, then the users of those, step by step to the right, with routes last and arrows pointing at what each box uses. Point at a box to light the chain back to the
thing you change; click a box to open its file. Dashed boxes are inferred links. Click a line to light it and the two boxes it joins. **🧭 Path to…** asks for another function or file and shows the shortest chain from one to
the other (or says there is none, and whether the other direction exists). The round buttons at the bottom right (AI, Compare changes and Link a repo in a column above the chevron button, Notes and the compass in a row to its left) can be folded away with the chevron button in the corner, so they stop covering the canvas; click it again to bring them back, and CodeMap remembers your choice. The compass button (bottom right of the Tree, Relations and API views, left of the chevron) brings every block back into view if you zoomed out too far or panned away; it moves the camera only, never the blocks. Every row in a file box has a 💥 (shown when you point at the row), and the Impact page keeps up to three questions open, one tab each (a fourth replaces the oldest). **Reading code:** `</>` on a box opens the whole file in the drawer, and "Show the whole file" on a function does too: the file is read in full (files up to 1 MB, the same limit as `--max-file-kb`; a bigger one says so and offers "Open it in your editor") and only the lines on screen are drawn, so even a 30,000-line file opens in about a second, and the function you asked about is marked and in view. The 💥 button in the action strip asks it about the file you are on, and every box on the API tab has a `</>` button that shows the code behind it (an endpoint shows its handler) with the same two questions. **Got an error?** Open the **🧯 Error** tab next to Map, Files and Impact (or paste the trace straight into the search box) and paste its stack trace (Python, Node, Firefox or Go); **Try an example** shows it working on a made-up trace built from your own code. CodeMap reads the frames, keeps the ones in your project (library frames are counted and skipped), and shows them as a row of boxes in call order, with the one where it failed in red; `</>` on a box shows the code, with the failing line marked, and 💥 on the red box shows what else it could break. Press `/` (or click the search box) and the dropdown lists the commands you can type (`blast`, `dead`, `missing`, `path`, `error`, `ai`) with one example file, function and endpoint of your project; the Welcome box lists them too. You can also type the question in the search box: `blast Config`, `path handler db` (or `path A -> B`), `dead` for what nothing seems to use, or `missing` for things that are used but are not there (the classic mistake in AI-written code: importing or calling a function nobody wrote, with a "did you mean…?"). It only lists what it can prove: it found nothing wrong in about 17,000 files of real Python, JavaScript/TypeScript and Go code that are known to work. The same answers are available in the terminal as `codemap blast`, `codemap path` and `codemap dead`. The Impact page stays with your canvas while you visit other tabs. Your boxes stay put while you look at the Tree or API tabs, and are there when you come back; after a reload (or restarting `codemap`) the boxes you had open, where you left them, with their arrows, the folders opened on the Map and your trail come back too (kept per project in your config folder, never in the project).

On the canvas toolbar: **Undo**, **🔭 Visualize all** (opens every file the boxes use, then the files those use, and so on until nothing new turns up, and tidies them; a lot of new boxes asks first. A box's own **open all** opens just the files that one file uses),
**✨ Tidy up** and **🧹 Clear all**. Opening more than 12 new boxes at once asks first: the 12 most used, all of them, or cancel.

![Following a call from file to file](screenshots/relations.png)

**Code drawer.** Hover a row and click `</>` to read the code behind it, in a panel on the right, next to the exact lines that use it. The panel is resizable: drag its left edge (double-click resets it), use the arrow keys on the edge, or press **⤢** to fit the width to the code. The width is remembered.

![The code panel](screenshots/code-drawer.png)

**API.** Client files on the left, endpoints in the middle, the server code that handles them on the right. Calls that match no route, and calls to other
services, are shown too. A project with many endpoints (more than 15) starts as a page of **groups** instead (`/orders`, `/users`, … with a count and the methods in each, grouped by the first part of the path, whatever the framework); click a group to open it as a tab of its own, with its callers and handlers, and use the tabs at the top to go between groups or back to **All groups**. A big group (more than 12 endpoints) has a header per resource inside its tab (`/roles`, `/permissions`, …) that you can fold. Picking an endpoint in the search box opens its group.

![The API view](screenshots/api.png)

Also: **search** across files, functions, folders and endpoints; **filters** per tab; a **Start here** card with a best-guess place to begin; ⓘ on any box (turn on **Details for debugging** in Filters) to see
what the analyzer found in that file; **Tidy up** to arrange boxes neatly; PNG export; and light and dark (follows your system).

![Light mode](screenshots/relations-light.png)

![Dark mode](screenshots/relations-dark.png)

### Reading the picture

| You see                         | It means                                                                                                                                                                                                                                                         |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Solid arrow                     | A sure match: this exact name is defined there                                                                                                                                                                                                                   |
| Dashed arrow, **inferred** chip | Likely, but inferred: through a re-export, a wildcard, or from how a variable was created (`w = new Widget(); w.run()`). A variable whose type is _written_ (`def f(store: NoteStore)`) is a sure link, inside that function                                     |
| `×4 · line 49`                  | Used 4 times; the first use is on line 49 of this file (hover for all lines)                                                                                                                                                                                     |
| Red dashed box (API view)       | An endpoint is called but no server route matches it                                                                                                                                                                                                             |
| 📦 Packages                     | Libraries a file imports from outside your project, one row per package (click it for the names, `</>` for where the file uses it). Off by default (tick **Packages** in Filters); folded when on, and the language's built-in libraries join it once ticked too |
| Ring on a folder                | Green arc: part explored. Gold ring: all of it                                                                                                                                                                                                                   |

### Keyboard

| Keys                    | Does                                                                                                    |
| ----------------------- | ------------------------------------------------------------------------------------------------------- |
| `/` or `Ctrl`/`⌘`+`K`   | Search (↑ ↓ to choose, Enter to open)                                                                   |
| `Esc`                   | Close the code drawer, the Start card or the search results                                             |
| `Alt`+`←` / `Alt`+`→`   | Back / forward through the tabs and files you've visited (same as the ← button and your browser's Back) |
| `Alt`+`Shift`+`←` / `→` | Previous / next file along your trail                                                                   |
| `Ctrl`+`Z`              | Undo your last change on the canvas (also the Undo button)                                              |

You can also link straight to a view: `/?file=file:src/app.ts` opens a file in Relations, `/?tab=api` opens the API view.

### Several files in the code panel

Open a file's code with its `</>` button. Press **＋** in the code panel's tab strip to open another file there by name, so you can flip between them (up to 3 files, or 2 while Notes is open). A plain `</>` click replaces the file you are looking at. **🗺** shows the active file on the map. The panel only opens when you open it: moving to another tab (Tree, Relations, API…) closes it, and so does a reload. Pressing **🗺** is the exception, since it jumps to the map on purpose and the panel stays. A click anywhere else closes the ＋ file picker.

**Side by side:** turn on the _Side by side_ switch in the tab strip to see the active file and one other next to each other. Click a tab that is not on screen and it takes the active column while the file you had stays beside it; the blue mark shows which column is active. Each column has its own ✕ and 🗺. Drag the line between the two files to give one more room (each keeps a minimum width); double-click it, or press Home on it, for equal halves, and the arrow keys nudge it. Where you put it is remembered in this browser. The switch itself is remembered per project, and needs a window at least 1100 px wide (on a narrower one the panel shows one file and the switch is greyed out).

![Two files side by side](screenshots/side-by-side.png)

### Notes

Press the 📝 button (or `Alt+N`) to open a notes panel beside whatever you are looking at. It stays open when you change tabs.

![Notes beside the map](screenshots/notes.png)

- **Pages:** the ＋ adds one (up to 20), double-click a name to rename it. ✕ only closes a page (it is kept); the 📁 list shows every page, with a search box, and is where you delete one (with a short Undo).
- **Writing:** Markdown, with buttons for bold, italic, headings, lists, checklists, code and links. **Preview** shows it formatted, tables and numbered lists included. It saves as you type.
- **Files:** 📎 inserts a link to the file you are looking at (`[[path/to/file.py]]`); clicking it in Preview opens that file.
- **Export:** **Download** one page or all pages as a `.md` file, or **Save in the project** to write it into `<your project>/.codemap/notes/` (`<page name>.md`, or `all-notes.md`). The first save puts a `.gitignore` containing `*` in `.codemap/`, so the notes stay out of git; delete that file if you want to commit them. Not offered for a repository opened by link, which has no folder of yours to save into.
- **Layout:** it sits next to the code panel (which stays on the far right); drag its edge to resize, and drag its header (or press ⇄) to move it to the other side; it snaps to the nearer one.
- Notes are saved in your config folder per project, never inside the project.

## What it understands

| Language                          | Reads                                                                                                                                              | API detection                                                                                                      |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| **Python**                        | `import`, `from ... import` (including relative), classes, functions and methods                                                                   | Flask and FastAPI routes (including `Blueprint`/`APIRouter` prefixes); `requests` / `httpx` calls                  |
| **Go**                            | imports (resolved through `go.mod`), functions, methods, structs, interfaces, types, constants; uses of names from other files of the same package | `net/http`, gin, echo and chi routes (including `Group` / `Route` prefixes); `net/http` client calls               |
| **JavaScript / TypeScript / TSX** | `import`, re-exports, `require`, `import()` with a literal path, `tsconfig` paths, classes, functions, types                                       | Express and Fastify routes (including `app.use('/api', router)` mounts); `fetch`, `axios`, and local fetch helpers |
| **HTML**                          | `<script src>`, `<link href>`, and which CSS rules each `class=` / `id=` uses                                                                      |                                                                                                                    |
| **CSS**                           | `@import`, class and id selectors                                                                                                                  |                                                                                                                    |

Anything else still appears in the tree, just without relations.

**Documents.** Markdown (`.md`, `.markdown`) and text (`.txt`) files can be opened in the code panel like code, and the MCP `read_code` tool reads them too. Markdown opens drawn (headings, bold, italic, code, tables, lists, quotes and web links; images are not loaded and raw HTML is shown as text) with a **Preview / Raw** switch; Raw shows the text as written, with line numbers. Text files open as plain text. Settings files (`.toml`, `.yaml`, `.json`, `.env`) are not opened: they are rarely part of the code itself and are where secrets tend to live, so they stay in the tree only.

## Command line

```bash
codemap [dir]                              # the visualizer; dir defaults to the current folder
codemap -p 5000                            # a port of your choice (default: this project's last port, else 4173, else any free one)
codemap analyze [dir] -o graph.json        # just write the graph, no UI
codemap --help                             # every command and option; `codemap diff --help` explains one command
codemap --version                          # which release is installed
codemap completion bash                    # Tab completion for bash, zsh, fish or PowerShell (see Install)
```

Options can be written `--port 5000` or `--port=5000`. A mistyped flag is an error that suggests the right one (`unknown option '--prot'`, `Did you mean --port?`). The help is coloured on a terminal; set `NO_COLOR` to turn that off.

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
Every use is attributed to the function around it, and answers marked **[inferred]** involve at least one inferred link.

| Flag               | Meaning                                                                                                                                       |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `-p`, `--port <n>` | Port to listen on. Default 4173; if that is busy the next free one is used. An explicit port is respected exactly (and is an error if taken). |
| `--no-open`        | Don't open the browser (also: set `CODEMAP_NO_OPEN=1`)                                                                                        |

Working on CodeMap itself: `npm run dev -- <dir>` runs the server plus a hot-reloading viewer at http://localhost:5173; `npm run build` rebuilds the page and the command.

Tuning (flags, or a `codemap.config.json` in the project folder):

| Flag                              | Config key                            | Meaning                                                                      |
| --------------------------------- | ------------------------------------- | ---------------------------------------------------------------------------- |
| `--ignore <pattern>` (repeatable) | `"ignore": ["generated/", "*.pb.go"]` | Extra `.gitignore`-style patterns to skip                                    |
| `--no-gitignore`                  | `"respectGitignore": false`           | Don't read `.gitignore` files (root and nested ones are honoured by default) |
| `--max-file-kb <n>`               | `"maxFileKB": 1000`                   | Skip files bigger than this                                                  |

`node_modules`, `.git`, `dist`, `build`, `vendor` and similar folders are always skipped, and minified or bundled files are listed but not parsed.
`CODEMAP_PROFILE=1` prints how long each phase took.

**Big projects.** On a Go repository with about 6,400 files after `.gitignore` (about 58,000 on disk), the first load takes roughly 35 seconds and a refresh about 2.5 seconds,
because only changed files are parsed again.

### What did this change do? (🔀 Changes)

```
codemap diff                       # your work against where this branch started (on main: your uncommitted work)
codemap diff main                  # against a branch, tag or commit
codemap diff v1.2 --head feature   # two committed versions, not your working folder
codemap diff --markdown            # a ready pull-request comment
codemap diff --json                # for scripts
codemap diff --fail-on-broken      # exit code 3 if the change broke an import or call (for CI)
```

It compares two versions of the code as graphs, so it tells you what a reviewer wants to know without reading every line:

| It reports                                          | Example                                                                                                                                                                                        |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Files and functions added, removed, edited, renamed | `3 new files`, `render_pdf removed`, `old.py → new.py (edited)`                                                                                                                                |
| API endpoints                                       | `new POST /orders, nothing in the project calls it`                                                                                                                                            |
| New dependencies                                    | `new package requests`, `ui/ now depends on db/`                                                                                                                                               |
| What the edits could break                          | each edited function: who uses it, how many files and endpoints it could reach (💥 opens the Impact page)                                                                                      |
| What the change broke                               | an import of a name that no longer exists, a call to a method that was removed                                                                                                                 |
| Things to look at                                   | new shell, network or file access, `eval`, unsafe loading of data, SQL built from strings, raw HTML, a widely used function edited, a used function removed, code changed with no test touched |

The old version is read out of git **without a checkout** (the same safe extraction as for downloaded repositories), so your working folder is never touched. Your uncommitted work and files git has never seen are included, and git's rename detection keeps a moved file from showing up as "removed and added". A project that is a folder of a bigger repository works too.

In the page, the **Diff** icon (above the compass) opens the same answer as a panel and colours it in: new files green, edited orange, renamed blue in the Tree and on the file boxes, and removed files shown as faded, italic ghosts in the Tree (a deleted folder too, with what was in it) (a **NEW / EDITED / MOVED** badge, and a stripe on each function that changed), and a dot on every folder that holds a change. Rows open the file, 💥 asks "what breaks", and "Copy for a pull-request comment" copies the markdown. Assistants get it as the `change_summary` MCP tool.

Only direct references are seen, and the "things to look at" are for a human to judge, not verdicts. A pull or merge request by link works too, see below.

### Open a repository by link

```
codemap https://github.com/owner/repo                   # download it and open the viewer
codemap https://github.com/owner/repo --ref v2.1        # a branch, tag or commit
codemap https://github.com/owner/repo/tree/main/svc     # or one folder of it (also --subdir svc)
codemap missing --dir git@forge.example.com:team/app.git   # every command takes a link as --dir
codemap cache list | rm <key> | clear                   # the downloaded copies
```

In the page: the **Git** icon (above the compass) (also a row in the Welcome box, and pasting a link into the search box). You get live progress, plain error messages, a list of recent repositories (size, age, remove, clear), and **Open →** opens the repository in its own tab, with a `🌐 owner/repo` badge; Sync there fetches the latest. Up to two repositories are open at once.

It uses plain `git`, so it works with GitHub, GitLab, Forgejo, Gitea, Codeberg, Bitbucket and any git host. There is no host API and CodeMap never asks for or stores a password or token: it uses your own git setup. **If `git clone <link>` works in your terminal, this works.** Public repositories need nothing; for private ones, an SSH key or your saved git login. (Pull-request links come with the Changes view, which is not built yet.)

**It is built for repositories you do not trust:**

- Nothing from the repository is ever run: no hooks, no scripts, no build.
- There is **no normal checkout**. Git only downloads the repository data; CodeMap lists what is in it and writes out just the plain code files (Python, Go, JS/TS, HTML, CSS) itself, into a private folder (`~/.config/codemap/repos/`, readable by you only). Symlinks, submodules, `..` and `.git` paths and odd file names are never written, so a repository cannot choose where anything lands. `.env` files and other non-code files are not even copied.
- Only `https` and `ssh` links are accepted. Git's other transports (`ext::` can run commands, `file://` reads local disks) are refused, from the page and the command line alike. A password or token in a link is dropped, not stored or shown.
- No password prompts, no redirects to other hosts, no submodules, and received objects are verified. A size limit (500 MB, `--max-size`), a file-count limit, a per-file limit (`--max-file-kb`) and a time limit apply, and a failed download leaves nothing behind.
- The page's download request must come from your own CodeMap page and carry a secret that is new each session, so another website cannot make your CodeMap fetch anything.
- Names from a repository are cleaned of terminal escape codes before they are printed or handed to an AI assistant (through MCP they are also marked as data, not instructions).

What remains is the usual: a bug in git or in the code parser could in theory be exploited by a very clever repository, so keep git up to date. CodeMap is not a sandbox; if you want extra safety for strangers' code, run it in a container or a VM.

### What does this pull request change? (a PR or MR link)

```
codemap https://github.com/owner/repo/pull/123            # opens a viewer on the request, starting on its Diff
codemap diff --dir https://github.com/owner/repo/pull/123 --markdown     # or print it (also --json)
```

Works for GitHub (`/pull/N`), Gitea, Forgejo and Codeberg (`/pulls/N`) and GitLab (`/-/merge_requests/N`). In the page, paste the link into **Git → Link a repo** (or the search box) and press **Open →**: the request opens in **its own tab**, named "repo · PR #123", with the Diff panel already open and the Tree coloured, while your current project stays as it is.

It is the same safe download as for a repository (plain git, nothing from it is run, only https and ssh, no tokens stored). The hosts publish a request's code as a git branch, so no web API is used: CodeMap fetches that branch and the repository's default branch, and compares the request with **where it branched off the default branch** (what a request into `main` shows). Things to know:

- A request aimed at a branch other than the default one is still compared with the default branch's history, because plain git cannot say where a request is aimed. (Use a local clone and `codemap diff <branch>` for those.)
- A request already merged into the default branch has nothing left to compare, and CodeMap says so.
- Private requests work the same way as private repositories: if `git clone` works for you, this works.
- Each request is downloaded on its own (they do not share one download), and counts toward the two repository viewers that can be open at once.
- **Sync** in the request's tab fetches the request again, so new commits on it show up.

### Catch errors as they happen (`codemap run`, `codemap watch`)

```
codemap run -- pytest                   # run YOUR command as usual; an error trace in its output opens the Error page by itself
codemap run -- npm test
codemap run --dir ~/work/app -- python app.py     # for the page open on another folder
codemap watch logs/app.log              # the same for a log file something else writes to
```

Keep the CodeMap page open for the project, run your tests or app through `codemap run` in a terminal, and when a stack trace shows up (Python, Node, Firefox, Go and pytest styles) the page jumps to the **Error** page with the steps in your code and the failing one in red, and says where it came from. Your program's output, colours and exit code come through unchanged; if you run it with `codemap run` and there is no error, nothing happens.

- Only traces that appear **after** the page opened count, so an old one doesn't pop up when you reload.
- It never runs anything you didn't type: the command is run exactly as written (no shell in between), and `run` / `watch` refuse a repository link, so nothing from a downloaded repository is ever run.
- The trace travels through one small private file in CodeMap's config folder (readable only by you); nothing goes over the network, and the page shows it as plain text.
- Limits: the program's output is piped, so a few programs print without colour or progress bars when run this way; only the last trace in the output is caught; the page must be open (not hidden) to jump.

## Privacy and safety

- It runs only on your machine. The only time it uses the network is when **you** open a repository by link (below), and then it talks only to that repository's own host, through your own git. There is no telemetry; fonts and the syntax highlighter are bundled.
- The server listens on `127.0.0.1` only, and refuses any request whose `Host` header is not `localhost`, `127.0.0.1` or `[::1]`, so a web page you visit cannot reach it by rebinding a name to your machine.
- The code drawer reads files through `/source`, which serves only **code files the analyzer found inside the project folder**. It refuses `..`, absolute paths, `.env`-style files and anything else, and never returns more than 400 lines at once (or, for the code view's "whole file", a file over the size limit).
- CodeMap remembers a few things for you, in your own folders and never inside your project. **Per project** (which files you have explored, your filters, whether you closed the Start card, your open boxes, notes and code tabs) it is kept in your user data folder (`~/.local/share/codemap/projects/` on Linux, `%LOCALAPPDATA%\codemap` on Windows), keyed by the project's full path, so it survives a port change and two folders with the same name never mix. **Your preferences** (colour, size, toolbar) are in the config folder (`~/.config/codemap/settings.json`, `%APPDATA%\codemap` on Windows), together with the reading cache (`parse/`) and each project's last port (`ports/`). Set `CODEMAP_HOME` to put everything in one folder; delete these folders to forget everything.

## Limitations

CodeMap reads code; it does not run it. That means:

- **No type inference across functions.** `w.run()` is linked only when the type of `w` is visible in the same file (`new Widget()`, a typed parameter, `var c pkg.Client`). Calls through interfaces are not followed.
- **Usage counts are name matches,** not scope analysis: a local variable with the same name as an import is counted too.
- **Function-level callers** see same-file calls, cross-file uses, and calls between the methods of a class: `self.b()`, `this.b()`, `super().b()`, `Class.b()` and a Go method calling its receiver's other methods (also across the files of a package). A method found on a base class is marked as inferred, since a subclass may override it. Calls through interfaces (for example `net/http` calling your `ServeHTTP`), calls on a variable that merely holds an instance of the class, and dynamic dispatch are invisible, so "nothing uses this" means "no direct reference", not "safe to delete".
- **Go references within a package** (no import involved) are found with a text scan of each file, comment- and string-aware, and are marked as inferred when the file also declares that name locally.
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
npm test          # about 380 automated tests
npm run dev -- <dir>
```

The tests cover the analyzer (fixture projects in `test/fixtures/`), search ranking, the tidy-up layout, progress, the syntax highlighter, the server and its `/source` safety rules,
and the whole UI end to end. The UI tests drive a real headless Chrome/Chromium over the DevTools protocol, with no extra dependency; they skip themselves if no browser is installed (Chrome or Edge on Windows, or set `CHROME_BIN`). CI runs everything on Linux and on Windows.

```
src/analyzer/    parsing, per-language extractors, import resolution, graph assembly
src/cli.ts       the `codemap` command; src/launch.ts opens the browser and finds a free port
src/serve.ts     local server (graph, source slices, static viewer)
viewer/src/      the web app
test/            unit, server and browser tests, plus fixtures/
docs/            screenshots
```

Parked ideas live in [`docs/future_improvements.md`](future_improvements.md).
