import { createContext, useContext, useRef, useState } from 'react';
import type { CodeInfo } from './CodeDrawer';
import { getProject, setProject } from './state';

/**
 * The files open in the code panel. They live up in the app (not in each view), so switching between Relations and API keeps them,
 * and they are remembered per project. `setCode` keeps its old meaning for the views: a plain click replaces the active tab,
 * and `setCode(undefined)` closes the panel. New tabs are only added through the ＋ (`addTab`).
 */
export interface CodeTabsApi {
  tabs: CodeInfo[];
  active: number;
  code?: CodeInfo; // the active tab
  max: number; // 3 files, or 2 while Notes is open
  setCode: (info: CodeInfo | undefined) => void;
  activate: (i: number) => void;
  closeTab: (i: number) => void;
  addTab: (info: CodeInfo) => boolean; // false: at the limit
  showOnMap: (fileId: string) => void;
}

export const keyOf = (i: Pick<CodeInfo, 'fileId' | 'symbolId'>) => `${i.fileId}|${i.symbolId ?? ''}`;
export const MAX_TABS = 3;
export const MAX_TABS_WITH_NOTES = 2;

const none: CodeTabsApi = {
  tabs: [],
  active: 0,
  max: MAX_TABS,
  setCode: () => {},
  activate: () => {},
  closeTab: () => {},
  addTab: () => false,
  showOnMap: () => {},
};
const Ctx = createContext<CodeTabsApi>(none);
export const CodeTabsContext = Ctx;
export const useCodeTabs = () => useContext(Ctx);

export function useCodeTabsState(
  exists: (fileId: string) => boolean,
  notesOpen: boolean,
  showOnMap: (fileId: string) => void,
): CodeTabsApi {
  const [st, setSt] = useState<{ tabs: CodeInfo[]; active: number }>(() => {
    const saved = getProject('codeTabs');
    return { tabs: saved?.tabs ?? [], active: saved?.active ?? 0 };
  });
  const ref = useRef(st);
  ref.current = st;
  const commit = (next: { tabs: CodeInfo[]; active: number }) => {
    ref.current = next;
    setSt(next);
    setProject({
      codeTabs: {
        tabs: next.tabs.map((t) => (t.symbolId ? { fileId: t.fileId, symbolId: t.symbolId } : { fileId: t.fileId })),
        active: next.active,
      },
    });
  };
  // files that are gone (deleted, or a different project state) are not shown; every action works on what is shown
  const live = () => {
    const cur = ref.current;
    const tabs = cur.tabs.filter((t) => exists(t.fileId));
    const at = tabs.indexOf(cur.tabs[cur.active]);
    return { tabs, active: at >= 0 ? at : Math.min(cur.active, Math.max(tabs.length - 1, 0)) };
  };
  const { tabs, active } = live();
  const max = notesOpen ? MAX_TABS_WITH_NOTES : MAX_TABS;

  return {
    tabs,
    active,
    code: tabs[active],
    max,
    setCode: (info) => {
      const cur = live();
      if (!info) return commit({ tabs: [], active: 0 });
      const at = cur.tabs.findIndex((t) => keyOf(t) === keyOf(info));
      if (at >= 0) return commit({ tabs: cur.tabs.map((t, i) => (i === at ? info : t)), active: at });
      if (!cur.tabs.length) return commit({ tabs: [info], active: 0 });
      commit({ tabs: cur.tabs.map((t, k) => (k === cur.active ? info : t)), active: cur.active });
    },
    activate: (i) => commit({ ...live(), active: i }),
    closeTab: (i) => {
      const cur = live();
      const rest = cur.tabs.filter((_, k) => k !== i);
      const next = i < cur.active ? cur.active - 1 : i === cur.active ? Math.min(i, rest.length - 1) : cur.active;
      commit({ tabs: rest, active: Math.max(next, 0) });
    },
    addTab: (info) => {
      const cur = live();
      const at = cur.tabs.findIndex((t) => keyOf(t) === keyOf(info));
      if (at >= 0) {
        commit({ ...cur, active: at });
        return true;
      }
      if (cur.tabs.length >= max) return false;
      commit({ tabs: [...cur.tabs, info], active: cur.tabs.length });
      return true;
    },
    showOnMap,
  };
}
