import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { index, setColorMode, type ColorMode, type Graph } from './data';
import { TreeView, type Reveal } from './TreeView';
import { RelationsView, type CanvasSnap, type Focus, type TypedAsk } from './RelationsView';
import type { AskOption, ImpactAsk } from './ask';
import { ApiView } from './ApiView';
import { SearchBox } from './SearchBox';
import { FilterPanel } from './FilterPanel';
import { StartPanel } from './StartPanel';
import { Toast, type ToastMsg } from './Toast';
import { buildProgress, exploredCount, newlyCompleted } from './progress';
import { summarize } from './overview';
import { ColorModeContext } from './colormode';
import { BackIcon, SyncIcon } from './icons';
import { getGlobal, getProject, initState, setGlobal, setProject } from './state';
import { FiltersContext, loadFilters, saveFilters, type Filters } from './filters';
import type { Hit } from './search';
import { toPng } from 'html-to-image';

type Tab = 'tree' | 'relations' | 'api';
interface View { tab: Tab; focus?: Focus; reveal?: Reveal; apiHl?: Reveal }   // where you are (one step of the back history)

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
  // Back arrow: every move between tabs / files is a step of history. Steps live in the browser's own history too, so the browser's
  // Back button (and Alt+←) do the same thing as the ← in the top bar.
  const nav = useRef({ views: new Map<number, View>(), pos: 0 });
  const [canBack, setCanBack] = useState(false);
  const canvasStore = useRef(new Map<number, CanvasSnap>());     // Relations canvases kept while you look at another tab
  const lastFocus = useRef<Focus | undefined>(focus);              // the file whose canvas you last had open on Relations
  const apply = (v: View) => { if (v.tab === 'relations' && v.focus) lastFocus.current = v.focus; setTab(v.tab); setFocus(v.focus); setReveal(v.reveal); setApiHl(v.apiHl); };
  const go = (next: Partial<View>) => {
    // the Relations tab always means "the canvas you last had", even when the step we are on (say the Tree) was reached before you opened it
    const fill: Partial<View> = next.tab === 'relations' && !('focus' in next) ? { ...next, focus: lastFocus.current ?? focus } : next;
    const cur: View = { tab, focus, reveal, apiHl }, v: View = { ...cur, ...fill };
    if (v.tab === 'relations' && v.focus) lastFocus.current = v.focus;
    if (v.tab === cur.tab && v.focus === cur.focus && v.reveal === cur.reveal && v.apiHl === cur.apiHl) return;   // nowhere new
    nav.current.views.set(nav.current.pos, cur);
    const p = ++nav.current.pos; nav.current.views.set(p, v);
    try { history.pushState({ cm: p }, ''); } catch { /* history unavailable: the ← just stays off */ }
    setCanBack(true); apply(v);
  };
  useEffect(() => {
    nav.current.views.set(0, { tab, focus, reveal, apiHl });
    try { history.replaceState({ cm: 0 }, ''); } catch { /* ignore */ }
    const onPop = (e: PopStateEvent) => {
      const p = (e.state as { cm?: number } | null)?.cm;
      const v = typeof p === 'number' ? nav.current.views.get(p) : undefined;
      if (!v || p === undefined) return;
      nav.current.pos = p; setCanBack(p > 0); apply(v);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [filters, setFiltersState] = useState<Filters>(loadFilters);
  const setFilters = (f: Filters) => { setFiltersState(f); saveFilters(f); };

  const load = (refresh = false) =>
    fetch(refresh ? '/graph.json?refresh=1' : '/graph.json')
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
  useEffect(() => { document.title = graph ? `CodeMap · ${graph.root}` : 'CodeMap'; }, [graph?.root]); // eslint-disable-line react-hooks/exhaustive-deps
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
  const showStart = () => { go({ tab: 'tree' }); setStartOpen(true); };

  const openFile = (id: string, sym?: string) => go({ focus: { id, sym, nonce: Date.now() }, tab: 'relations' });
  const openFolder = (id: string) => go({ focus: { id, nonce: Date.now() }, tab: 'relations' });     // a folder: all its files as small boxes in Relations

  const [typed, setTyped] = useState<TypedAsk>();
  /** A typed question ("blast X", "path A B", "dead") was chosen in the search box. */
  const onAsk = (o: AskOption) => {
    if (o.open) {
      const n = idx!.byId.get(o.open.id)!;
      if (o.open.kind === 'file') openFile(o.open.id);
      else if (o.open.kind === 'symbol') openFile(`file:${n.path}`, n.name);
      else { setFilters({ ...filters, hideMethods: [], showUnmatched: true, showExternalApi: true, apiText: '' }); go({ apiHl: { id: o.open.id, nonce: Date.now() }, tab: 'api' }); }
      return;
    }
    if (o.ask) askImpact(o.ask);
  };
  /** Show an Impact page (what breaks / path) on the Relations tab, on the current canvas (or one for the thing's own file). */
  const askImpact = (ask: ImpactAsk) => {
    const last = ask.kind === 'trace' ? ask.frames[ask.frames.length - 1] : undefined;
    const id = ask.kind === 'blast' ? ask.target : ask.kind === 'path' ? ask.from : last ? (last.symbolId ?? last.fileId) : '', n = idx!.byId.get(id);
    const fileId = id.startsWith('file:') ? id : n?.path ? `file:${n.path}` : lastFocus.current?.id;
    const target = lastFocus.current ?? (fileId && idx!.byId.has(fileId) ? { id: fileId, nonce: Date.now() } : undefined);
    if (!target) return;                                       // nothing to hang the page on
    setTyped({ nonce: Date.now(), ask });
    go({ focus: target, tab: 'relations' });
  };

  const onPick = (h: Hit) => {
    const n = idx!.byId.get(h.id)!;
    if (h.kind === 'file') openFile(h.id);
    else if (h.kind === 'symbol') openFile(`file:${n.path}`, n.name);
    else if (h.kind === 'dir') { setFilters({ ...filters, hideLangs: [], treeText: '' }); go({ reveal: { id: h.id, nonce: Date.now() }, tab: 'tree' }); }
    else { setFilters({ ...filters, hideMethods: [], showUnmatched: true, showExternalApi: true, apiText: '' }); go({ apiHl: { id: h.id, nonce: Date.now() }, tab: 'api' }); }
  };

  return (
    <ColorModeContext.Provider value={colorMode}>
    <FiltersContext.Provider value={filters}>
      <div className="app">
        <header>
          <h1><span className="logo">🐮</span> CodeMap</h1>
          {idx && <SearchBox idx={idx} onPick={onPick} onAsk={onAsk} />}
          {progress && progress.total > 0 && (
            <div className="prog" title={`You've opened ${doneCount} out of ${progress.total} files`}>
              <span className="pname">{graph?.root}</span>
              <span className="bar"><i style={{ width: `${(100 * doneCount) / progress.total}%` }} /></span>
              <span className="num">{doneCount} / {progress.total}</span>
            </div>
          )}
          <nav>
            {idx && <button onClick={showStart} title="Home" aria-label="Home">🏠</button>}
            <button className={`tab-tree ${tab === 'tree' ? 'on' : ''}`} onClick={() => go({ tab: 'tree' })} aria-label="Tree" title="Tree: your project's folders and files">🌳</button>
            <button className={`tab-relations ${tab === 'relations' ? 'on' : ''}`} onClick={() => go({ tab: 'relations' })} title="How files use each other">🔗 Relations</button>
            <button className={`tab-api ${tab === 'api' ? 'on' : ''}`} onClick={() => go({ tab: 'api' })} title="Who calls which server endpoint">🌐 API</button>
            <span className="sep" />
            {idx && <FilterPanel tab={tab} idx={idx} set={setFilters} density={density} setDensity={setDensity} />}
            <button className="colour-btn" data-mode={colorMode} aria-label="Colours"
              onClick={() => { const m = colorMode === 'type' ? 'file' : 'type'; setGlobal({ colorMode: m }); setMode(m); }}
              title={`Colours: ${colorMode === 'type' ? 'one colour for each kind of file (Python, Go, ...)' : 'a different colour for every file'}.\nClick for ${colorMode === 'type' ? 'a different colour for every file' : 'one colour for each kind of file'}.`}>🎨</button>
            <button onClick={exportPng} disabled={busy || !idx} title="Capture">{busy ? '…' : '📷'}</button>
            <button className="sync-btn" onClick={() => load(true)} aria-label="Sync latest code" title="Sync latest code"><SyncIcon /></button>
          </nav>
        </header>
        <main>
          {err && <div className="msg"><span className="big">😕</span>{err.startsWith('PNG') ? err : <><b>Couldn't read your project.</b><br />{err}<br />Is the CodeMap server still running in your terminal? If so, press the Sync latest code button again.</>}</div>}
          {!idx && !err && <div className="msg boot"><span className="big">🔍</span><b>Reading your project…</b><br />Big projects can take a little while the first time.</div>}
          {idx && tab === 'tree' && <TreeView idx={idx} onOpenFile={id => openFile(id)} onOpenFolder={openFolder} reveal={reveal} explored={explored} progress={progress} />}
          {idx && overview && tab === 'tree' && startOpen && (
            <StartPanel o={overview} onClose={closeStart} explored={doneCount} total={progress?.total ?? 0} onReset={resetProgress}
              onOpenFile={id => { closeStart(); openFile(id); }} onApi={() => { closeStart(); go({ tab: 'api' }); }} />
          )}
          {idx && tab === 'api' && <ApiView idx={idx} onOpenFile={id => openFile(id)} highlight={apiHl} onBlast={id => askImpact({ kind: 'blast', target: id })} onPath={(from, to) => askImpact({ kind: 'path', from, to })} />}
          {idx && tab !== 'relations' && canBack && <button className="tool back floating-back" onClick={() => history.back()} aria-label="Back" title="Back to where you were (Alt+←)"><BackIcon /></button>}
          {idx && tab === 'relations' && <RelationsView idx={idx} focus={focus} onStart={showStart} onExplore={markExplored} store={canvasStore} typed={typed} onTyped={() => setTyped(undefined)} onBack={() => history.back()} onTree={() => go({ tab: 'tree' })} canBack={canBack} />}
        </main>
        {toast && <Toast msg={toast} onDone={() => setToast(undefined)} />}
      </div>
    </FiltersContext.Provider>
    </ColorModeContext.Provider>
  );
}
