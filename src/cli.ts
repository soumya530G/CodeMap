#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { analyze } from './analyzer/analyze.js';
import { openBrowser, serveWithFallback } from './launch.js';
import { runMcp } from './mcp.js';
import { compareCommits, compareProject, NotARepoError } from './changes.js';
import { renderMarkdown, renderText } from './shared/diff.js';
import { cacheRoot, cleanRef, cleanSubdir, clearRepos, fetchRepo, listRepos, looksLikeLink, parseRepoLink, removeRepo, repoKey, prNames } from './repo.js';
import { stripControl } from './shared/safe.js';
import { buildContext, currentBlock, isCurrent, withBlock } from './shared/context.js';
import { blastRadius, buildIndex, deadCode, missingCount, missingThings, describe, find, pathBetween, whoUses, type QueryIndex } from './shared/query.js';
import type { GNode } from './analyzer/types.js';

const USAGE = `CodeMap: explore how a codebase fits together, in your browser.

usage:
  codemap [dir]                 open the visualizer for dir (default: the current folder)
  codemap analyze [dir] [-o graph.json]    just write the graph, no UI
  codemap <repo link>           open a repository by link (https or ssh: GitHub, GitLab, Forgejo, Gitea, any git host); downloaded with plain git, nothing from it is run
  codemap cache [list|clear|rm <key>]      see or empty the downloaded repositories
  codemap run [--dir D] -- <command…>      run your own command (e.g. pytest, npm test, python app.py) as usual; when it prints an error trace, the open page
                                           for D (default: this folder) opens the "trace this error" page by itself
  codemap watch <logfile> [--dir D]        the same for a log file that something else writes to (new error traces in it are caught)

questions (answers from the code itself; add --json for scripts and AI agents):
  codemap diff [base]           what a change did to the structure: files, functions, endpoints, dependencies, what it broke, what to look at.
                                base: a branch, tag or commit (default: where this branch left main; on main: your uncommitted work). --head <rev> compares
                                two committed versions instead of your working folder; --markdown for a pull-request comment; --fail-on-broken exits 3 if it broke something
  codemap context               a compact map of the project for AI assistants (--budget <tokens>, default 1500)
  codemap context --write FILE  put that map into FILE (e.g. AGENTS.md or CLAUDE.md) between CodeMap markers; the rest of the file is never touched
  codemap context --check FILE  exit 3 if the map in FILE is out of date (for CI)
  codemap mcp                   run CodeMap as an MCP server (stdio) for AI assistants: Claude Code, Cursor, VS Code... (read-only, local)
  codemap who-uses <thing>      who references it (functions, files), with lines
  codemap blast <thing>         if you change it, what breaks: callers of callers, files, endpoints
  codemap path <a> <b>          how a reaches b (shortest chain of calls / imports)
  codemap missing               things used but not there: imports of names or files that do not exist, calls to methods the class does not have
  codemap dead                  what nothing seems to use: files, functions/classes, endpoints (no <thing> needed)
    <thing> is a symbol name, a file path or name, path#name, or an endpoint like "GET /users".
    Use --dir <folder or repo link> for another project (default: the current folder) and --depth <n> to limit blast.

options:
  --ref <branch|tag|commit>     for a repo link: which version to open (default: the default branch)
  --subdir <folder>             for a repo link: open just this folder of the repository
  --max-size <MB>               for a repo link: stop if the download is bigger than this (default 500)
  --refresh                     for a repo link: fetch again even if it was fetched a few minutes ago
  -p, --port <n>                port to listen on (default 4173; if busy, the next free one)
  --no-open                     don't open the browser automatically
  --ignore <pattern>            extra .gitignore-style pattern to skip (repeatable)
  --no-gitignore                don't read .gitignore files
  --max-file-kb <n>             skip files bigger than this (default 1000)
  -h, --help                    this help

Settings can also live in <dir>/codemap.config.json.`;

const VALUE_FLAGS = new Set(['-o', '-p', '--port', '--ignore', '--max-file-kb', '--dir', '--depth', '--budget', '--write', '--check', '--ref', '--subdir', '--max-size', '--head']);
const rawArgs = process.argv.slice(2);
// `codemap run [--dir D] -- <your command…>`: everything after "--" is the command, and is not ours to read (so "-h" or "--dir" in it stay its own)
const cut = rawArgs[0] === 'run' ? rawArgs.indexOf('--') : -1;
const args = cut >= 0 ? rawArgs.slice(0, cut) : rawArgs;
const childCmd = cut >= 0 ? rawArgs.slice(cut + 1) : [];

