#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { Command, CommanderError, Option } from 'commander';
import tab from '@bomb.sh/tab/commander';
import { styleText } from 'node:util';
import { VERSION } from './version.js';
import { analyzeCached } from './analyzer/diskcache.js';
import { lastPort, openBrowser, rememberPort, runningServer, serveWithFallback } from './launch.js';
import { runMcp } from './mcp.js';
import { compareCommits, compareProject, NotARepoError } from './changes.js';
import { renderMarkdown, renderText } from './shared/diff.js';
import {
  cacheRoot,
  cleanRef,
  cleanSubdir,
  clearRepos,
  fetchRepo,
  listRepos,
  looksLikeLink,
  parseRepoLink,
  removeRepo,
  repoKey,
  prNames,
} from './repo.js';
import { stripControl } from './shared/safe.js';
import { buildContext, currentBlock, isCurrent, withBlock } from './shared/context.js';
import {
  blastRadius,
  buildIndex,
  deadCode,
  missingCount,
  missingThings,
  describe,
  find,
  pathBetween,
  whoUses,
  type QueryIndex,
} from './shared/query.js';
import type { GNode } from './analyzer/types.js';

const USAGE = 'Run "codemap --help" to see the commands and options.';

/** What Commander gives a command: its flags by their camelCase names (--max-file-kb → maxFileKb; --no-open → open: false). */
type O = Record<string, any>;

/** The reading options shared by every command that reads a project. */
const optsOf = (o: O) => ({
  patterns: (o.ignore as string[] | undefined) ?? [],
  respectGitignore: o.gitignore === false ? false : undefined,
  maxFileKB: o.maxFileKb ? Number(o.maxFileKb) : undefined,
});

/** A folder as given, or a repository link downloaded (safely, see repo.ts) into the cache. */
async function resolveDir(arg: string, fresh: boolean, o: O): Promise<string> {
  if (!looksLikeLink(arg)) return arg;
  const parsed = parseRepoLink(arg, { allowLocal: process.env.CODEMAP_ALLOW_LOCAL_REPOS === '1' });
  if ('error' in parsed) {
    console.error(`error: ${parsed.error}`);
    process.exit(1);
  }
  if (parsed.pr && o.ref) {
    console.error('error: a pull request link already says which version to open, so --ref cannot be added to it.');
    process.exit(1);
  }
  const ref = cleanRef(o.ref),
    sub = cleanSubdir(o.subdir);
  if (typeof ref === 'object' || typeof sub === 'object') {
    console.error(`error: ${(typeof ref === 'object' ? ref : (sub as { error: string })).error}`);
    process.exit(1);
  }
  const maxMB = o.maxSize === undefined ? 500 : Number(o.maxSize);
  if (!Number.isFinite(maxMB) || maxMB < 1) {
    console.error(`error: "${o.maxSize}" is not a valid size in MB`);
    process.exit(1);
  }
  const spec = { ...parsed, ref: ref ?? parsed.ref, subdir: sub ?? parsed.subdir };
  spec.key = repoKey(spec.url, spec.ref, spec.subdir, spec.pr);
  console.error(
    `Opening ${spec.display}${spec.ref ? ` @ ${spec.ref}` : ''}${spec.subdir ? ` (folder ${spec.subdir})` : ''}: downloading with git (nothing from it is run)…`,
  );
  let last = '';
  try {
    const r = await fetchRepo(spec, {
      maxBytes: maxMB * 1024 * 1024,
      maxFileKB: optsOf(o).maxFileKB,
      allowLocal: process.env.CODEMAP_ALLOW_LOCAL_REPOS === '1',
      reuseMs: o.refresh || fresh ? 0 : 10 * 60_000,
      onProgress: (p) => {
        const line = `  ${p.message}`;
        if (line !== last && (!p.pct || p.pct % 20 === 0 || p.phase === 'extracting')) {
          last = line;
          console.error(line);
        }
      },
    });
    console.error(
      `${r.reused ? 'Using the copy fetched a moment ago' : 'Done'}: ${r.meta.files} code files from ${spec.display} (commit ${r.meta.commit.slice(0, 8)})${r.meta.skipped.symlinks + r.meta.skipped.submodules ? `; ${r.meta.skipped.symlinks} symlinks and ${r.meta.skipped.submodules} submodules were left out` : ''}.`,
    );
    process.env.CODEMAP_REPO_INFO = JSON.stringify({
      url: spec.url,
      ...prNames(spec.display, spec.name, r.meta.pr),
      ref: spec.ref,
      subdir: spec.subdir,
      key: spec.key,
      commit: r.meta.commit,
      fetchedAt: r.meta.fetchedAt,
      pr: r.meta.pr,
    });
    return r.dir;
  } catch (e) {
    console.error(`error: ${(e as Error).message}`);
    process.exit(1);
  }
}

