import { defineCommand, renderUsage, type ArgsDef, type CommandDef } from 'citty';

/**
 * The command list, written once for the help screens (`codemap --help`, `codemap diff --help`...). citty only draws the help here;
 * the arguments themselves are still read by cli.ts, whose behaviour (exit codes, messages) the tests pin down.
 * Every word the CLI accepts must appear here: test/cli.test.ts checks that, so the help cannot drift.
 */
const dir: ArgsDef = {
  dir: {
    type: 'string',
    valueHint: 'folder|link',
    description: 'another project: a folder or a repository link (default: this folder)',
  },
};
const json: ArgsDef = { json: { type: 'boolean', description: 'machine-readable output, for scripts and AI agents' } };
const scan: ArgsDef = {
  ignore: { type: 'string', valueHint: 'pattern', description: 'extra .gitignore-style pattern to skip (repeatable)' },
  'no-gitignore': { type: 'boolean', description: "don't read .gitignore files" },
  'max-file-kb': { type: 'string', valueHint: 'n', description: 'skip files bigger than this (default 1000)' },
};
const repo: ArgsDef = {
  ref: {
    type: 'string',
    valueHint: 'branch|tag|commit',
    description: 'for a repo link: which version to open (default: the default branch)',
  },
  subdir: {
    type: 'string',
    valueHint: 'folder',
    description: 'for a repo link: open just this folder of the repository',
  },
  'max-size': {
    type: 'string',
    valueHint: 'MB',
    description: 'for a repo link: stop if the download is bigger than this (default 500)',
  },
  refresh: { type: 'boolean', description: 'for a repo link: fetch again even if it was fetched a few minutes ago' },
};
const net: ArgsDef = {
  port: {
    type: 'string',
    alias: 'p',
    valueHint: 'n',
    description: 'port to listen on (default: the one this project had last time, else 4173; if busy, any free port)',
  },
  'no-open': { type: 'boolean', description: "don't open the browser automatically" },
};
const thing = {
  thing: {
    type: 'positional',
    description: 'a symbol name, a file path or name, path#name, or an endpoint like "GET /users"',
  },
} as const;

const sub = (name: string, description: string, args: ArgsDef): CommandDef =>
  defineCommand({ meta: { name, description }, args });

export const commands: Record<string, CommandDef> = {
  serve: sub('serve', 'open the visualizer in your browser (also just: codemap [dir])', {
    dir: { type: 'positional', required: false, description: 'folder or repository link (default: this folder)' },
    ...net,
    ...repo,
    ...scan,
  }),
  analyze: sub('analyze', 'just write the graph as JSON, no UI', {
    dir: { type: 'positional', required: false, description: 'folder or repository link (default: this folder)' },
    out: { type: 'string', alias: 'o', valueHint: 'file', description: 'where to write it (default: graph.json)' },
    ...repo,
    ...scan,
  }),
  cache: sub('cache', 'see or empty the downloaded repositories: list, clear, rm <key>', {
    action: { type: 'positional', required: false, description: 'list (default), clear, or rm <key>' },
  }),
  run: sub(
    'run',
    'run your own command (pytest, npm test...) as usual; an error trace it prints opens the "trace this error" page by itself',
    { ...dir },
  ),
  watch: sub('watch', 'the same for a log file something else writes to (new error traces in it are caught)', {
    logfile: { type: 'positional', description: 'the log file to watch' },
    ...dir,
  }),
  diff: sub('diff', 'what a change did to the structure: files, functions, endpoints, dependencies, what it broke', {
    base: {
      type: 'positional',
      required: false,
      description: 'branch, tag or commit (default: where this branch left main; on main: your uncommitted work)',
    },
    head: {
      type: 'string',
      valueHint: 'rev',
      description: 'compare two committed versions instead of your working folder',
    },
    markdown: { type: 'boolean', description: 'a pull-request comment' },
    'fail-on-broken': { type: 'boolean', description: 'exit 3 if the change broke something' },
    ...json,
    ...dir,
    ...scan,
  }),
  context: sub('context', 'a compact map of the project for AI assistants', {
    budget: { type: 'string', valueHint: 'tokens', description: 'size of the map (default 1500)' },
    write: {
      type: 'string',
      valueHint: 'file',
      description:
        'put the map into FILE (e.g. AGENTS.md, CLAUDE.md) between CodeMap markers; the rest of the file is never touched',
    },
    check: { type: 'string', valueHint: 'file', description: 'exit 3 if the map in FILE is out of date (for CI)' },
    ...dir,
    ...scan,
  }),
  mcp: sub('mcp', 'run CodeMap as an MCP server (stdio) for Claude Code, Cursor, VS Code... (read-only, local)', {
    ...dir,
    ...scan,
  }),
  'who-uses': sub('who-uses', 'who references it (functions, files), with lines', {
    ...thing,
    ...json,
    ...dir,
    ...scan,
  }),
  blast: sub('blast', 'if you change it, what breaks: callers of callers, files, endpoints', {
    ...thing,
    depth: { type: 'string', valueHint: 'n', description: 'how far to follow callers (default 10)' },
    ...json,
    ...dir,
    ...scan,
  }),
  path: sub('path', 'how a reaches b (shortest chain of calls / imports)', {
    from: { type: 'positional', description: 'the starting thing' },
    to: { type: 'positional', description: 'the thing it should reach' },
    ...json,
    ...dir,
    ...scan,
  }),
  missing: sub(
    'missing',
    'things used but not there: imports of names or files that do not exist, calls to methods the class does not have',
    { ...json, ...dir, ...scan },
  ),
  dead: sub('dead', 'what nothing seems to use: files, functions/classes, endpoints', { ...json, ...dir, ...scan }),
};

const main = defineCommand({
  meta: {
    name: 'codemap',
    description:
      'Explore how a codebase fits together, in your browser. Everything is read from the code itself: no AI, nothing leaves your computer.',
  },
  args: {
    dir: {
      type: 'positional',
      required: false,
      description: 'folder or repository link to open (default: this folder)',
    },
    ...net,
    ...repo,
    ...scan,
  },
  subCommands: Object.fromEntries(Object.entries(commands).map(([k, v]) => [k, v])),
});

const EXAMPLES = `EXAMPLES
  codemap                                 open this folder
  codemap ~/dev/app -p 5000               open another folder on port 5000
  codemap https://github.com/org/repo     open a repository by link (downloaded with plain git; nothing from it is run)
  codemap blast "GET /users" --json       what breaks if this endpoint changes
  codemap diff main --markdown            a pull-request comment about a change
  codemap run [--dir D] -- pytest         run your tests; a caught error trace opens in the page
  codemap --version                       which release is installed

Add --help to any command for its own options. <thing> is a symbol name, a file path or name, path#name, or an endpoint like "GET /users".
Settings can also live in <dir>/codemap.config.json.`;

/** The help text for `codemap --help`, or for one command (`codemap diff --help`). */
export async function helpFor(name?: string, color = !!process.stdout.isTTY && !process.env.NO_COLOR): Promise<string> {
  const text =
    name && commands[name]
      ? `${await renderUsage(commands[name], main as CommandDef)}\n`
      : `${await renderUsage(main as CommandDef)}\n\n${EXAMPLES}\n`;
  return color ? text : text.replace(/\x1b\[[0-9;]*m/g, ''); // plain text when piped to a file or another program
}
