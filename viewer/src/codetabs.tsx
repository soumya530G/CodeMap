import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { CodeInfo } from './CodeDrawer';
import { getProject, setProject } from './state';

/**
 * The files open in the code panel. They live up in the app (not in each view), so switching between Relations and API keeps them,
 * (they are not remembered across a reload or a change of tab: the panel only opens when you open it). `setCode` keeps its old meaning for the views: a plain click replaces the active tab,
 * and `setCode(undefined)` closes the panel. New tabs are only added through the ＋ (`addTab`).
 *
 * "Side by side": the active file and one other (the partner) are shown in two columns. Clicking a tab that is not shown makes it the
 * active one and the file that was active becomes its partner. It needs a wide window; on a narrow one the panel shows one file.
 */
export interface CodeTabsApi {
  tabs: CodeInfo[];
  active: number;
  code?: CodeInfo; // the active tab
  max: number; // 3 files, or 2 while Notes is open
  split: boolean; // the switch (remembered)
  canSplit: boolean; // the window is wide enough for two columns
  shown: number[]; // the tabs on screen, left to right (one, or two when side by side)
  setCode: (info: CodeInfo | undefined) => void;
  activate: (i: number) => void;
  closeTab: (i: number) => void;
  addTab: (info: CodeInfo) => boolean; // false: at the limit
  setSplit: (on: boolean) => void;
  showOnMap: (fileId: string) => void;
}

export const keyOf = (i: Pick<CodeInfo, 'fileId' | 'symbolId'>) => `${i.fileId}|${i.symbolId ?? ''}`;
export const MAX_TABS = 3;
export const MAX_TABS_WITH_NOTES = 2;
export const SPLIT_MIN_WIDTH = 1100; // below this the window is too narrow for two code columns

const none: CodeTabsApi = {
  tabs: [],
  active: 0,
  max: MAX_TABS,
  split: false,
  canSplit: false,
  shown: [],
  setCode: () => {},
  activate: () => {},
  closeTab: () => {},
  addTab: () => false,
  setSplit: () => {},
  showOnMap: () => {},
};
const Ctx = createContext<CodeTabsApi>(none);
export const CodeTabsContext = Ctx;
export const useCodeTabs = () => useContext(Ctx);

interface St {
  tabs: CodeInfo[];
  active: number;
  split: boolean;
  partner?: number;
}

/** Which tabs are on screen: just the active one, or the active one and its partner (in tab order) when side by side. */
export function shownTabs(
  len: number,
  active: number,
  split: boolean,
  partner: number | undefined,
  canSplit: boolean,
): number[] {
  if (!len) return [];
  if (!split || !canSplit || len < 2) return [active];
  const p =
    partner !== undefined && partner >= 0 && partner < len && partner !== active
      ? partner
      : active + 1 < len
        ? active + 1
        : active - 1;
  return [active, p].sort((a, b) => a - b);
}

export function useCodeTabsState(
  exists: (fileId: string) => boolean,
  notesOpen: boolean,
  showOnMap: (fileId: string) => void,
): CodeTabsApi {
  const [st, setSt] = useState<St>(() => {
    // the panel never opens by itself: only the Side by side switch is remembered, not the files that were open
    return { tabs: [], active: 0, split: !!getProject('codeTabs')?.split };
  });
  const ref = useRef(st);
  ref.current = st;
  const [canSplit, setCanSplit] = useState(() => typeof window === 'undefined' || window.innerWidth >= SPLIT_MIN_WIDTH);
  useEffect(() => {
    const h = () => setCanSplit(window.innerWidth >= SPLIT_MIN_WIDTH);
    window.addEventListener('resize', h);
    return () => window.removeEventListener('resize', h);
  }, []);
  const commit = (next: St) => {
    ref.current = next;
    setSt(next);
    setProject({
      codeTabs: {
        tabs: [],
        active: 0,
        ...(next.split ? { split: true } : {}),
      },
    });
  };
  // files that are gone (deleted, or a different project state) are not shown; every action works on what is shown
  const live = (): St => {
    const cur = ref.current;
    const tabs = cur.tabs.filter((t) => exists(t.fileId));
    const at = tabs.indexOf(cur.tabs[cur.active]);
    const pt = cur.partner === undefined ? -1 : tabs.indexOf(cur.tabs[cur.partner]);
    return {
      tabs,
      active: at >= 0 ? at : Math.min(cur.active, Math.max(tabs.length - 1, 0)),
      split: cur.split,
      partner: pt >= 0 ? pt : undefined,
    };
  };
  const { tabs, active, split, partner } = live();
  const max = notesOpen ? MAX_TABS_WITH_NOTES : MAX_TABS;
  /** Make tab `i` the active one; when side by side, the file that was active becomes its partner. */
  const focus = (cur: St, i: number): St =>
    cur.split && i !== cur.active ? { ...cur, active: i, partner: cur.active } : { ...cur, active: i };

  return {
    tabs,
    active,
    code: tabs[active],
    max,
    split,
    canSplit,
    shown: shownTabs(tabs.length, active, split, partner, canSplit),
    setCode: (info) => {
      const cur = live();
      if (!info) return commit({ tabs: [], active: 0, split: cur.split });
      const at = cur.tabs.findIndex((t) => keyOf(t) === keyOf(info));
      if (at >= 0) return commit(focus({ ...cur, tabs: cur.tabs.map((t, i) => (i === at ? info : t)) }, at));
      if (!cur.tabs.length) return commit({ tabs: [info], active: 0, split: cur.split });
      commit({ ...cur, tabs: cur.tabs.map((t, k) => (k === cur.active ? info : t)) });
    },
    activate: (i) => commit(focus(live(), i)),
    closeTab: (i) => {
      const cur = live();
      const rest = cur.tabs.filter((_, k) => k !== i);
      const map = (k: number | undefined) => (k === undefined || k === i ? -1 : k > i ? k - 1 : k);
      const np = map(cur.partner);
      let na = map(cur.active);
      if (na < 0) na = np >= 0 ? np : Math.min(i, rest.length - 1); // the file that took the focus when the active one closed
      commit({ tabs: rest, active: Math.max(na, 0), split: cur.split, partner: np >= 0 && np !== na ? np : undefined });
    },
    addTab: (info) => {
      const cur = live();
      const at = cur.tabs.findIndex((t) => keyOf(t) === keyOf(info));
      if (at >= 0) {
        commit(focus(cur, at));
        return true;
      }
      if (cur.tabs.length >= max) return false;
      commit({ ...focus({ ...cur, tabs: [...cur.tabs, info] }, cur.tabs.length) });
      return true;
    },
    setSplit: (on) => {
      const cur = live();
      commit({
        ...cur,
        split: on,
        partner: on
          ? (cur.partner ?? (cur.active + 1 < cur.tabs.length ? cur.active + 1 : cur.active - 1))
          : cur.partner,
      });
    },
    showOnMap,
  };
}