// ───────────────────────────── the commands ─────────────────────────────

async function cmdServe(dirArg: string | undefined, o: O): Promise<void> {
  const dir = dirArg ?? '.';
  const opts = optsOf(o);
  const portArg = o.port as string | undefined;
  const wanted = portArg === undefined ? 4173 : Number(portArg);
  if (!Number.isInteger(wanted) || wanted < 0 || wanted > 65535) {
    console.error(`error: "${portArg}" is not a valid port`);
    process.exit(1);
  }
  try {
    // an explicit port is respected exactly; the default quietly moves on if 4173 is busy
    const shown = await resolveDir(dir, true, o); // a repo link is downloaded first
    const plain = !opts.patterns.length && opts.respectGitignore === undefined && opts.maxFileKB === undefined;
    const already = portArg === undefined && plain ? await runningServer(shown) : undefined; // this project is already being served: open that one
    if (already) {
      console.log(`CodeMap is already running for ${resolve(dir)} → ${already}`);
      if (o.open !== false && !process.env.CODEMAP_NO_OPEN) openBrowser(already);
      process.exit(0);
    }
    // an explicit port is respected exactly; otherwise: the port this project had last time (or 4173), and if that is busy, any free one
    const { port } =
      portArg === undefined
        ? await serveWithFallback(shown, lastPort(shown) ?? wanted, opts, true, 1, true)
        : await serveWithFallback(shown, wanted, opts, true, 1);
    rememberPort(shown, port);
    const url = `http://localhost:${port}`;
    console.log(`CodeMap → ${url}   (reading ${resolve(dir)})\nPress Ctrl+C to stop.`);
    if (o.open !== false && !process.env.CODEMAP_NO_OPEN) openBrowser(url);
  } catch (e) {
    console.error(`error: ${(e as Error).message}`);
    process.exit(1);
  }
}

async function cmdAnalyze(dirArg: string | undefined, o: O): Promise<void> {
  const out = (o.out as string | undefined) ?? 'graph.json';
  const t0 = Date.now();
  const g = await analyzeCached(resolve(await resolveDir(dirArg ?? '.', false, o)), optsOf(o));
  const ms = Date.now() - t0;
  mkdirSync(dirname(resolve(out)), { recursive: true }); // -o some/new/folder/graph.json just works
  writeFileSync(out, JSON.stringify(g, null, 1));
  const c = (k: string) => g.nodes.filter((n) => n.kind === k).length;
  console.log(
    `${out}: ${c('dir')} dirs, ${c('file')} files, ${c('symbol')} symbols, ${c('external')} externals, ${g.edges.length} edges`,
  );
  const st = g.stats!;
  console.log(
    `  ${st.parsed} files parsed in ${(ms / 1000).toFixed(1)}s · skipped: ${st.skippedByGitignore} by .gitignore, ${st.skippedByPatterns} by ignore patterns, ${st.skippedTooBigOrMinified} too big/minified`,
  );
}

