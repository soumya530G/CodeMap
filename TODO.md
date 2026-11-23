# Todo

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
| 24 | **`codemap` command**: run `codemap` inside any folder (e.g. from the VS Code terminal) and it analyses the current directory, picks a free port and opens the browser. Needs: default dir = cwd, auto-open (`xdg-open`/`open`/`start`, `--no-open`), free-port fallback, a real build (compile CLI + ship `viewer/dist`) with a working `bin`, `npm link` instructions, optional VS Code task, a CLI test. Discussed only | ~5k | ⬜ |

Before pushing (the user's calls): choose and add a LICENSE; decide which commit email to use (the global git identity is a personal Gmail); decide whether `TODO.md` stays public (it is written as a working log).
Today's workaround without any code: a shell function that runs `npm --prefix <codemap dir> run serve -- "$PWD"`.

Parked ideas: see future_improvements.md.
