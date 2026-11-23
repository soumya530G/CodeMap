# Future improvements

Ideas parked for later. Not planned, not scheduled.

## More API frameworks
- Django (`urls.py` `path()` / `re_path()`), Spring (`@GetMapping`), Next.js file-based routes, Rails, Laravel.
- Estimated ~10–15k tokens each.

## More languages
- Java, Rust, C/C++ extractors + import resolvers (tree-sitter grammars exist in `tree-sitter-wasms`).
- Estimated ~15–25k tokens each.

## Analysis precision (known limits today)
- Usage sites are name matches; shadowing by parameters/locals is not detected.
- Method calls need a variable whose type is visible in the same file; no cross-function type inference, no interface dispatch.
- Go same-package references are found by a text scan (comments/strings stripped, `x.Name` and struct keys skipped), not the AST: interface method specs and multi-name field lists like `A, B int` can produce a false reference when a package-level name matches.
- Default exports are not resolved to a symbol.

## Performance
- Parse files in worker threads (tree-sitter parsing is ~35% of cold time).
- Persist the per-file cache on disk so the first load after a restart is fast too.

## Friendly guide character (mascot)
- A small original guide character for empty states, celebrations and hints. Parked on purpose: add only after the rest of the UI feels warm.

## App icon / mascot: the cow (moo.jpg)
- Parked by the user for now. Findings so far: 736x736 JPG on white, art only ~367x378 in the middle; the outline has gaps up to ~6px, so removing the
  white needs the gaps closed first (otherwise the white face goes see-through). A true SVG needs a tracer (vtracer via pip, or our own numpy tracer);
  no tracing tool is installed. Dark mode needs a light "sticker" edge around the cow; a separate head-only, thicker-line version for the 16-32px favicon.
- Open questions: install vtracer or write our own; white vs transparent face; where it goes (tab icon, header logo, Start card, empty states, toasts);
  keep the name "codemap"?; is the drawing the user's / licensed.

## Packaging
- A LICENSE file (author's choice) and, if it is ever published to npm, drop `"private": true` and add `files`/`repository` fields.