/** `codemap run [--dir D] -- <your command…>` and `codemap watch <logfile> [--dir D]`. */
async function cmdCatch(kind: 'run' | 'watch', words: string[], o: O): Promise<void> {
  const project = resolve(o.dir ?? '.');
  if (looksLikeLink(project) || looksLikeLink(o.dir ?? '')) {
    console.error(
      'error: this catches errors of YOUR program, so it needs a folder on your computer (never a repository opened by link: nothing from those is run).',
    );
    process.exit(1);
  }
  if (!existsSync(project)) {
    console.error(`error: ${project} does not exist.`);
    process.exit(1);
  }
  const { catchErrors, watchLog } = await import('./catch.js');
  if (kind === 'run') {
    // the command must come after "--": that way a word like -h or --dir in it stays its own (Commander leaves everything after "--" alone)
    if (!words.length || !process.argv.includes('--')) {
      console.error('usage: codemap run [--dir D] -- <your command…>   (for example: codemap run -- pytest)');
      process.exit(1);
    }
    process.exit(await catchErrors(project, words));
  }
  if (!words[0]) {
    console.error('usage: codemap watch <logfile> [--dir D]');
    process.exit(1);
  }
  await watchLog(project, resolve(words[0]));
}

function cmdCache(action: string | undefined, key: string | undefined): never {
  const sub = action ?? 'list';
  if (sub === 'list') {
    const all = listRepos();
    if (!all.length) console.log(`No downloaded repositories (${cacheRoot()}).`);
    else {
      console.log(`Downloaded repositories (${cacheRoot()}):`);
      for (const r of all)
        console.log(
          `  ${r.key}  ${stripControl(r.display)}${r.ref ? ` @ ${stripControl(r.ref)}` : ''}  ${(r.sizeBytes / 1048576).toFixed(1)} MB  ${r.fetchedAt.slice(0, 16).replace('T', ' ')}`,
        );
      console.log(
        `Total ${(all.reduce((n, r) => n + r.sizeBytes, 0) / 1048576).toFixed(1)} MB. Remove one with: codemap cache rm <key>, all with: codemap cache clear`,
      );
    }
  } else if (sub === 'clear') {
    const n = clearRepos();
    console.log(`Removed ${n} downloaded ${n === 1 ? 'repository' : 'repositories'}.`);
  } else if (sub === 'rm' && key) {
    if (removeRepo(key)) console.log('Removed.');
    else {
      console.error('No downloaded repository has that key (see: codemap cache list).');
      process.exit(1);
    }
  } else {
    console.error('usage: codemap cache [list|clear|rm <key>]');
    process.exit(1);
  }
  process.exit(0);
}

async function cmdDiff(baseArg: string | undefined, o: O): Promise<never> {
  const opts = optsOf(o);
  const where = (o.dir as string | undefined) ?? '.';
  const asLink = looksLikeLink(where)
    ? parseRepoLink(where, { allowLocal: process.env.CODEMAP_ALLOW_LOCAL_REPOS === '1' })
    : undefined;
  if (looksLikeLink(where) && !(asLink && 'pr' in asLink && asLink.pr)) {
    console.error(
      'error: diff compares two versions of a project in a local git repository (run it in your clone), or the changes of a pull / merge request link.',
    );
    process.exit(1);
  }
  try {
    let compared: Awaited<ReturnType<typeof compareProject>>;
    if (asLink) {
      const dirOfPr = await resolveDir(where, true, o); // downloads the request's head and where it branched off (safely, see repo.ts)
      const info = JSON.parse(process.env.CODEMAP_REPO_INFO ?? 'null');
      if (!info?.pr) throw new Error('Could not read the pull request.');
      compared = await compareCommits({
        gitDir: join(cacheRoot(), info.key, 'git'),
        baseCommit: info.pr.baseCommit,
        headCommit: info.pr.headCommit,
        subdir: info.subdir,
        project: dirOfPr,
        baseLabel: `${info.pr.baseBranch} (where ${info.pr.kind === 'pull' ? 'PR #' : 'MR !'}${info.pr.number} started)`,
        headLabel: `${info.pr.kind === 'pull' ? 'PR #' : 'MR !'}${info.pr.number}`,
        analysis: opts,
        onProgress: (m) => console.error(`  ${m}`),
      });
    } else
      compared = await compareProject({
        project: where,
        base: baseArg,
        head: o.head,
        analysis: opts,
        onProgress: (m) => console.error(`  ${m}`),
      });
    const { result, meta } = compared;
    const m = { base: meta.baseRef, head: meta.head };
    if (o.json)
      console.log(
        JSON.stringify({ base: meta.baseRef, baseCommit: meta.baseCommit, head: meta.head, ...result }, null, 2),
      );
    else console.log(o.markdown ? renderMarkdown(result, m) : renderText(result, m));
    process.exit(o.failOnBroken && result.broken.introduced.length ? 3 : 0);
  } catch (e) {
    console.error(`error: ${(e as Error).message}`);
    process.exit(e instanceof NotARepoError ? 2 : 1);
  }
}

