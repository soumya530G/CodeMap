# Changelog

All notable changes are documented here. Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.4.0] - 2026-12-16

### Added

- **API page: groups for big projects.** Above 15 endpoints the API view starts as a page of groups (by the first part of the path: `/orders`, `/users`, …, with the count and methods), and a click opens a group as a tab of its own with its callers and handlers. In a big tab (more than 12 endpoints) a header per resource (`/roles · 6`, `/permissions · 2`, one-offs under "Other endpoints") can be folded. Works for any framework, since it reads only the endpoint paths. Smaller projects look as before.
- **Click a line** between two boxes to light it and the two boxes it joins; the other lines fade. Click it again, or the background, to put it back.
- **Markdown and text files open in the code panel** (`.md`, `.markdown`, `.txt`), and the MCP `read_code` tool reads them too. Markdown opens drawn (tables, lists, quotes and code included; images and raw HTML are not shown or run), with a Preview / Raw switch; text files open as plain text. Before, they showed in the Tree but could not be opened. Settings files (`.toml`, `.yaml`, `.json`, `.env`) stay closed on purpose.
- A chevron button in the bottom-right corner folds away the round buttons (Notes, AI, Compare changes, Link a repo, Center all) and brings them back; the choice is remembered. Center all and Notes now sit in a row to the left of that button.

### Changed

- **API page boxes are lighter.** A file shows its name (the whole path when you point at it), an endpoint shows a count ("2 callers") instead of its handler's path, and in the groups the start every route shares (`/api/v1`) and the group's own start (`/auth`) are left out of the paths, so `/api/v1/auth/login` in the `/auth` tab reads `/login`. Handlers and callers sit beside the endpoints they are wired to, so most lines run straight. The count pill shows only when something calls the endpoint, and long file and handler names are cut with an ellipsis (the whole name shows on hover). The legend moved behind a **?** button.
- The command line and the AI (MCP) answers now say `[inferred]` instead of `[best guess]`, matching the page.
- **Notes** preview now draws Markdown the same way as the code panel does, so tables, numbered lists and quotes work in notes too (`[[file:line]]` links and checklists still work).
- **Tidy up** (and **open all**) now keep every line clear of boxes that are not its ends, so a line no longer seems to connect to a box it merely passes behind.
- A variable whose type is _written_ (`def f(store: NoteStore)`, `(w: Widget) =>`) now gives **sure** (solid) links inside that function. Links read from how a variable was created (`w = Widget()`) are called **inferred** (they were "best guess") in the page.
- Arrows from rows folded away under "+ show N more" now start at that line, instead of a corner of the list.
- For a linked repository, the progress pill in the top bar shows the repo's own name (the same one as in the Welcome card) instead of the long `github.com/owner/repo` address, which was cut off. The full address is still in the hover text.
- Every file now always has its own colour (Tree, boxes, arrows, API page): the 🎨 colour button is gone. The text size is always the bigger one: the Cozy / Compact choice is gone from the Filters.
- **Used by** is now on by default in the Filters (each box lists the files that use it). Projects that saved their filters before this get it on too; untick it to turn it off.
- The Welcome card is shorter: it ends part-way through the second file of "Lots of files lean on these" (faded), and the rest (more files, Link a repo, Compare changes, Plug in AI) is a scroll away.
- The command-line help is coloured on a terminal (bold titles, cyan commands and flags). It stays plain when piped, and `NO_COLOR` turns it off.
- The Welcome card no longer has a progress line (the bar, the "You've opened N of M code files" sentence and **start over**). Progress still shows in the header.

### Fixed

- **A call through an HTTP client with any name is no longer read as a server route.** `authApi.post('/auth/login', payload)` (or a client made with `axios.create(...)`, or a call whose last argument is a request body) used to show the client file under "Who handles it" and hid the real caller. Express-style routes, including `apiRouter.get('/x', handler)`, are unchanged.
- **Tidy up** and **open all** now leave room for the round buttons at the bottom right, so boxes no longer end up under them in a narrow window.
- **Center all** was hidden behind the code panel (and behind the Notes panel) when either was open.
- For a linked repository, the Tree's root folder now carries the repository's name instead of the cache folder's name (`tree`).

