import { createContext } from 'react';

export interface Filters {
  // tree
  hideLangs: string[];       // language names to hide; 'other' = files that aren't code (json, md, ...)
  treeText: string;          // keep only files whose path contains this
  // relations
  showStd: boolean;          // standard-library imports
  showExternal: boolean;     // third-party packages
  showSamePkg: boolean;      // Go: references to other files of the same package
  // what each box shows besides "uses from other files" (all optional, off by default to keep boxes calm)
  showInside: boolean;       // list of everything the file defines
  showUsedBy: boolean;       // which files use this one
  showSource: boolean;       // show which file each row comes from (the hover tooltip always says)
  groupByFile: boolean;      // group rows by source file (default off: one flat list, in the order they appear in the file)
  // api
  hideMethods: string[];
  showUnmatched: boolean;    // called but no server route found
  showExternalApi: boolean;  // calls to other hosts
  apiText: string;
}

export const DEFAULT_FILTERS: Filters = {
  hideLangs: [], treeText: '', showStd: false, showExternal: true, showSamePkg: true, showInside: false, showUsedBy: false, showSource: false, groupByFile: false,
  hideMethods: [], showUnmatched: true, showExternalApi: true, apiText: '',
};

export const FiltersContext = createContext<Filters>(DEFAULT_FILTERS);

export function loadFilters(): Filters {
  try { return { ...DEFAULT_FILTERS, ...JSON.parse(localStorage.getItem('filters') ?? '{}') }; } catch { return DEFAULT_FILTERS; }
}
export function saveFilters(f: Filters) { try { localStorage.setItem('filters', JSON.stringify(f)); } catch { /* storage unavailable */ } }
export const activeCount = (f: Filters, tab: 'tree' | 'relations' | 'api') =>
  tab === 'tree' ? f.hideLangs.length + (f.treeText ? 1 : 0)
  : tab === 'relations' ? (f.showStd ? 1 : 0) + (f.showExternal ? 0 : 1) + (f.showSamePkg ? 0 : 1)
  : f.hideMethods.length + (f.showUnmatched ? 0 : 1) + (f.showExternalApi ? 0 : 1) + (f.apiText ? 1 : 0);