async function cmdContext(dirArg: string | undefined, o: O): Promise<never> {
  const opts = optsOf(o);
  const budget = o.budget === undefined ? 1500 : Number(o.budget);
  if (!Number.isInteger(budget) || budget < 150 || budget > 50_000) {
    console.error(`error: "${o.budget}" is not a valid budget (a whole number of tokens, 150 to 50000)`);
    process.exit(1);
  }
  const root = resolve(await resolveDir(o.dir ?? dirArg ?? '.', false, o));
  const g = await analyzeCached(root, opts);
  const ctx = buildContext(g, budget);
  const target = (o.write as string | undefined) ?? (o.check as string | undefined);
  if (!target) {
    console.log(ctx.text.trimEnd());
    process.exit(0);
  }
  const file = resolve(root, target);
  const existing = existsSync(file) ? readFileSync(file, 'utf8') : undefined;
  if (o.check) {
    const cur = existing === undefined ? undefined : currentBlock(existing);
    if (cur !== undefined && isCurrent(g, cur, o.budget === undefined ? undefined : budget)) {
      console.log(`${target}: the project map is up to date.`);
      process.exit(0);
    }
    console.error(
      `${target}: ${cur === undefined ? 'no CodeMap project map in it yet' : 'the project map is out of date'}. Run: codemap context --write ${target}`,
    );
    process.exit(3);
  }
  const next = withBlock(existing, ctx.text);
  if (existing === next) console.log(`${target}: already up to date (${ctx.tokens} tokens).`);
  else {
    writeFileSync(file, next);
    console.log(
      `${target}: ${existing === undefined ? 'created' : 'updated'} the project map (${ctx.tokens} tokens${ctx.level ? `, trimmed to fit the ${budget}-token budget` : ''}). Only the part between the CodeMap markers is ever replaced.`,
    );
  }
  process.exit(0);
}

// ───────────────────────────── the command line ─────────────────────────────
// One place says what the commands and their flags are; Commander reads the line, checks it, and draws every help screen from this.

const collect = (v: string, all: string[] = []) => [...all, v]; // lets --ignore be given more than once

const paint = (format: 'bold' | 'cyan' | 'yellow') => (text: string) =>
  styleText(format, text, { validateStream: false });

const EXAMPLES = `${paint('bold')('Examples:')}
  codemap                                 open this folder
  codemap ~/dev/app -p 5000               open another folder on port 5000
  codemap https://github.com/org/repo     open a repository by link (downloaded with plain git; nothing from it is run)
  codemap blast "GET /users" --json       what breaks if this endpoint changes
  codemap diff main --markdown            a pull-request comment about a change
  codemap run [--dir D] -- pytest         run your tests; a caught error trace opens in the page
  codemap --version                       which release is installed

Add --help to any command for its own options. <thing> is a symbol name, a file path or name, path#name, or an endpoint like "GET /users".
Settings can also live in <dir>/codemap.config.json.`;

const program = new Command('codemap')
  .description(
    'Explore how a codebase fits together, in your browser. Everything is read from the code itself: no AI, nothing leaves your computer.',
  )
  .usage('[OPTIONS] [DIR]')
  .version(VERSION, '-v, --version', 'print the installed version and exit')
  .helpOption('-h, --help', 'show this help')
  .configureHelp({
    // colour only draws attention: titles bold, what you type (commands, flags) cyan, placeholders yellow.
    // Commander removes the colour again when the output is not a terminal or NO_COLOR is set, so pipes, files and tests stay plain.
    styleTitle: paint('bold'),
    styleSubcommandTerm: paint('cyan'),
    styleOptionTerm: paint('cyan'),
    styleArgumentTerm: paint('yellow'),
    styleCommandText: paint('cyan'),
  })
  .exitOverride() // errors come back to us (below) instead of ending the program inside Commander
  .configureOutput({
    outputError: (text, write) => {
      if (!/argument missing/.test(text)) write(text); // that one gets our own wording
    },
  })
  .allowExcessArguments();