if (args.includes('-h') || args.includes('--help')) { console.log(USAGE); process.exit(0); }

// split the command line into positionals and flags
const positional: string[] = [];
const values = new Map<string, string[]>();
const switches = new Set<string>();
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (VALUE_FLAGS.has(a)) {
    const v = args[++i];
    if (v === undefined) { console.error(`error: ${a} needs a value\n\n${USAGE}`); process.exit(1); }
    (values.get(a) ?? values.set(a, []).get(a)!).push(v);
  } else if (a.startsWith('-')) switches.add(a);
  else positional.push(a);
}
const one = (...names: string[]) => names.map(n => values.get(n)?.at(-1)).find(v => v !== undefined);

const analyzeMode = positional[0] === 'analyze';
const dir = (analyzeMode || positional[0] === 'serve' || positional[0] === 'mcp' ? positional[1] : positional[0]) ?? '.';
const opts = {
  patterns: values.get('--ignore') ?? [],
  respectGitignore: switches.has('--no-gitignore') ? false : undefined,
  maxFileKB: one('--max-file-kb') ? Number(one('--max-file-kb')) : undefined,
};

/** A folder as given, or a repository link downloaded (safely, see repo.ts) into the cache. */
async function resolveDir(arg: string, fresh: boolean): Promise<string> {
  if (!looksLikeLink(arg)) return arg;
  const parsed = parseRepoLink(arg, { allowLocal: process.env.CODEMAP_ALLOW_LOCAL_REPOS === '1' });
  if ('error' in parsed) { console.error(`error: ${parsed.error}`); process.exit(1); }
  if (parsed.pr && one('--ref')) { console.error('error: a pull request link already says which version to open, so --ref cannot be added to it.'); process.exit(1); }
  const ref = cleanRef(one('--ref')), sub = cleanSubdir(one('--subdir'));
  if (typeof ref === 'object' || typeof sub === 'object') { console.error(`error: ${(typeof ref === 'object' ? ref : sub as { error: string }).error}`); process.exit(1); }
  const maxMB = one('--max-size') === undefined ? 500 : Number(one('--max-size'));
  if (!Number.isFinite(maxMB) || maxMB < 1) { console.error(`error: "${one('--max-size')}" is not a valid size in MB`); process.exit(1); }
  const spec = { ...parsed, ref: ref ?? parsed.ref, subdir: sub ?? parsed.subdir };
  spec.key = repoKey(spec.url, spec.ref, spec.subdir, spec.pr);
  console.error(`Opening ${spec.display}${spec.ref ? ` @ ${spec.ref}` : ''}${spec.subdir ? ` (folder ${spec.subdir})` : ''}: downloading with git (nothing from it is run)…`);
  let last = '';
  try {
    const r = await fetchRepo(spec, {
      maxBytes: maxMB * 1024 * 1024, maxFileKB: opts.maxFileKB, allowLocal: process.env.CODEMAP_ALLOW_LOCAL_REPOS === '1',
      reuseMs: switches.has('--refresh') || fresh ? 0 : 10 * 60_000,
      onProgress: p => { const line = `  ${p.message}`; if (line !== last && (!p.pct || p.pct % 20 === 0 || p.phase === 'extracting')) { last = line; console.error(line); } },
    });
    console.error(`${r.reused ? 'Using the copy fetched a moment ago' : 'Done'}: ${r.meta.files} code files from ${spec.display} (commit ${r.meta.commit.slice(0, 8)})${r.meta.skipped.symlinks + r.meta.skipped.submodules ? `; ${r.meta.skipped.symlinks} symlinks and ${r.meta.skipped.submodules} submodules were left out` : ''}.`);
    process.env.CODEMAP_REPO_INFO = JSON.stringify({ url: spec.url, ...prNames(spec.display, spec.name, r.meta.pr), ref: spec.ref, subdir: spec.subdir, key: spec.key, commit: r.meta.commit, fetchedAt: r.meta.fetchedAt, pr: r.meta.pr });
    return r.dir;
  } catch (e) { console.error(`error: ${(e as Error).message}`); process.exit(1); }
}
// text from a repository can carry terminal escape codes in names: strip them from everything printed by the question commands
const realLog = console.log;
if (['who-uses', 'blast', 'path', 'dead', 'missing', 'context', 'diff'].includes(positional[0] ?? '')) console.log = (...a: unknown[]) => realLog(...a.map(x => (typeof x === 'string' ? stripControl(x) : x)));

