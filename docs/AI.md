# CodeMap for AI assistants

[Home](../README.md) · [Install](install.md) · [Usage](usage.md) · [AI assistants](AI.md)

Two ways to give an AI assistant exact facts about your code instead of letting it guess: a compact project map in `AGENTS.md`, and an MCP server it can ask questions.

## In the page

The **AI** icon (above the compass, bottom right) (also a row in the Welcome box, and `ai` in the search box) opens a panel with the setup lines below, already filled in with this project's path and ready to copy, and a preview of the project map in three sizes with Copy and Download, plus a note on whether your `AGENTS.md` / `CLAUDE.md` map is up to date. The page only copies: it never writes into your project, it shows the command for that.

## A project map (`AGENTS.md`)

`codemap context` prints a compact map of the project sized to a token budget (`--budget`, default 1500): where to begin, what each folder holds and which folders use which, the most used files ("change with care"), the API endpoints, the tests, and how many broken imports or unused things there are. It comes from the code only (no AI, no dates), so it only changes when the code does.

```
codemap context                          # print it
codemap context --write AGENTS.md        # put it into AGENTS.md (or CLAUDE.md), between CodeMap markers
codemap context --check AGENTS.md        # exit code 3 if that map is out of date (for CI)
```

`--write` only ever replaces the part between the `<!-- codemap:start -->` and `<!-- codemap:end -->` markers; everything else in the file (your own notes) is left alone, and running it twice changes nothing. Assistants connected through MCP get the same map from the `project_map` tool.

## Let your AI assistant ask CodeMap (MCP)

`codemap mcp` runs CodeMap as an [MCP](https://modelcontextprotocol.io) server, so Claude Code, Cursor, VS Code and other AI tools can ask it exact questions about your code instead of guessing. It is read-only, runs on your machine, uses no network and contains no AI: the answers are the same checked facts the viewer shows, with `file:line` and a "best guess" mark where a link was inferred.

Add it once per tool (run it from your project folder, or add `--dir /path/to/project`):

| Tool        | How                                                                                                               |
| ----------- | ----------------------------------------------------------------------------------------------------------------- |
| Claude Code | `claude mcp add codemap -- codemap mcp`                                                                           |
| Cursor      | in `.cursor/mcp.json`: `{ "mcpServers": { "codemap": { "command": "codemap", "args": ["mcp"] } } }`               |
| VS Code     | in `.vscode/mcp.json`: `{ "servers": { "codemap": { "type": "stdio", "command": "codemap", "args": ["mcp"] } } }` |

What the assistant can ask (eleven tools, all read-only):

| Tool               | Answers                                                                                                             |
| ------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `project_overview` | what the project is, where to begin, the most used files                                                            |
| `project_map`      | the whole compact map above, sized to a token budget                                                                |
| `find`             | files, functions, folders and endpoints by name                                                                     |
| `who_uses`         | everything that references a function or file                                                                       |
| `blast_radius`     | what breaks if you change it, by distance, with endpoints                                                           |
| `path_between`     | how A reaches B                                                                                                     |
| `change_summary`   | what a change did to the structure (needs a git repository)                                                         |
| `dead_code`        | what nothing uses                                                                                                   |
| `missing_things`   | imports, files and methods that do not exist, with "did you mean"                                                   |
| `explain_error`    | a pasted stack trace as the steps in your code, ending at the suspect                                               |
| `read_code`        | the source of a function or a line range of a file (only code files CodeMap analysed, plus Markdown and text files) |

The project is read when the server starts and again, changed files only, when an answer is older than ten seconds or a tool is called with `refresh: true`. Long answers are cut with an "and N more" note so they fit an assistant's memory.
