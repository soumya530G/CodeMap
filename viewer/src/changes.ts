import { createContext } from 'react';
import type { DiffResult } from '../../src/shared/diff.js';

/** What a change touched, as sets the Tree and the boxes can look up (so they can colour themselves). */
export interface ChangeMarks {
  on: boolean;
  files: ReadonlyMap<string, 'added' | 'edited' | 'renamed'>; // file id -> what happened to it
  syms: ReadonlyMap<string, 'added' | 'edited'>; // symbol id -> what happened to it
  folders: ReadonlySet<string>; // folder ids that contain a change
  removed: readonly string[]; // paths of files deleted by the change (the Tree draws them faded)
}
export const NO_CHANGES: ChangeMarks = {
  on: false,
  files: new Map(),
  syms: new Map(),
  folders: new Set(),
  removed: [],
};
export const ChangesContext = createContext<ChangeMarks>(NO_CHANGES);

export interface ChangesMeta {
  project: string;
  baseRef: string;
  baseCommit: string;
  head: string;
  prefix: string;
}
export type ChangesState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; message: string; notRepo?: boolean }
  | { status: 'ready'; meta: ChangesMeta; result: DiffResult };

export function marksOf(result: DiffResult, on: boolean): ChangeMarks {
  const files = new Map<string, 'added' | 'edited' | 'renamed'>(),
    syms = new Map<string, 'added' | 'edited'>(),
    folders = new Set<string>();
  const dirsOf = (p: string) => {
    const s = p.split('/');
    for (let i = 1; i < s.length; i++) folders.add(`dir:${s.slice(0, i).join('/')}`);
    folders.add('dir:.');
  };
  for (const p of result.files.added) {
    files.set(`file:${p}`, 'added');
    dirsOf(p);
  }
  for (const p of result.files.changed) {
    files.set(`file:${p}`, 'edited');
    dirsOf(p);
  }
  for (const p of result.files.removed) dirsOf(p);
  for (const r of result.files.renamed) {
    files.set(`file:${r.to}`, 'renamed');
    dirsOf(r.to);
  }
  for (const s of result.symbols.added) syms.set(s.id, 'added');
  for (const s of result.symbols.changed) syms.set(s.id, 'edited');
  return { on, files, syms, folders, removed: result.files.removed };
}