const QUESTIONS = new Set(['who-uses', 'blast', 'path', 'dead', 'missing']);
if (positional[0] === 'run' || positional[0] === 'watch') {
  const project = resolve(one('--dir') ?? '.');
  if (looksLikeLink(project) || looksLikeLink(one('--dir') ?? '')) { console.error('error: this catches errors of YOUR program, so it needs a folder on your computer (never a repository opened by link: nothing from those is run).'); process.exit(1); }
  if (!existsSync(project)) { console.error(`error: ${project} does not exist.`); process.exit(1); }
  const { catchErrors, watchLog } = await import('./catch.js');
  if (positional[0] === 'run') {
    if (!childCmd.length) { console.error('usage: codemap run [--dir D] -- <your command…>   (for example: codemap run -- pytest)'); process.exit(1); }
    process.exit(await catchErrors(project, childCmd));
  }
  if (!positional[1]) { console.error('usage: codemap watch <logfile> [--dir D]'); process.exit(1); }
  await watchLog(project, resolve(positional[1]));
} else if (positional[0] === 'cache') {
  const sub = positional[1] ?? 'list';
  if (sub === 'list') {
    const all = listRepos();
    if (!all.length) console.log(`No downloaded repositories (${cacheRoot()}).`);
    else { console.log(`Downloaded repositories (${cacheRoot()}):`); for (const r of all) console.log(`  ${r.key}  ${stripControl(r.display)}${r.ref ? ` @ ${stripControl(r.ref)}` : ''}  ${(r.sizeBytes / 1048576).toFixed(1)} MB  ${r.fetchedAt.slice(0, 16).replace('T', ' ')}`); console.log(`Total ${(all.reduce((n, r) => n + r.sizeBytes, 0) / 1048576).toFixed(1)} MB. Remove one with: codemap cache rm <key>, all with: codemap cache clear`); }
  } else if (sub === 'clear') { const n = clearRepos(); console.log(`Removed ${n} downloaded ${n === 1 ? 'repository' : 'repositories'}.`); }
  else if (sub === 'rm' && positional[2]) { if (removeRepo(positional[2])) console.log('Removed.'); else { console.error('No downloaded repository has that key (see: codemap cache list).'); process.exit(1); } }
  else { console.error('usage: codemap cache [list|clear|rm <key>]'); process.exit(1); }
  process.exit(0);
} else if (positional[0] === 'diff') {
  const where = one('--dir') ?? '.';
  const asLink = looksLikeLink(where) ? parseRepoLink(where, { allowLocal: process.env.CODEMAP_ALLOW_LOCAL_REPOS === '1' }) : undefined;
  if (looksLikeLink(where) && !(asLink && 'pr' in asLink && asLink.pr)) { console.error('error: diff compares two versions of a project in a local git repository (run it in your clone), or the changes of a pull / merge request link.'); process.exit(1); }
  try {
    let compared: Awaited<ReturnType<typeof compareProject>>;
    if (asLink) {
      const dirOfPr = await resolveDir(where, true);                                  // downloads the request's head and where it branched off (safely, see repo.ts)
      const info = JSON.parse(process.env.CODEMAP_REPO_INFO ?? 'null');
      if (!info?.pr) throw new Error('Could not read the pull request.');
      compared = await compareCommits({ gitDir: join(cacheRoot(), info.key, 'git'), baseCommit: info.pr.baseCommit, headCommit: info.pr.headCommit, subdir: info.subdir, project: dirOfPr, baseLabel: `${info.pr.baseBranch} (where ${info.pr.kind === 'pull' ? 'PR #' : 'MR !'}${info.pr.number} started)`, headLabel: `${info.pr.kind === 'pull' ? 'PR #' : 'MR !'}${info.pr.number}`, analysis: opts, onProgress: m => console.error(`  ${m}`) });
    } else compared = await compareProject({ project: where, base: positional[1], head: one('--head'), analysis: opts, onProgress: m => console.error(`  ${m}`) });
    const { result, meta } = compared;
    const m = { base: meta.baseRef, head: meta.head };
    if (switches.has('--json')) console.log(JSON.stringify({ base: meta.baseRef, baseCommit: meta.baseCommit, head: meta.head, ...result }, null, 2));
    else console.log(switches.has('--markdown') ? renderMarkdown(result, m) : renderText(result, m));
    process.exit(switches.has('--fail-on-broken') && result.broken.introduced.length ? 3 : 0);
  } catch (e) { console.error(`error: ${(e as Error).message}`); process.exit(e instanceof NotARepoError ? 2 : 1); }
} else if (positional[0] === 'mcp') {
  await runMcp(await resolveDir(one('--dir') ?? dir, false), opts);                  // (stays running: the AI assistant talks to it over stdin/stdout)
} else if (positional[0] === 'context') {
  const budget = one('--budget') === undefined ? 1500 : Number(one('--budget'));
  if (!Number.isInteger(budget) || budget < 150 || budget > 50_000) { console.error(`error: "${one('--budget')}" is not a valid budget (a whole number of tokens, 150 to 50000)`); process.exit(1); }
  const root = resolve(await resolveDir(one('--dir') ?? positional[1] ?? '.', false));
  const g = await analyze(root, opts);
  const ctx = buildContext(g, budget);
  const target = one('--write') ?? one('--check');
  if (!target) { console.log(ctx.text.trimEnd()); process.exit(0); }
  const file = resolve(root, target);
  const existing = existsSync(file) ? readFileSync(file, 'utf8') : undefined;
  if (one('--check')) {
    const cur = existing === undefined ? undefined : currentBlock(existing);
    if (cur !== undefined && isCurrent(g, cur, one('--budget') === undefined ? undefined : budget)) { console.log(`${target}: the project map is up to date.`); process.exit(0); }
    console.error(`${target}: ${cur === undefined ? 'no CodeMap project map in it yet' : 'the project map is out of date'}. Run: codemap context --write ${target}`);
    process.exit(3);
  }
  const next = withBlock(existing, ctx.text);
  if (existing === next) console.log(`${target}: already up to date (${ctx.tokens} tokens).`);
  else { writeFileSync(file, next); console.log(`${target}: ${existing === undefined ? 'created' : 'updated'} the project map (${ctx.tokens} tokens${ctx.level ? `, trimmed to fit the ${budget}-token budget` : ''}). Only the part between the CodeMap markers is ever replaced.`); }
  process.exit(0);
} else if (QUESTIONS.has(positional[0] ?? '')) {
  await runQuestion(positional[0], positional.slice(1));
} else if (analyzeMode) {
  const out = one('-o') ?? 'graph.json';
  const t0 = Date.now();
  const g = await analyze(await resolveDir(dir, false), opts);
  const ms = Date.now() - t0;
  mkdirSync(dirname(resolve(out)), { recursive: true });                    // -o some/new/folder/graph.json just works
  writeFileSync(out, JSON.stringify(g, null, 1));
  const c = (k: string) => g.nodes.filter(n => n.kind === k).length;
  console.log(`${out}: ${c('dir')} dirs, ${c('file')} files, ${c('symbol')} symbols, ${c('external')} externals, ${g.edges.length} edges`);
  const st = g.stats!;
  console.log(`  ${st.parsed} files parsed in ${(ms / 1000).toFixed(1)}s · skipped: ${st.skippedByGitignore} by .gitignore, ${st.skippedByPatterns} by ignore patterns, ${st.skippedTooBigOrMinified} too big/minified`);
} else {
  const portArg = one('-p', '--port');
  const wanted = portArg === undefined ? 4173 : Number(portArg);
  if (!Number.isInteger(wanted) || wanted < 0 || wanted > 65535) { console.error(`error: "${portArg}" is not a valid port`); process.exit(1); }
  try {
    // an explicit port is respected exactly; the default quietly moves on if 4173 is busy
    const shown = await resolveDir(dir, true);                                       // a repo link is downloaded first
    const { port } = portArg === undefined ? await serveWithFallback(shown, wanted, opts) : await serveWithFallback(shown, wanted, opts, true, 1);
    const url = `http://localhost:${port}`;
    console.log(`CodeMap → ${url}   (reading ${resolve(dir)})\nPress Ctrl+C to stop.`);
    if (!switches.has('--no-open') && !process.env.CODEMAP_NO_OPEN) openBrowser(url);
  } catch (e) { console.error(`error: ${(e as Error).message}`); process.exit(1); }
}

