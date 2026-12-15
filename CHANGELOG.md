# Changelog

All notable changes are documented here. Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- **Markdown and text files open in the code panel** (`.md`, `.markdown`, `.txt`), as plain text with line numbers, and the MCP `read_code` tool reads them too. Before, they showed in the Tree but could not be opened. Settings files (`.toml`, `.yaml`, `.json`, `.env`) stay closed on purpose.

### Changed

- The command-line help is coloured on a terminal (bold titles, cyan commands and flags). It stays plain when piped, and `NO_COLOR` turns it off.
- The Welcome card's progress line no longer repeats "You've opened N of M code files": the bar and **start over** remain.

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
