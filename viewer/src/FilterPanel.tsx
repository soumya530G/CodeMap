import { useContext, useMemo, useState } from 'react';
import { activeCount, FiltersContext, DEFAULT_FILTERS, type Filters } from './filters';
import { LANG_NAMES, type Index } from './data';

type Tab = 'tree' | 'relations' | 'api';
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'ANY'];

const Chip = ({ on, label, onClick, color }: { on: boolean; label: string; onClick: () => void; color?: string }) => (
  <button
    className={`chip ${on ? 'on' : ''}`}
    style={on && color ? { background: color, borderColor: color } : undefined}
    onClick={onClick}
  >
    {label}
  </button>
);

/** Back to defaults for everything in THIS tab's panel (every checkbox and chip); other tabs' filters are kept. */
const TAB_FIELDS: Record<Tab, (keyof Filters)[]> = {
  tree: ['hideLangs', 'treeText', 'showTests'],
  relations: [
    'showInside',
    'showStd',
    'showUsedBy',
    'showSource',
    'showDebug',
    'showLines',
    'groupByFile',
    'showExternal',
    'showSamePkg',
    'showTests',
  ],
  api: ['hideMethods', 'showUnmatched', 'showExternalApi', 'apiText', 'showTests'],
};
function resetTab(f: Filters, tab: Tab): Filters {
  const reset = Object.fromEntries(TAB_FIELDS[tab].map((k) => [k, DEFAULT_FILTERS[k]]));
  return { ...f, ...reset };
}

export function FilterPanel({
  tab,
  idx,
  set,
  density,
  setDensity,
}: {
  tab: Tab;
  idx: Index;
  set: (f: Filters) => void;
  density: 'cozy' | 'compact';
  setDensity: (d: 'cozy' | 'compact') => void;
}) {
  const f = useContext(FiltersContext);
  const [open, setOpen] = useState(false);
  const n = activeCount(f, tab);
  const toggle = (arr: string[], v: string) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);

  const langs = useMemo(() => {
    const c = new Map<string, number>();
    for (const x of idx.g.nodes) if (x.kind === 'file') c.set(x.lang ?? 'other', (c.get(x.lang ?? 'other') ?? 0) + 1);
    return [...c.entries()].sort((a, b) => b[1] - a[1]);
  }, [idx]);

  return (
    <div className="filters">
      <button className={n ? 'on' : ''} title="Add filters" onClick={() => setOpen((o) => !o)}>
        ⚙ Filters{n ? ` (${n})` : ''}
      </button>
      {open && (
        <div className="panel" onMouseLeave={() => setOpen(false)}>
          {tab === 'tree' && (
            <>
              <h4>Show file types</h4>
              <div className="chips">
                {langs.map(([l, c]) => (
                  <Chip
                    key={l}
                    on={!f.hideLangs.includes(l)}
                    label={`${LANG_NAMES[l] ?? l} ${c}`}
                    onClick={() => set({ ...f, hideLangs: toggle(f.hideLangs, l) })}
                  />
                ))}
              </div>
              <h4>Path contains</h4>
              <input
                value={f.treeText}
                placeholder="e.g. internal/ or .test."
                onChange={(e) => set({ ...f, treeText: e.target.value })}
              />
            </>
          )}
          {tab === 'relations' && (
            <>
              <h4>On each box, also show</h4>
              <label className="opt">
                <input
                  type="checkbox"
                  checked={f.showInside}
                  onChange={() => set({ ...f, showInside: !f.showInside })}
                />{' '}
                Defined here <small>(everything the file defines, in file order)</small>
              </label>
              <label className="opt">
                <input
                  type="checkbox"
                  checked={f.showExternal}
                  onChange={() => set({ ...f, showExternal: !f.showExternal })}
                />{' '}
                Packages <small>(libraries a file imports from outside your project, in a folded 📦 list)</small>
              </label>
              <label className="opt">
                <input type="checkbox" checked={f.showStd} onChange={() => set({ ...f, showStd: !f.showStd })} />{' '}
                Built-in libraries <small>(the language's own: os, fmt… shown in that same list)</small>
              </label>
              <label className="opt">
                <input
                  type="checkbox"
                  checked={f.showUsedBy}
                  onChange={() => set({ ...f, showUsedBy: !f.showUsedBy })}
                />{' '}
                Used by <small>(which files use this one)</small>
              </label>
              <label className="opt">
                <input
                  type="checkbox"
                  checked={f.showSource}
                  onChange={() => set({ ...f, showSource: !f.showSource })}
                />{' '}
                Which file each one comes from <small>(otherwise: hover a row)</small>
              </label>
              <label className="opt">
                <input type="checkbox" checked={f.showDebug} onChange={() => set({ ...f, showDebug: !f.showDebug })} />{' '}
                Details for debugging <small>(ⓘ on each box: what CodeMap found in the file)</small>
              </label>
              <label className="opt">
                <input type="checkbox" checked={f.showLines} onChange={() => set({ ...f, showLines: !f.showLines })} />{' '}
                Line numbers <small>("line 184" on rows, and how many lines the file has)</small>
              </label>
              <label className="opt">
                <input
                  type="checkbox"
                  checked={f.groupByFile}
                  onChange={() => set({ ...f, groupByFile: !f.groupByFile })}
                />{' '}
                Group by source file <small>(default: one list, in the order things appear in the file)</small>
              </label>
              <h4>Imports to show in boxes</h4>
              <div className="chips">
                <Chip
                  on={f.showSamePkg}
                  label="same-package (Go)"
                  onClick={() => set({ ...f, showSamePkg: !f.showSamePkg })}
                />
              </div>
            </>
          )}
          {tab === 'api' && (
            <>
              <h4>Methods</h4>
              <div className="chips">
                {METHODS.map((m) => (
                  <Chip
                    key={m}
                    on={!f.hideMethods.includes(m)}
                    label={m}
                    onClick={() => set({ ...f, hideMethods: toggle(f.hideMethods, m) })}
                  />
                ))}
              </div>
              <h4>Endpoints</h4>
              <div className="chips">
                <Chip
                  on={f.showUnmatched}
                  label="no server route found"
                  onClick={() => set({ ...f, showUnmatched: !f.showUnmatched })}
                />
                <Chip
                  on={f.showExternalApi}
                  label="external services"
                  onClick={() => set({ ...f, showExternalApi: !f.showExternalApi })}
                />
              </div>
              <h4>Path contains</h4>
              <input
                value={f.apiText}
                placeholder="e.g. /api/users"
                onChange={(e) => set({ ...f, apiText: e.target.value })}
              />
            </>
          )}
          <h4>Test files</h4>
          <label className="opt">
            <input type="checkbox" checked={f.showTests} onChange={() => set({ ...f, showTests: !f.showTests })} /> Test
            files <small>(hidden by default)</small>
          </label>
          <h4>Text size</h4>
          <div className="chips">
            <Chip on={density === 'cozy'} label="Cozy: bigger" onClick={() => setDensity('cozy')} />
            <Chip on={density === 'compact'} label="Compact: more on screen" onClick={() => setDensity('compact')} />
          </div>
          {n > 0 && (
            <button className="reset" onClick={() => set(resetTab(f, tab))}>
              Reset all
            </button>
          )}
        </div>
      )}
    </div>
  );
}