// ───────────────────────────── questions ─────────────────────────────

async function runQuestion(cmd: string, things: string[]): Promise<never> {
  const json = switches.has('--json');
  const need = cmd === 'path' ? 2 : cmd === 'dead' || cmd === 'missing' ? 0 : 1;
  if (things.length !== need) { console.error(`error: ${cmd} needs ${need === 2 ? 'two things (from and to)' : need === 0 ? 'no extra words' : 'one thing'}\n\n${USAGE}`); process.exit(1); }
  const depthArg = one('--depth');
  const depth = depthArg === undefined ? 10 : Number(depthArg);
  if (!Number.isInteger(depth) || depth < 1) { console.error(`error: "${depthArg}" is not a valid depth`); process.exit(1); }

  const g = await analyze(await resolveDir(one('--dir') ?? '.', false), opts);
  const ix = buildIndex(g);
  const pick = (text: string): GNode => {
    const m = find(ix, text);
    if (m.length === 1) return m[0];
    if (json) console.log(JSON.stringify({ error: m.length ? 'ambiguous' : 'not found', query: text, candidates: m.map(n => ({ id: n.id, name: n.name, kind: n.symKind ?? n.kind, path: n.path, line: n.line })) }, null, 2));
    else if (!m.length) console.error(`nothing matches "${text}". Try a symbol name, a file name, or "path#name".`);
    else console.error(`"${text}" matches ${m.length} things. Say which one, for example "${m[0].id.replace(/^(sym|file):/, '')}":\n${m.map(n => `  ${n.id.replace(/^(sym|file):/, '')}   ${describe(n)}`).join('\n')}`);
    process.exit(m.length ? 2 : 1);
  };
  const where = (id: string) => { const n = ix.byId.get(id); return n?.path ? `${n.path}${n.line ? `:${n.line}` : ''}` : id; };
  const tag = (c: string) => (c === 'heuristic' ? '  [best guess]' : '');
  const ref = (n: GNode) => ({ id: n.id, name: n.name, kind: n.symKind ?? n.kind, path: n.path, line: n.line });

  if (cmd === 'missing') {
    const m = missingThings(ix);
    if (json) console.log(JSON.stringify(m, null, 2));
    else {
      const dym = (s?: string) => (s ? ` Did you mean ${s}?` : '');
      const out = ['Things that are used but are not there:'];
      out.push(`\n  An import of a name its file does not define (${m.names.length}):`, ...m.names.map(x => `    ${x.path}:${x.line}  imports ${x.name} from ${x.spec}, but ${x.target ?? 'that package'} never mentions it.${dym(x.suggest)}`));
      out.push(`\n  An import of a file that does not exist (${m.files.length}):`, ...m.files.map(x => `    ${x.path}:${x.line}  imports ${x.spec}`));
      out.push(`\n  A call to a method the class does not have (${m.methods.length}):`, ...m.methods.map(x => `    ${x.path}:${x.line}  ${x.owner} has no method ${x.name}.${dym(x.suggest)}`));
      out.push(`\n  A call to something a project package does not have (${m.members.length}), Go:`, ...m.members.map(x => `    ${x.path}:${x.line}  package ${x.owner} has no ${x.name}.${dym(x.suggest)}`));
      out.push('\n(Only what CodeMap can prove is listed: a name or method counts only when it appears nowhere in the files it should come from, and classes that inherit from outside the project are skipped. A generated file that is not committed, or a path alias from a config file, can still show up: check before you fix.)');
      console.log(out.join('\n'));
    }
    process.exit(missingCount(m) ? 3 : 0);               // like a linter: non-zero when it found something, so CI can use it
  }
  if (cmd === 'dead') {
    const d = deadCode(ix);
    if (json) console.log(JSON.stringify(d, null, 2));
    else {
      const at = (x: { path?: string; line?: number }) => (x.path ?? '') + (x.line ? ':' + x.line : '');
      const out = [`Nothing seems to use these (tests and entry points like main/index are left out: ${d.skipped.tests} test files, ${d.skipped.entryFiles} entry files):`];
      out.push(`\n  Files nothing imports (${d.files.length}):`, ...d.files.map(x => `    ${at(x)}`));
      out.push(`\n  Functions, classes and types nothing references (${d.symbols.length}):`, ...d.symbols.map(x => `    ${x.name.padEnd(28)} ${x.kind.padEnd(10)} ${at(x)}`));
      out.push(`\n  Endpoints no file in this project calls (${d.endpoints.length}):`, ...d.endpoints.map(x => `    ${x.name}`));
      out.push('\n(CodeMap sees direct references only. Dynamic use, reflection, interfaces, and callers outside this project stay invisible, so treat this as a list to check, not to delete.)');
      console.log(out.join('\n'));
    }
  } else if (cmd === 'who-uses') {
    const t = pick(things[0]);
    const users = whoUses(ix, t.id);
    if (json) console.log(JSON.stringify({ target: ref(t), users }, null, 2));
    else if (!users.length) console.log(`Nothing references ${describe(t)}.\n(CodeMap sees direct references only; dynamic use, reflection and calls through interfaces are invisible to it.)`);
    else console.log(`${describe(t)} is used in ${users.length} place${users.length === 1 ? '' : 's'}:\n${users.map(u => `  ${u.name.padEnd(28)} ${(u.path ?? '') + (u.line ? ':' + u.line : '')}${u.kind === 'imports' ? '  (imports the file)' : ''}${tag(u.confidence)}`).join('\n')}`);
  } else if (cmd === 'blast') {
    const t = pick(things[0]);
    const b = blastRadius(ix, t.id, depth);
    if (json) console.log(JSON.stringify({ ...b, target: ref(t) }, null, 2));
    else if (!b.layers.length) console.log(`If you change ${describe(t)}: nothing else depends on it (as far as CodeMap can see).`);
    else {
      const out = [`If you change ${describe(t)}, this is what depends on it:`];
      for (const [i, layer] of b.layers.entries())
        out.push(`  ${i === 0 ? 'directly' : `${i + 1} steps away`} (${layer.length}):`, ...layer.map(a => `    ${a.name.padEnd(26)} ${(a.path ?? '') + (a.line ? ':' + a.line : '')}${i > 0 ? `   via ${a.via}` : ''}${tag(a.confidence)}`));
      out.push(`  files affected: ${b.files.length}  (${b.files.join(', ')})`);
      if (b.endpoints.length) out.push(`  endpoints affected: ${b.endpoints.map(e => e.name).join(', ')}`, `  files that call them: ${b.clients.length ? b.clients.join(', ') : 'none found'}`);
      if (b.truncated) out.push(`  (stopped after ${depth} steps; use --depth to look further)`);
      console.log(out.join('\n'));
    }
  } else {
    const a = pick(things[0]), z = pick(things[1]);
    const r = pathBetween(ix, a.id, z.id);
    const render = (steps: typeof r.steps) => steps.map(s => `  ${(ix.byId.get(s.from)?.name ?? s.from)} ${s.kind === 'imports' ? 'imports' : 'uses'} ${(ix.byId.get(s.to)?.name ?? s.to)}   at ${where(s.from).split(':')[0]}${s.line ? ':' + s.line : ''}${tag(s.confidence)}`).join('\n');
    if (json) console.log(JSON.stringify({ from: ref(a), to: ref(z), found: r.found, steps: r.steps, reverse: r.reverse ?? null }, null, 2));
    else if (r.found) console.log(`${describe(a)} reaches ${describe(z)} in ${r.steps.length} step${r.steps.length === 1 ? '' : 's'}:\n${render(r.steps)}`);
    else console.log(`There is no path from ${describe(a)} to ${describe(z)}.${r.reverse ? `\nBut it goes the other way: ${describe(z)} reaches ${describe(a)} in ${r.reverse.length} step${r.reverse.length === 1 ? '' : 's'}:\n${render(r.reverse)}` : ''}`);
  }
  process.exit(0);
}
