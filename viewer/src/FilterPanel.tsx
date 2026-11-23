import { useContext, useMemo, useState } from 'react';
import { activeCount, FiltersContext, DEFAULT_FILTERS, type Filters } from './filters';
import { LANG_NAMES, type Index } from './data';

type Tab = 'tree' | 'relations' | 'api';
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'ANY'];

const Chip = ({ on, label, onClick, color }: { on: boolean; label: string; onClick: () => void; color?: string }) => (
  <button className={`chip ${on ? 'on' : ''}`} style={on && color ? { background: color, borderColor: color } : undefined} onClick={onClick}>{label}</button>
);

/** Back to defaults for THIS tab's filters only; other tabs' filters and the "on each box" display options are kept. */
const TAB_FIELDS: Record<Tab, (keyof Filters)[]> = {
  tree: ['hideLangs', 'treeText'],
  relations: ['showStd', 'showExternal', 'showSamePkg'],
  api: ['hideMethods', 'showUnmatched', 'showExternalApi', 'apiText'],
};
function resetTab(f: Filters, tab: Tab): Filters {
  const reset = Object.fromEntries(TAB_FIELDS[tab].map(k => [k, DEFAULT_FILTERS[k]]));
  return { ...f, ...reset };
}

export function FilterPanel({ tab, idx, set }: { tab: Tab; idx: Index; set: (f: Filters) => void }) {
  const f = useContext(FiltersContext);
  const [open, setOpen] = useState(false);
  const n = activeCount(f, tab);
  const toggle = (arr: string[], v: string) => (arr.includes(v) ? arr.filter(x => x !== v) : [...arr, v]);

  const langs = useMemo(() => {
    const c = new Map<string, number>();
    for (const x of idx.g.nodes) if (x.kind === 'file') c.set(x.lang ?? 'other', (c.get(x.lang ?? 'other') ?? 0) + 1);
    return [...c.entries()].sort((a, b) => b[1] - a[1]);
  }, [idx]);

  return (
    <div className="filters">
      <button className={n ? 'on' : ''} onClick={() => setOpen(o => !o)}>⚙ Filters{n ? ` (${n})` : ''}</button>
      {open && (
        <div className="panel" onMouseLeave={() => setOpen(false)}>
          {tab === 'tree' && <>
            <h4>Show file types</h4>
            <div className="chips">{langs.map(([l, c]) => (
              <Chip key={l} on={!f.hideLangs.includes(l)} label={`${LANG_NAMES[l] ?? l} ${c}`} onClick={() => set({ ...f, hideLangs: toggle(f.hideLangs, l) })} />
            ))}</div>
            <h4>Path contains</h4>
            <input value={f.treeText} placeholder="e.g. internal/ or .test." onChange={e => set({ ...f, treeText: e.target.value })} />
          </>}
          {tab === 'relations' && <>
            <h4>On each box, also show</h4>
            <label className="opt"><input type="checkbox" checked={f.showInside} onChange={() => set({ ...f, showInside: !f.showInside })} /> What's inside <small>(everything the file defines, in file order)</small></label>
            <label className="opt"><input type="checkbox" checked={f.showUsedBy} onChange={() => set({ ...f, showUsedBy: !f.showUsedBy })} /> Used by <small>(which files use this one)</small></label>
            <label className="opt"><input type="checkbox" checked={f.showSource} onChange={() => set({ ...f, showSource: !f.showSource })} /> Which file each one comes from <small>(otherwise: hover a row)</small></label>
            <label className="opt"><input type="checkbox" checked={f.groupByFile} onChange={() => set({ ...f, groupByFile: !f.groupByFile })} /> Group by source file <small>(default: one list, in the order things appear in the file)</small></label>
            <h4>Imports to show in boxes</h4>
            <div className="chips">
              <Chip on={f.showExternal} label="third-party packages" onClick={() => set({ ...f, showExternal: !f.showExternal })} />
              <Chip on={f.showStd} label="built-in libraries (start open)" onClick={() => set({ ...f, showStd: !f.showStd })} />
              <Chip on={f.showSamePkg} label="same-package (Go)" onClick={() => set({ ...f, showSamePkg: !f.showSamePkg })} />
            </div>
          </>}
          {tab === 'api' && <>
            <h4>Methods</h4>
            <div className="chips">{METHODS.map(m => (
              <Chip key={m} on={!f.hideMethods.includes(m)} label={m} onClick={() => set({ ...f, hideMethods: toggle(f.hideMethods, m) })} />
            ))}</div>
            <h4>Endpoints</h4>
            <div className="chips">
              <Chip on={f.showUnmatched} label="no server route found" onClick={() => set({ ...f, showUnmatched: !f.showUnmatched })} />
              <Chip on={f.showExternalApi} label="external services" onClick={() => set({ ...f, showExternalApi: !f.showExternalApi })} />
            </div>
            <h4>Path contains</h4>
            <input value={f.apiText} placeholder="e.g. /api/users" onChange={e => set({ ...f, apiText: e.target.value })} />
          </>}
          {n > 0 && <button className="reset" onClick={() => set(resetTab(f, tab))}>Reset these filters</button>}
        </div>
      )}
    </div>
  );
}