const dirOption = (c: Command) =>
  c.option('--dir <folder|link>', 'another project: a folder or a repository link (default: this folder)');
const scanOptions = (c: Command) =>
  c
    .option('--ignore <pattern>', 'extra .gitignore-style pattern to skip (repeatable)', collect)
    .option('--no-gitignore', "don't read .gitignore files")
    .option('--max-file-kb <n>', 'skip files bigger than this (default 1000)');
/** The flags for opening a repository link. Shown on the commands that take one; accepted (but not listed) on the rest, as before. */
const repoOptions = (c: Command, listed: boolean) => {
  const add = (o: Option) => c.addOption(listed ? o : o.hideHelp());
  add(new Option('--ref <branch|tag|commit>', 'for a repo link: which version to open (default: the default branch)'));
  add(new Option('--subdir <folder>', 'for a repo link: open just this folder of the repository'));
  add(new Option('--max-size <MB>', 'for a repo link: stop if the download is bigger than this (default 500)'));
  add(new Option('--refresh', 'for a repo link: fetch again even if it was fetched a few minutes ago'));
  return c;
};
/** A command of ours: extra words are tolerated (as always), an unknown flag is an error with a "did you mean" hint. */
const command = (name: string, description: string, opts?: { isDefault: boolean }) =>
  program.command(name, opts).description(description).allowExcessArguments();

const serveCommand = command('serve', 'open the visualizer in your browser (also just: codemap [dir])', {
  isDefault: true,
});
serveCommand
  .argument('[dir]', 'folder or repository link (default: this folder)')
  .option(
    '-p, --port <n>',
    'port to listen on (default: the one this project had last time, else 4173; if busy, any free port)',
  )
  .option('--no-open', "don't open the browser automatically");
repoOptions(serveCommand, true);
scanOptions(serveCommand);
serveCommand.action((dir: string | undefined, o: O) => cmdServe(dir, o));

const analyzeCommand = command('analyze [dir]', 'just write the graph as JSON, no UI').option(
  '-o, --out <file>',
  'where to write it (default: graph.json)',
);
repoOptions(analyzeCommand, true);
scanOptions(analyzeCommand);
analyzeCommand.action((dir: string | undefined, o: O) => cmdAnalyze(dir, o));

command('cache [action] [key]', 'see or empty the downloaded repositories: list, clear, rm <key>').action(
  (action: string | undefined, key: string | undefined) => cmdCache(action, key),
);

dirOption(
  command(
    'run [command...]',
    'run your own command (pytest, npm test...) as usual; an error trace it prints opens the "trace this error" page by itself',
  ),
).action((words: string[], o: O) => cmdCatch('run', words, o));

dirOption(
  command('watch [logfile]', 'the same for a log file something else writes to (new error traces in it are caught)'),
).action((logfile: string | undefined, o: O) => cmdCatch('watch', logfile ? [logfile] : [], o));

const diffCommand = command(
  'diff [base]',
  'what a change did to the structure: files, functions, endpoints, dependencies, what it broke',
)
  .option('--head <rev>', 'compare two committed versions instead of your working folder')
  .option('--markdown', 'a pull-request comment')
  .option('--fail-on-broken', 'exit 3 if the change broke something')
  .option('--json', 'machine-readable output, for scripts and AI agents');
dirOption(diffCommand);
scanOptions(diffCommand);
repoOptions(diffCommand, false);
diffCommand.action((base: string | undefined, o: O) => cmdDiff(base, o));

const contextCommand = command('context [dir]', 'a compact map of the project for AI assistants')
  .option('--budget <tokens>', 'size of the map (default 1500)')
  .option(
    '--write <file>',
    'put the map into FILE (e.g. AGENTS.md, CLAUDE.md) between CodeMap markers; the rest of the file is never touched',
  )
  .option('--check <file>', 'exit 3 if the map in FILE is out of date (for CI)');
