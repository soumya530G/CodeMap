import { createContext } from 'react';
import { getProject, setProject } from './state.js';

export interface Filters {
  v?: number; // version of the saved filters (so a changed default can be carried over)
  // tree
  hideLangs: string[]; // language names to hide; 'other' = files that aren't code (json, md, ...)
  treeText: string; // keep only files whose path contains this
  showTests: boolean; // test files in the Tree (off by default: they are not what you read first)
  // relations
  showStd: boolean; // show the built-in libraries group on boxes
  showExternal: boolean; // the 📦 Packages list on boxes: libraries a file imports from outside the project (off by default)
  showSamePkg: boolean; // Go: references to other files of the same package
  // what each box shows besides "uses from other files" (all optional, off by default to keep boxes calm)
  showInside: boolean; // list of everything the file defines
  showUsedBy: boolean; // which files use this one (on by default since filters version 3)
  showSource: boolean; // show which file each row comes from (the hover tooltip always says)
  showDebug: boolean; // the ⓘ button on each box: what CodeMap found in the file (off by default: it is a checking tool, not for everyday use)
  showLines: boolean; // line numbers: "line 184" on rows and the "334 lines" on top of a box (off by default: calmer boxes)
  groupByFile: boolean; // group rows by source file (default off: one flat list, in the order they appear in the file)
  // api
  hideMethods: string[];
  showUnmatched: boolean; // called but no server route found
  showExternalApi: boolean; // calls to other hosts
  apiText: string;
}

export const DEFAULT_FILTERS: Filters = {
  hideLangs: [],
  treeText: '',
  showTests: false,
  showStd: false,
  showExternal: false,
  showSamePkg: true,
  showInside: false,
  showUsedBy: true,
  showSource: false,
  showDebug: false,
  showLines: false,
  groupByFile: false,
  hideMethods: [],
  showUnmatched: true,
  showExternalApi: true,
  apiText: '',
};

export const FiltersContext = createContext<Filters>(DEFAULT_FILTERS);

export function loadFilters(): Filters {
  const saved = getProject('filters') as Partial<Filters> | undefined;
  // filters saved before version 2 remember Packages as "on" (it used to be the default): it is optional now, so start with it off
  // filters saved before version 3 remember "Used by" as off (it used to be the default): it is on now, so start with it on
  const old =
    saved && (saved.v ?? 0) < 3
      ? { ...saved, showUsedBy: true, ...((saved.v ?? 0) < 2 ? { showExternal: false } : {}) }
      : saved;
  return { ...DEFAULT_FILTERS, ...old, v: 3 };
}
export function saveFilters(f: Filters) {
  setProject({ filters: { ...f, v: 3 } as unknown as Record<string, unknown> });
}
export const activeCount = (f: Filters, tab: 'tree' | 'relations' | 'api') =>
  tab === 'tree'
    ? f.hideLangs.length + (f.treeText ? 1 : 0) + (f.showTests ? 1 : 0)
    : tab === 'relations'
      ? [f.showExternal, f.showStd, f.showInside, f.showSource, f.showDebug, f.showLines, f.groupByFile].filter(Boolean)
          .length +
        (f.showSamePkg ? 0 : 1) +
        (f.showUsedBy ? 0 : 1) + // on by default, so turning it off is the change
        (f.showTests ? 1 : 0)
      : f.hideMethods.length +
        (f.showUnmatched ? 0 : 1) +
        (f.showExternalApi ? 0 : 1) +
        (f.apiText ? 1 : 0) +
        (f.showTests ? 1 : 0);
