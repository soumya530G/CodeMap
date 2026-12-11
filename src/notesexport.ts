import { existsSync, lstatSync, mkdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { notesToMarkdown } from './shared/markdown.js';
import type { SavedNotes } from './state.js';

/** Windows will not make files with these names, whatever the extension. */
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/** A page title as a safe file name: letters, digits and dashes only, never empty, never a name Windows refuses. */
export function fileSlug(title: string): string {
  let s = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  if (!s) s = 'notes';
  if (RESERVED.test(s)) s += '-notes';
  return s;
}

export class ExportError extends Error {}

/** Make `dir` (inside the project) a real folder, refusing links that lead somewhere else. */
function ensureInside(root: string, dir: string): boolean {
  let created = false;
  const parts = relative(root, dir).split(sep).filter(Boolean);
  let cur = root;
  for (const p of parts) {
    cur = join(cur, p);
    if (existsSync(cur)) {
      if (lstatSync(cur).isSymbolicLink() || !lstatSync(cur).isDirectory())
        throw new ExportError(`${relative(root, cur)} is not a plain folder, so I will not write into it.`);
    } else {
      mkdirSync(cur);
      created = true;
    }
  }
  const real = realpathSync(dir);
  const rr = realpathSync(root);
  if (real !== rr && !real.startsWith(rr + sep)) throw new ExportError('That folder is outside the project.');
  return created;
}

/**
 * Write notes into <project>/.codemap/notes/ as Markdown: one page as <title>.md, or all of them together as all-notes.md.
 * Only that folder is ever written, with names built here (never taken from the request). The first time, .codemap gets a
 * .gitignore holding `*`, so the notes do not show up in git unless you delete that file.
 */
export function exportNotes(projectDir: string, notes: SavedNotes, pageId?: string): { path: string; abs: string } {
  const root = resolve(projectDir);
  const pages = pageId ? notes.pages.filter((p) => p.id === pageId) : notes.pages;
  if (!pages.length) throw new ExportError(pageId ? 'That page is not there.' : 'There are no notes to save yet.');
  const base = join(root, '.codemap');
  const dir = join(base, 'notes');
  const fresh = !existsSync(base);
  ensureInside(root, dir);
  if (fresh) writeFileSync(join(base, '.gitignore'), '*\n');
  const name = pageId ? `${fileSlug(pages[0].title)}.md` : 'all-notes.md';
  const abs = join(dir, name);
  if (existsSync(abs) && lstatSync(abs).isSymbolicLink())
    throw new ExportError(`${name} is a link, so I will not overwrite it.`);
  const tmp = `${abs}.tmp`;
  writeFileSync(tmp, notesToMarkdown(pages));
  renameSync(tmp, abs);
  return { path: relative(root, abs).split(sep).join('/'), abs };
}
