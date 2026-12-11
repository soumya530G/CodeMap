# Changelog

All notable changes are documented here. Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

- Notes: an Export menu. Download as Markdown, or save a page (or all pages) into the project's `.codemap/notes/` folder (git ignores it by default). Not offered for repositories opened by link.

- Sync now says what it is doing: the button spins, then a small bubble reports "Already up to date" or how many files are new, edited and removed.

- Notes: ✕ on a page closes it (it is kept); a 📁 list shows every page with search and is where pages are deleted. Drag the Notes header to move the panel to the other side. New paper and bin icons.

- Code panel tabs: open up to 3 files (2 while Notes is open) as tabs, add one with ＋ (search by name), 🗺 shows the active file on the map. The tabs stay when you switch between Relations and API, and are remembered per project.

- Notes: a 📝 panel (Alt+N) with pages, a small Markdown toolbar, Edit/Preview, autosave, links to files, and Markdown download. It stays open across tabs and reloads, sits next to the code panel, and can swap sides.
- Removed files show as faded ghosts in the Tree when Diff colouring is on; Clear all on the Map clears everything.

## [0.1.0] - 2026-12-04

- Initial release: folder tree, file-to-file relations, API map, saved state, `codemap` command with who-uses / blast / path / dead / context / mcp subcommands.
