#!/usr/bin/env -S npx tsx
import { writeFileSync } from 'node:fs';
import { analyze } from './analyzer/analyze.js';
import { serve } from './serve.js';

const args = process.argv.slice(2);
const flag = (f: string) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };
const all = (f: string) => args.flatMap((a, i) => (a === f ? [args[i + 1]] : []));
const opts = { patterns: all('--ignore'), respectGitignore: args.includes('--no-gitignore') ? false : undefined, maxFileKB: flag('--max-file-kb') ? Number(flag('--max-file-kb')) : undefined };
const positional = args.filter((a, i) => !a.startsWith('-') && !(i > 0 && args[i - 1].startsWith('-') && !args[i - 1].startsWith('--no-')));
const [cmd, dir] = positional;

if (cmd === 'serve' && dir) {
  await serve(dir, Number(flag('-p') ?? 4173), opts).catch(e => { console.error(`error: ${e.message}`); process.exit(1); });
} else if (cmd === 'analyze' && dir) {
  const out = flag('-o') ?? 'graph.json';
  const t0 = Date.now();
  const g = await analyze(dir, opts);
  const ms = Date.now() - t0;
  writeFileSync(out, JSON.stringify(g, null, 1));
  const c = (k: string) => g.nodes.filter(n => n.kind === k).length;
  console.log(`${out}: ${c('dir')} dirs, ${c('file')} files, ${c('symbol')} symbols, ${c('external')} externals, ${g.edges.length} edges`);
  const st = g.stats!;
  console.log(`  ${st.parsed} files parsed in ${(ms / 1000).toFixed(1)}s · skipped: ${st.skippedByGitignore} by .gitignore, ${st.skippedByPatterns} by ignore patterns, ${st.skippedTooBigOrMinified} too big/minified`);
} else {
  console.error('usage:\n  codemap serve <project-dir> [-p 4173]   open the visualizer\n  codemap analyze <project-dir> [-o graph.json]\n  options: --ignore <gitignore-style pattern> (repeatable) · --no-gitignore · --max-file-kb <n>\n  or put them in <project-dir>/codemap.config.json');
  process.exit(1);
}
