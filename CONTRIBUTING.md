# Contributing

Thanks for helping. CodeMap is deterministic and offline by design: no LLM calls and no network use for analysis. Changes should keep that true.

## Setup

Requires Node.js 26 or newer.

```bash
git clone https://github.com/soumya530G/CodeMap.git && cd CodeMap
npm install
```

## Everyday commands

| Command           | What it does                               |
| ----------------- | ------------------------------------------ |
| `npm run dev`     | Run the server and viewer with live reload |
| `npm test`        | Run the test suite                         |
| `npm run format`  | Format with Prettier (CI checks it)        |
| `npm run build`   | Build the viewer and the `codemap` command |
| `npm run analyze` | Run the analyser from source               |

## Shortcuts and releases

If you have [just](https://just.systems), `just` lists shortcuts: `just pretty`, `just lint`, `just check`, and so on.

Maintainers release with `just release X.Y.Z`. Add a `## [X.Y.Z] - date` section to `CHANGELOG.md` and commit it first. The recipe bumps the version, commits, tags and pushes; GitHub Actions then tests, creates the release and publishes to npm. `just tag` tags the version already in `package.json`.

## Pull requests

- Keep each PR focused on one change.
- Add or update tests; tests should assert on what is actually produced (file contents, output), not only that something ran.
- Run `npm run format`, `npm test` and `npm run build` before opening the PR.
- Never commit absolute paths from your machine, personal data, or real project code as fixtures. Use the generic fixtures under `test/fixtures`.
- Ideas that are not planned yet live in `docs/future_improvements.md`.

## Reporting problems

Use the issue templates. For security problems, see `SECURITY.md` instead.

By contributing you agree your work is released under the MIT license.