dirOption(contextCommand);
scanOptions(contextCommand);
repoOptions(contextCommand, false);
contextCommand.action((dir: string | undefined, o: O) => cmdContext(dir, o));

const mcpCommand = command(
  'mcp [dir]',
  'run CodeMap as an MCP server (stdio) for Claude Code, Cursor, VS Code... (read-only, local)',
);
dirOption(mcpCommand);
scanOptions(mcpCommand);
repoOptions(mcpCommand, false);
mcpCommand.action(async (dir: string | undefined, o: O) => {
  await runMcp(await resolveDir(o.dir ?? dir ?? '.', false, o), optsOf(o)); // (stays running: the AI assistant talks to it over stdin/stdout)
});

/** The five questions about a project. */
const question = (name: string, description: string) =>
  command(name, description).option('--json', 'machine-readable output, for scripts and AI agents');
const THING = 'a symbol name, a file path or name, path#name, or an endpoint like "GET /users"';
const questions: Command[] = [
  question('who-uses', 'who references it (functions, files), with lines').argument('[thing]', THING),
  question('blast', 'if you change it, what breaks: callers of callers, files, endpoints')
    .argument('[thing]', THING)
    .option('--depth <n>', 'how far to follow callers (default 10)'),
  question('path', 'how a reaches b (shortest chain of calls / imports)')
    .argument('[from]', 'the starting thing')
    .argument('[to]', 'the thing it should reach'),
  question(
    'missing',
    'things used but not there: imports of names or files that do not exist, calls to methods the class does not have',
  ),
  question('dead', 'what nothing seems to use: files, functions/classes, endpoints'),
];
for (const c of questions) {
  dirOption(c);
  scanOptions(c);
  repoOptions(c, false);
  c.action((...a: unknown[]) => {
    const cmd = a.at(-1) as Command;
    return runQuestion(cmd.name(), cmd.args, a.at(-2) as O);
  });
}

// text from a repository can carry terminal escape codes in names: strip them from everything printed by the question commands
const realLog = console.log;
program.hook('preAction', (_p, running) => {
  if (['who-uses', 'blast', 'path', 'dead', 'missing', 'context', 'diff'].includes(running.name()))
    console.log = (...a: unknown[]) => realLog(...a.map((x) => (typeof x === 'string' ? stripControl(x) : x)));
});

// the overview also lists what plain `codemap [DIR]` accepts (it is `codemap serve`), then the examples
program.addHelpText('after', () => {
  const own = serveCommand.helpInformation();
  const options = own.slice(own.indexOf('Options:') + 'Options:'.length).replace(/^\n/, '');
  return `\nOptions for opening a project (the default command, the same as \`codemap serve\`):\n${options}\n${EXAMPLES}\n`;
});

// `codemap completion bash|zsh|fish|powershell` prints a completion script; the shell then asks `codemap complete -- …` for suggestions.
// It reads the commands and flags above, so it can never drift from them.
tab(program, { completionCommandName: 'completion' });

try {
  await program.parseAsync(process.argv);
} catch (e) {
  if (!(e instanceof CommanderError)) throw e;
  if (e.code === 'commander.optionMissingArgument') {
    const flags = [...e.message.matchAll(/(--?[a-zA-Z][\w-]*)/g)].map((m) => m[1]); // the option's names, e.g. -p and --port
    const flag =
      [...process.argv].reverse().find((a) => flags.includes(a.split('=')[0])) ?? flags.at(-1) ?? 'that option'; // as the user typed it
    console.error(`error: ${flag} needs a value\n\n${USAGE}`);
    process.exit(1);
  }
  process.exit(e.exitCode); // --help and --version end here with 0; a usage mistake with 1
}

// ───────────────────────────── questions ─────────────────────────────

