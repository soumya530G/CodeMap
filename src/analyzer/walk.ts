import { readdirSync, statSync, readFileSync, existsSync } from 'node:fs';
import ignoreLib, { type Ignore } from 'ignore';
import { join, extname } from 'node:path';
import type { Lang } from './types.js';

export const IGNORE_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'out',
  '__pycache__',
  '.venv',
  'venv',
  'env',
  'vendor',
  '.next',
  '.nuxt',
  '.cache',
  '.pytest_cache',
  '.mypy_cache',
  'target',
  'coverage',
  '.idea',
  '.vscode',
  '.codemap', // where CodeMap saves your exported notes
]);

const EXT_LANG: Record<string, Lang> = {
  '.py': 'python',
  '.go': 'go',
  '.js': 'javascript',
  '.jsx': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.ts': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.tsx': 'tsx',
  '.html': 'html',
  '.htm': 'html',
  '.css': 'css',
};

const langMemo = new Map<string, Lang | undefined>(); // asked millions of times for the same few thousand paths
export function langOf(path: string): Lang | undefined {
  if (langMemo.has(path)) return langMemo.get(path);
  const l = path.endsWith('.d.ts') ? undefined : EXT_LANG[extname(path).toLowerCase()];
  if (langMemo.size > 200_000) langMemo.clear();
  langMemo.set(path, l);
  return l;
}

export interface WalkOptions {
  extraIgnore?: string[]; // directory names to skip anywhere (legacy)
  patterns?: string[]; // gitignore-style patterns from config / CLI, relative to the project root
  respectGitignore?: boolean; // default true: honour .gitignore files (root and nested)
}
export interface WalkResult {
  dirs: string[];
  files: string[]; // repo-relative, posix, sorted
  skipped: { gitignore: number; patterns: number }; // how many entries were excluded, for transparency
}

const asIg = (lines: string[]) => ignoreLib().add(lines);

export function walk(root: string, opts: WalkOptions = {}): WalkResult {
  const ignoreNames = new Set([...IGNORE_DIRS, ...(opts.extraIgnore ?? [])]);
  const userIg = opts.patterns?.length ? asIg(opts.patterns) : undefined;
  const useGit = opts.respectGitignore !== false;
  const dirs: string[] = [];
  const files: string[] = [];
  const skipped = { gitignore: 0, patterns: 0 };

  // stack of .gitignore files from the root down to the directory being walked
  const rec = (abs: string, rel: string, stack: { base: string; ig: Ignore }[]) => {
    if (useGit && existsSync(join(abs, '.gitignore'))) {
      try {
        stack = [...stack, { base: rel, ig: asIg(readFileSync(join(abs, '.gitignore'), 'utf8').split(/\r?\n/)) }];
      } catch {
        /* unreadable .gitignore: ignore it */
      }
    }
    const gitIgnored = (entryRel: string, isDir: boolean) =>
      stack.some(({ base, ig }) => {
        const sub = base ? entryRel.slice(base.length + 1) : entryRel;
        return ig.ignores(isDir ? sub + '/' : sub);
      });
    for (const ent of readdirSync(abs, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (ent.isSymbolicLink()) continue;
      const entryRel = rel ? `${rel}/${ent.name}` : ent.name;
      const isDir = ent.isDirectory();
      if (!isDir && !ent.isFile()) continue;
      if (isDir && ignoreNames.has(ent.name)) continue;
      if (userIg?.ignores(isDir ? entryRel + '/' : entryRel)) {
        skipped.patterns++;
        continue;
      }
      if (ent.name !== '.gitignore' && gitIgnored(entryRel, isDir)) {
        skipped.gitignore++;
        continue;
      }
      if (isDir) {
        dirs.push(entryRel);
        rec(join(abs, ent.name), entryRel, stack);
      } else files.push(entryRel);
    }
  };
  rec(root, '', []);
  return { dirs, files, skipped };
}

/** File contents, or undefined if it's too big, minified or generated (parsing those is slow and useless to look at). */
export function readText(root: string, rel: string, maxBytes = 1_000_000): string | undefined {
  const full = join(root, rel);
  if (statSync(full).size > maxBytes) return undefined;
  if (/\.min\.(js|css)$/.test(rel)) return undefined;
  const text = readFileSync(full, 'utf8');
  const lines = text.split('\n').length;
  if (text.length > 20_000 && text.length / lines > 400) return undefined; // average line > 400 chars: bundled/minified
  return text;
}
