import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { index, setColorMode, type ColorMode, type Graph } from './data';
import { TreeView, type Reveal } from './TreeView';
import { RelationsView, type Focus } from './RelationsView';
import { ApiView } from './ApiView';
import { SearchBox } from './SearchBox';
import { FilterPanel } from './FilterPanel';
import { StartPanel } from './StartPanel';
import { Toast, type ToastMsg } from './Toast';
import { buildProgress, exploredCount, newlyCompleted } from './progress';
import { summarize } from './overview';
import { ColorModeContext } from './colormode';
import { getGlobal, getProject, initState, setGlobal, setProject } from './state';
import { FiltersContext, loadFilters, saveFilters, type Filters } from './filters';
import type { Hit } from './search';
import { toPng } from 'html-to-image';

type Tab = 'tree' | 'relations' | 'api';

/** Waits for the saved state (so the first paint already has your colour mode, filters, progress...) and then shows the app. */
export function App() {
  const [ready, setReady] = useState(false);
  useEffect(() => { void initState().then(() => setReady(true)); }, []);
  return ready ? <AppInner /> : <div className="msg boot"><span className="big">🔍</span><b>Reading your project…</b></div>;
}

function AppInner() {
  const [graph, setGraph] = useState<Graph>();
  const [colorMode, setMode] = useState<ColorMode>(() => getGlobal('colorMode') ?? 'type');
  setColorMode(colorMode);
  const [err, setErr] = useState<string>();
  const q = new URLSearchParams(location.search);
  const initialFile = q.get('file');
  const [tab, setTab] = useState<Tab>((q.get('tab') as Tab | null) ?? (initialFile ? 'relations' : 'tree'));
  const [focus, setFocus] = useState<Focus | undefined>(initialFile ? { id: initialFile, nonce: 0 } : undefined);
  const [reveal, setReveal] = useState<Reveal>();
  const [apiHl, setApiHl] = useState<Reveal>();
  const [filters, setFiltersState] = useState<Filters>(loadFilters);
  const setFilters = (f: Filters) => { setFiltersState(f); saveFilters(f); };

  const load = () =>
    fetch('/graph.json')
      .then(async r => {
        const j = await r.json().catch(() => ({ error: `server returned non-JSON (HTTP ${r.status})` }));
        if (j.error) throw new Error(j.error);
        setErr(undefined); setGraph(j);
      })
      .catch(e => setErr(String(e.message ?? e)));
  useEffect(() => { load(); }, []);
  const idx = useMemo(() => (graph ? index(graph) : undefined), [graph]);

  const [density, setDensity] = useState<'cozy' | 'compact'>(() => getGlobal('density') ?? 'cozy');
  useEffect(() => { document.documentElement.dataset.density = density; if (getGlobal('density') !== density) setGlobal({ density }); }, [density]);
  // "Start here": shown on a first visit to a project (not when a link already points somewhere), remembered per project
  const deepLinked = !!(q.get('file') || q.get('tab'));
  const [startOpen, setStartOpen] = useState<boolean>();
  // "Explored" progress: which code files you've opened, remembered per project
  const [explored, setExplored] = useState<Set<string>>(new Set());
  const [toast, setToast] = useState<ToastMsg>();
  const celebrated = useRef<Set<string>>(new Set());
  const exploredRef = useRef(explored); exploredRef.current = explored;
  useEffect(() => { document.title = graph ? `codemap · ${graph.root}` : 'codemap'; }, [graph?.root]); // eslint-disable-line react-hooks/exhaustive-deps
  const [busy, setBusy] = useState(false);
  /** Save what's currently on screen (tree / relations / api) as a PNG. */
  const exportPng = async () => {
    const el = document.querySelector<HTMLElement>('main .tree, main .flow');
    if (!el) return;
    setBusy(true);
    try {
      const dark = matchMedia('(prefers-color-scheme: dark)').matches;
      const url = await toPng(el, {
        pixelRatio: 2, backgroundColor: dark ? '#0b1020' : '#f8fafc',
        filter: n => !(n instanceof HTMLElement && (n.classList.contains('react-flow__controls') || n.classList.contains('hint') || n.classList.contains('count'))),
      });
      const a = document.createElement('a');
      a.href = url; a.download = `codemap-${graph?.root ?? 'project'}-${tab}.png`; a.click();
    } catch (e) { setErr(`PNG export failed: ${e instanceof Error ? e.message : e}`); }
    finally { setBusy(false); }
  };

  useEffect(() => {
    if (!graph || startOpen !== undefined) return;
    let dismissed = false;
    dismissed = getProject('startDismissed') === true;
    setStartOpen(!deepLinked && !dismissed);
  }, [graph]); // eslint-disable-line react-hooks/exhaustive-deps
  const overview = useMemo(() => (idx ? summarize(idx) : undefined), [idx]);
  const progress = useMemo(() => (idx ? buildProgress(idx) : undefined), [idx]);
  const readList = (key: 'explored' | 'celebrated') => new Set<string>(getProject(key) ?? []);
  const writeList = (key: 'explored' | 'celebrated', s: Set<string>) => setProject({ [key]: [...s] });
  useEffect(() => {                                    // load what you'd explored before, once the project is known
    if (!graph) return;
    setExplored(readList('explored')); celebrated.current = readList('celebrated');
  }, [graph?.root]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Called whenever a file's box opens. Counts it, remembers it, and celebrates a folder you just finished. */
  const markExplored = useCallback((fileId: string) => {
    if (!graph || !progress) return;
    const f = idx?.byId.get(fileId);
    if (!f?.lang || exploredRef.current.has(fileId)) return;               // only code files count, once
    const next = new Set(exploredRef.current).add(fileId);
    exploredRef.current = next; setExplored(next); writeList('explored', next);
    const done = newlyCompleted(progress, next, celebrated.current);
    if (done.length) {
      for (const d of done) celebrated.current.add(d);
      writeList('celebrated', celebrated.current);
      const top = done[0];                                                  // deepest first: that's the one you just finished
      const wholeProject = done.includes('dir:.');
      setToast({ id: Date.now(), big: wholeProject,
        text: wholeProject ? `🏆 You've explored the whole of ${graph.root}!` : `🎉 You've explored every file in ${top.replace(/^dir:/, '')}/` });
    }
  }, [graph, progress, idx]);
  const resetProgress = () => {
    if (!graph) return;
    const empty = new Set<string>(); exploredRef.current = empty; setExplored(empty); celebrated.current = new Set();
    writeList('explored', empty); writeList('celebrated', empty);
  };
  const doneCount = progress ? exploredCount(progress, explored) : 0;
  const closeStart = () => { setStartOpen(false); setProject({ startDismissed: true }); };
  const showStart = () => { setTab('tree'); setStartOpen(true); };

  const openFile = (id: string, sym?: string) => { setFocus({ id, sym, nonce: Date.now() }); setTab('relations'); };

  const onPick = (h: Hit) => {
    const n = idx!.byId.get(h.id)!;
    if (h.kind === 'file') openFile(h.id);
    else if (h.kind === 'symbol') openFile(`file:${n.path}`, n.name);
    else if (h.kind === 'dir') { setFilters({ ...filters, hideLangs: [], treeText: '' }); setReveal({ id: h.id, nonce: Date.now() }); setTab('tree'); }
    else { setFilters({ ...filters, hideMethods: [], showUnmatched: true, showExternalApi: true, apiText: '' }); setApiHl({ id: h.id, nonce: Date.now() }); setTab('api'); }
  };

  return (
    <ColorModeContext.Provider value={colorMode}>
    <FiltersContext.Provider value={filters}>
      <div className="app">
        <header>
          <h1><span className="logo">🗺️</span> codemap</h1>
          {idx && <SearchBox idx={idx} onPick={onPick} />}
          {progress && progress.total > 0 && (
            <button className="prog" onClick={showStart} title={`${graph?.root}\n🌱 You've opened ${doneCount} of ${progress.total} code files. Click for details.${graph?.stats ? `\n\n${graph.stats.parsed} of ${graph.stats.files} files read · skipped: ${graph.stats.skippedByGitignore} by .gitignore, ${graph.stats.skippedByPatterns} by ignore patterns, ${graph.stats.skippedTooBigOrMinified} too big or minified` : ''}`}>
              <span className="pname">{graph?.root}</span>
              <span className="bar"><i style={{ width: `${(100 * doneCount) / progress.total}%` }} /></span>
              <span className="num">{doneCount} / {progress.total}</span>
            </button>
          )}
          <nav>
            {idx && <button onClick={showStart} title="Start here: a friendly tour of this project" aria-label="Start here">🏠</button>}
            <button className={`tab-tree ${tab === 'tree' ? 'on' : ''}`} onClick={() => setTab('tree')} title="Your project's folders and files">🌳 Tree</button>
            <button className={`tab-relations ${tab === 'relations' ? 'on' : ''}`} onClick={() => setTab('relations')} title="How files use each other">🔗 Relations</button>
            <button className={`tab-api ${tab === 'api' ? 'on' : ''}`} onClick={() => setTab('api')} title="Who calls which server endpoint">🌐 API</button>
            <span className="sep" />
            {idx && <FilterPanel tab={tab} idx={idx} set={setFilters} />}
            <button className="colour-btn" data-mode={colorMode} aria-label="Colours"
              onClick={() => { const m = colorMode === 'type' ? 'file' : 'type'; setGlobal({ colorMode: m }); setMode(m); }}
              title={`Colours: ${colorMode === 'type' ? 'one colour for each kind of file (Python, Go, ...)' : 'a different colour for every file'}.\nClick for ${colorMode === 'type' ? 'a different colour for every file' : 'one colour for each kind of file'}.`}>🎨</button>
            <button className="density-btn" data-density={density} onClick={() => setDensity(d => (d === 'cozy' ? 'compact' : 'cozy'))}
              title="Cozy: bigger and friendlier. Compact: small text, more on screen.">{density === 'cozy' ? '▦ Cozy' : '▤ Compact'}</button>
            <button onClick={exportPng} disabled={busy || !idx} title="Save what you see as a picture">{busy ? '…' : '📷'}</button>
            <button onClick={load} title="Read the project again (picks up your latest edits)">↻</button>
          </nav>
        </header>
        <main>
          {err && <div className="msg"><span className="big">😕</span>{err.startsWith('PNG') ? err : <><b>Couldn't read your project.</b><br />{err}<br />Is the codemap server still running in your terminal? If so, try ↻ again.</>}</div>}
          {!idx && !err && <div className="msg boot"><span className="big">🔍</span><b>Reading your project…</b><br />Big projects can take a little while the first time.</div>}
          {idx && tab === 'tree' && <TreeView idx={idx} onOpenFile={id => openFile(id)} reveal={reveal} explored={explored} progress={progress} />}
          {idx && overview && tab === 'tree' && startOpen && (
            <StartPanel o={overview} onClose={closeStart} explored={doneCount} total={progress?.total ?? 0} onReset={resetProgress}
              onOpenFile={id => { closeStart(); openFile(id); }} onApi={() => { closeStart(); setTab('api'); }} />
          )}
          {idx && tab === 'api' && <ApiView idx={idx} onOpenFile={id => openFile(id)} highlight={apiHl} />}
          {idx && tab === 'relations' && <RelationsView idx={idx} focus={focus} onStart={showStart} onExplore={markExplored} />}
        </main>
        {toast && <Toast msg={toast} onDone={() => setToast(undefined)} />}
      </div>
    </FiltersContext.Provider>
    </ColorModeContext.Provider>
  );
}
