# <img src="viewer/src/icons-img/cow.png" alt="" width="44" align="absmiddle" /> Welcome to CodeMap!

**Tired of reading code like a stack of Russian dolls?** Open a file, find it imports three more, open those, lose your place. CodeMap draws the whole thing for you instead: your folders, who uses what, and which files call which API endpoints, right in your browser.

No AI, no network, nothing leaves your machine. The same project always gives the same picture.

![The tree, with the Start here card](docs/screenshots/tree-start.png)

## TL;DR

```bash
cd your-project
npx codemap-ui        # reads the folder and opens it in your browser. That's it.
```

Like it? `npm install -g codemap-ui`, then just run `codemap` in any project. Needs Node.js. Details in the [install guide](docs/install.md).

| I want to…                               | Do this                                               |
| ---------------------------------------- | ----------------------------------------------------- |
| Explore a project                        | `npx codemap-ui` (or `codemap` once installed)        |
| Find out what breaks if I change a thing | `codemap blast Name`, or 💥 in the page               |
| See what a branch or PR changed          | `codemap diff` / `codemap <pull-request link>`        |
| Look at someone else's repo safely       | `codemap https://github.com/owner/repo`               |
| Catch an error trace as it happens       | `codemap run -- pytest`                               |
| Give my AI assistant the facts           | `codemap context --write AGENTS.md`, or `codemap mcp` |

## What you get

- **🌳 Tree.** Your folders and files, every file in its own colour. Click to open a folder or follow a file to what it uses.
- **🔗 Relations.** Each file is a box listing what it uses from other files. Click a row to jump to where it is defined.
- **🌐 API.** Client files, endpoints and the server code that handles them, side by side. Calls with no matching route are flagged.
- **💥 Impact.** "What breaks if I change this?" as a chain, step by step, ending at the endpoints.
- **🧯 Error.** Paste a stack trace and see the steps that are in _your_ code, with the failing one in red.
- **📝 Notes.** Pages of Markdown beside whatever you are looking at, with links to your files. Download them, or save them inside the project.
- **Plus:** search (`/`), filters, a code panel (several files as tabs, or two side by side), PNG export, light and dark mode.

![Relations: following a call from file to file](docs/screenshots/relations.png)

![The API view](docs/screenshots/api.png)

![The code panel](docs/screenshots/code-drawer.png)

![Two files side by side in the code panel](docs/screenshots/side-by-side.png)

![Notes beside the map](docs/screenshots/notes.png)

Solid arrows are sure matches; dashed ones are marked **inferred** (likely, not proven). CodeMap reads code but never runs it, so it labels what it had to infer rather than hide it.

## Languages

Python, Go, JavaScript / TypeScript (and TSX), HTML and CSS. Anything else still shows up in the tree; Markdown and text files can also be opened in the code panel to read. API detection covers Flask, FastAPI, `net/http`, gin, echo, chi, Express and Fastify, plus `fetch`, `axios` and `requests` calls.

## Read on

|                                    |                                                                                                                     |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| 📦 **[Install](docs/install.md)**  | npx, npm, from source, ports, caching, Windows tips, and "command not found" fixes                                  |
| 🧭 **[Usage](docs/usage.md)**      | every view, keyboard shortcuts, the terminal commands, diffs, repositories and PRs, privacy, limitations, internals |
| 🤖 **[AI assistants](docs/AI.md)** | the `AGENTS.md` project map and the MCP server                                                                      |

Ideas on the way live in [`docs/future_improvements.md`](docs/future_improvements.md). Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE). Third-party licenses, and credits for the icons, are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
