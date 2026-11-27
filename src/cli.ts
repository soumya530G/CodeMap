#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { analyze } from './analyzer/analyze.js';
import { openBrowser, serveWithFallback } from './launch.js';
import { blastRadius, buildIndex, deadCode, missingCount, missingThings, describe, find, pathBetween, whoUses, type QueryIndex } from './shared/query.js';
import type { GNode } from './analyzer/types.js';

const USAGE = `CodeMap: explore how a codebase fits together, in your browser.

usage:
  codemap [dir]                 open the visualizer for dir (default: the current folder)
  codemap analyze [dir] [-o graph.json]    just write the graph, no UI

questions (answers from the code itself; add --json for scripts and AI agents):
  codemap who-uses <thing>      who references it (functions, files), with lines
  codemap blast <thing>         if you change it, what breaks: callers of callers, files, endpoints
  codemap path <a> <b>          how a reaches b (shortest chain of calls / imports)
  codemap missing               things used but not there: imports of names or files that do not exist, calls to methods the class does not have
  codemap dead                  what nothing seems to use: files, functions/classes, endpoints (no <thing> needed)
    <thing> is a symbol name, a file path or name, path#name, or an endpoint like "GET /users".
    Use --dir <folder> for another project (default: the current folder) and --depth <n> to limit blast.

options:
  -p, --port <n>                port to listen on (default 4173; if busy, the next free one)
  --no-open                     don't open the browser automatically
  --ignore <pattern>            extra .gitignore-style pattern to skip (repeatable)
  --no-gitignore                don't read .gitignore files
  --max-file-kb <n>             skip files bigger than this (default 1000)
  -h, --help                    this help

Settings can also live in <dir>/codemap.config.json.`;

const VALUE_FLAGS = new Set(['-o', '-p', '--port', '--ignore', '--max-file-kb', '--dir', '--depth']);
const args = process.argv.slice(2);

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
const dir = (analyzeMode || positional[0] === 'serve' ? positional[1] : positional[0]) ?? '.';
const opts = {
  patterns: values.get('--ignore') ?? [],
  respectGitignore: switches.has('--no-gitignore') ? false : undefined,
  maxFileKB: one('--max-file-kb') ? Number(one('--max-file-kb')) : undefined,
};

const QUESTIONS = new Set(['who-uses', 'blast', 'path', 'dead', 'missing']);
if (QUESTIONS.has(positional[0] ?? '')) {
  await runQuestion(positional[0], positional.slice(1));
} else if (analyzeMode) {
  const out = one('-o') ?? 'graph.json';
  const t0 = Date.now();
  const g = await analyze(dir, opts);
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
    const { port } = portArg === undefined ? await serveWithFallback(dir, wanted, opts) : await serveWithFallback(dir, wanted, opts, true, 1);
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

  const g = await analyze(one('--dir') ?? '.', opts);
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