## [0.3.0] - 2026-12-15

### Added

- `codemap --version` (and `-v`) prints the installed version.
- **Shell completion.** `codemap completion bash|zsh|fish|powershell` prints a script that completes commands, flags and shell names with Tab. See [Install](docs/install.md#shell-completion).

### Changed

- A mistyped flag is now an error that suggests the right one (`unknown option '--prot'`, `Did you mean --port?`). It used to be ignored silently.
- The MCP server reports the real CodeMap version to AI tools (it said 0.1.0).
- The command line is built on [Commander](https://github.com/tj/commander.js) in place of hand-written parsing, so help screens and checks come from one definition. Commands, flags, exit codes and messages are otherwise unchanged.

### Fixed

- **Windows.** CodeMap's tests now also run on Windows, which found three bugs, all fixed:
  - the MCP `read_code` tool always answered "That path is outside the project";
  - the built page files were never cached by the browser;
  - the "open in editor" links used a path form VS Code does not accept.
- Starting the browser for the UI tests is retried and reports what went wrong, which makes the test run steadier.

## [0.2.0] - 2026-12-14

### Added

- **Notes.** A 📝 panel (Alt+N) beside whatever you are looking at, kept per project.
  - Several pages (up to 20): ＋ adds one, double-click renames. ✕ only closes a page; the 📁 list shows every page, with search, and is where a page is deleted (with a short Undo).
  - A small Markdown toolbar (bold, italic, headings, lists, checklists, code, links), Edit / Preview, and autosave.
  - 📎 links a page to the file you are looking at; clicking the link in Preview opens it.
  - Drag the header (or press ⇄) to move the panel to the other side of the code panel; resize it by its edge.
  - **Export:** download one page or all pages as Markdown, or save them into the project's `.codemap/notes/` folder. The first save adds a `.gitignore` there so the notes stay out of git. Not offered for repositories opened by link.
- **Several files in the code panel.** Open up to 3 files as tabs (2 while Notes is open) and add one with ＋ (search by name). 🗺 shows the active file on the map.
- **Side by side.** A switch in the tab strip shows the active file and one other in two columns. Off by default, remembered per project, needs a window at least 1100 px wide. Drag the line between the two files to resize them (each keeps room); double-click it for equal halves.
- **Sync feedback.** The Sync button spins, then a small bubble says "Already up to date" or how many files are new, edited and removed.
- Removed files show as faded ghosts in the Tree when Diff colouring is on; Clear all on the Map clears everything.
- `$BROWSER` is respected when CodeMap opens your browser (first entry of the list, `%s` for the link, no shell; falls back to the system opener).
- New cow logo and browser tab icon, plus new notes and bin icons. Icon credits are in `THIRD_PARTY_NOTICES.md`.

### Changed

- **Saved state now lives in the XDG data folder** (`$XDG_DATA_HOME/codemap/`, default `~/.local/share/codemap/`; `%LOCALAPPDATA%` on Windows). Settings that follow you everywhere stay in the config folder. Old files in the config folder are still read, and your first save carries them across; nothing is deleted.
- The code panel only opens when you open it. Changing tab or reloading closes it (🗺 keeps it open). The Side by side switch is the only part remembered.
- A click anywhere else now closes the search results, the ＋ file picker, and the Notes Pages list and Export menu.
- Image and font files are served with their real content types instead of a generic one.
- Impact: the "if you change X" box and the test-files note now sit in the top-right corner, below the buttons and the trail, instead of in the middle where they could cover the trail. The box has a ✕ too, and both move aside for Notes and the code panel.
- The Welcome card no longer sits on top of the round buttons in the bottom-right corner.
- The `.codemap` folder is ignored when scanning a project.

## [0.1.0] - 2026-12-04

- Initial release: folder tree, file-to-file relations, API map, saved state, `codemap` command with who-uses / blast / path / dead / context / mcp subcommands.