async function runQuestion(cmd: string, things: string[], o: O): Promise<never> {
  const json = !!o.json;
  const need = cmd === 'path' ? 2 : cmd === 'dead' || cmd === 'missing' ? 0 : 1;
  if (things.length !== need) {
    console.error(
      `error: ${cmd} needs ${need === 2 ? 'two things (from and to)' : need === 0 ? 'no extra words' : 'one thing'}\n\n${USAGE}`,
    );
    process.exit(1);
  }
  const depthArg = o.depth as string | undefined;
  const depth = depthArg === undefined ? 10 : Number(depthArg);
  if (!Number.isInteger(depth) || depth < 1) {
    console.error(`error: "${depthArg}" is not a valid depth`);
    process.exit(1);
  }

  const g = await analyzeCached(resolve(await resolveDir(o.dir ?? '.', false, o)), optsOf(o));
  const ix = buildIndex(g);
  const pick = (text: string): GNode => {
    const m = find(ix, text);
    if (m.length === 1) return m[0];
    if (json)
      console.log(
        JSON.stringify(
          {
            error: m.length ? 'ambiguous' : 'not found',
            query: text,
            candidates: m.map((n) => ({
              id: n.id,
              name: n.name,
              kind: n.symKind ?? n.kind,
              path: n.path,
              line: n.line,
            })),
          },
          null,
          2,
        ),
      );
    else if (!m.length) console.error(`nothing matches "${text}". Try a symbol name, a file name, or "path#name".`);
    else
      console.error(
        `"${text}" matches ${m.length} things. Say which one, for example "${m[0].id.replace(/^(sym|file):/, '')}":\n${m.map((n) => `  ${n.id.replace(/^(sym|file):/, '')}   ${describe(n)}`).join('\n')}`,
      );
    process.exit(m.length ? 2 : 1);
  };
  const where = (id: string) => {
    const n = ix.byId.get(id);
    return n?.path ? `${n.path}${n.line ? `:${n.line}` : ''}` : id;
  };
  const tag = (c: string) => (c === 'heuristic' ? '  [best guess]' : '');
  const ref = (n: GNode) => ({ id: n.id, name: n.name, kind: n.symKind ?? n.kind, path: n.path, line: n.line });

  if (cmd === 'missing') {
    const m = missingThings(ix);
    if (json) console.log(JSON.stringify(m, null, 2));
    else {
      const dym = (s?: string) => (s ? ` Did you mean ${s}?` : '');
      const out = ['Things that are used but are not there:'];
      out.push(
        `\n  An import of a name its file does not define (${m.names.length}):`,
        ...m.names.map(
          (x) =>
            `    ${x.path}:${x.line}  imports ${x.name} from ${x.spec}, but ${x.target ?? 'that package'} never mentions it.${dym(x.suggest)}`,
        ),
      );
      out.push(
        `\n  An import of a file that does not exist (${m.files.length}):`,
        ...m.files.map((x) => `    ${x.path}:${x.line}  imports ${x.spec}`),
      );
      out.push(
        `\n  A call to a method the class does not have (${m.methods.length}):`,
        ...m.methods.map((x) => `    ${x.path}:${x.line}  ${x.owner} has no method ${x.name}.${dym(x.suggest)}`),
      );
      out.push(
        `\n  A call to something a project package does not have (${m.members.length}), Go:`,
        ...m.members.map((x) => `    ${x.path}:${x.line}  package ${x.owner} has no ${x.name}.${dym(x.suggest)}`),
      );
      out.push(
        '\n(Only what CodeMap can prove is listed: a name or method counts only when it appears nowhere in the files it should come from, and classes that inherit from outside the project are skipped. A generated file that is not committed, or a path alias from a config file, can still show up: check before you fix.)',
      );
      console.log(out.join('\n'));
    }
    process.exit(missingCount(m) ? 3 : 0); // like a linter: non-zero when it found something, so CI can use it
  }
  if (cmd === 'dead') {
    const d = deadCode(ix);
    if (json) console.log(JSON.stringify(d, null, 2));
    else {
      const at = (x: { path?: string; line?: number }) => (x.path ?? '') + (x.line ? ':' + x.line : '');
      const out = [
        `Nothing seems to use these (tests and entry points like main/index are left out: ${d.skipped.tests} test files, ${d.skipped.entryFiles} entry files):`,
      ];
      out.push(`\n  Files nothing imports (${d.files.length}):`, ...d.files.map((x) => `    ${at(x)}`));
      out.push(
        `\n  Functions, classes and types nothing references (${d.symbols.length}):`,
        ...d.symbols.map((x) => `    ${x.name.padEnd(28)} ${x.kind.padEnd(10)} ${at(x)}`),
      );
      out.push(
        `\n  Endpoints no file in this project calls (${d.endpoints.length}):`,
        ...d.endpoints.map((x) => `    ${x.name}`),
      );
      out.push(
        '\n(CodeMap sees direct references only. Dynamic use, reflection, interfaces, and callers outside this project stay invisible, so treat this as a list to check, not to delete.)',
      );
      console.log(out.join('\n'));
    }
  } else if (cmd === 'who-uses') {
    const t = pick(things[0]);
    const users = whoUses(ix, t.id);
    if (json) console.log(JSON.stringify({ target: ref(t), users }, null, 2));
    else if (!users.length)
      console.log(
        `Nothing references ${describe(t)}.\n(CodeMap sees direct references only; dynamic use, reflection and calls through interfaces are invisible to it.)`,
      );
    else
      console.log(
        `${describe(t)} is used in ${users.length} place${users.length === 1 ? '' : 's'}:\n${users.map((u) => `  ${u.name.padEnd(28)} ${(u.path ?? '') + (u.line ? ':' + u.line : '')}${u.kind === 'imports' ? '  (imports the file)' : ''}${tag(u.confidence)}`).join('\n')}`,
      );
  } else if (cmd === 'blast') {
    const t = pick(things[0]);
    const b = blastRadius(ix, t.id, depth);
    if (json) console.log(JSON.stringify({ ...b, target: ref(t) }, null, 2));
    else if (!b.layers.length)
      console.log(`If you change ${describe(t)}: nothing else depends on it (as far as CodeMap can see).`);
    else {
      const out = [`If you change ${describe(t)}, this is what depends on it:`];
      for (const [i, layer] of b.layers.entries())
        out.push(
          `  ${i === 0 ? 'directly' : `${i + 1} steps away`} (${layer.length}):`,
          ...layer.map(
            (a) =>
              `    ${a.name.padEnd(26)} ${(a.path ?? '') + (a.line ? ':' + a.line : '')}${i > 0 ? `   via ${a.via}` : ''}${tag(a.confidence)}`,
          ),
        );
      out.push(`  files affected: ${b.files.length}  (${b.files.join(', ')})`);
      if (b.endpoints.length)
        out.push(
          `  endpoints affected: ${b.endpoints.map((e) => e.name).join(', ')}`,
          `  files that call them: ${b.clients.length ? b.clients.join(', ') : 'none found'}`,
        );
      if (b.truncated) out.push(`  (stopped after ${depth} steps; use --depth to look further)`);
      console.log(out.join('\n'));
    }
  } else {
    const a = pick(things[0]),
      z = pick(things[1]);
    const r = pathBetween(ix, a.id, z.id);
    const render = (steps: typeof r.steps) =>
      steps
        .map(
          (s) =>
            `  ${ix.byId.get(s.from)?.name ?? s.from} ${s.kind === 'imports' ? 'imports' : 'uses'} ${ix.byId.get(s.to)?.name ?? s.to}   at ${where(s.from).split(':')[0]}${s.line ? ':' + s.line : ''}${tag(s.confidence)}`,
        )
        .join('\n');
    if (json)
      console.log(
        JSON.stringify(
          { from: ref(a), to: ref(z), found: r.found, steps: r.steps, reverse: r.reverse ?? null },
          null,
          2,
        ),
      );
    else if (r.found)
      console.log(
        `${describe(a)} reaches ${describe(z)} in ${r.steps.length} step${r.steps.length === 1 ? '' : 's'}:\n${render(r.steps)}`,
      );
    else
      console.log(
        `There is no path from ${describe(a)} to ${describe(z)}.${r.reverse ? `\nBut it goes the other way: ${describe(z)} reaches ${describe(a)} in ${r.reverse.length} step${r.reverse.length === 1 ? '' : 's'}:\n${render(r.reverse)}` : ''}`,
      );
  }
  process.exit(0);
}
