import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { index, isTestFile, setColorMode, withoutTests, type ColorMode, type Graph } from './data';
import { TreeView, type Reveal } from './TreeView';
import { RelationsView, type CanvasSnap, type Focus, type TypedAsk } from './RelationsView';
import { parseTraceAsk, type AskOption, type ImpactAsk } from './ask';
import { ApiView } from './ApiView';
import { AiPanel } from './AiPanel';
import { RepoDialog } from './RepoDialog';
import aiImg from './icons-img/ai.png';
import diffImg from './icons-img/diff.png';
import gitImg from './icons-img/git.png';
import notesImg from './icons-img/notes.png';
import cowImg from './icons-img/cow.png';
import { Bottle } from './Bottle';
import { NotesPanel, newNotes } from './NotesPanel';
import { CodeTabsContext, useCodeTabsState } from './codetabs';
import type { SavedNotes } from '../../src/state.js';
import { ChangesPanel } from './ChangesPanel';
import { ChangesContext, NO_CHANGES, marksOf, type ChangesState } from './changes';
import { SearchBox } from './SearchBox';
import { FilterPanel } from './FilterPanel';
import { StartPanel } from './StartPanel';
import { Toast, type ToastMsg } from './Toast';
import { buildProgress, exploredCount, newlyCompleted } from './progress';
import { summarize } from './overview';
import { ColorModeContext } from './colormode';
import { BackIcon, SyncIcon } from './icons';
import { getGlobal, getProject, initState, setGlobal, setProject, type SavedCanvas } from './state';
import { FiltersContext, loadFilters, saveFilters, type Filters } from './filters';
import { isTestPath } from '../../src/shared/query.js';
import type { Hit } from './search';
import { toPng } from 'html-to-image';
import { treeToPng } from './exportTree';

type Tab = 'tree' | 'relations' | 'api';
interface View {
  tab: Tab;
  focus?: Focus;
  reveal?: Reveal;
  apiHl?: Reveal;
} // where you are (one step of the back history)

/** Waits for the saved state (so the first paint already has your colour mode, filters, progress...) and then shows the app. */
export function App() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void initState().then(() => setReady(true));
  }, []);
  return ready ? (
    <AppInner />
  ) : (
    <div className="msg boot">
      <span className="big">🔍</span>
      <b>Reading your project…</b>
    </div>
  );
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
  const canvasStore = useRef(new Map<number, CanvasSnap>());
  const [restore, setRestore] = useState<{ nonce: number; data: SavedCanvas }>(); // the canvas kept on disk, brought back after a reload     // Relations canvases kept while you look at another tab
  const lastFocus = useRef<Focus | undefined>(focus); // the file whose canvas you last had open on Relations
  const apply = (v: View) => {
    if (v.tab === 'relations' && v.focus) lastFocus.current = v.focus;
    setTab(v.tab);
    setFocus(v.focus);
    setReveal(v.reveal);
    setApiHl(v.apiHl);
  };
  const keepPanels = useRef(false); // set by the Diff panel's own rows, so that opening a file from the panel does not close the panel
  const go = (next: Partial<View>) => {
    if (!keepPanels.current) {
      setAiOpen(false);
      setChangesOpen(false);
      setRepoOpen(undefined);
    } // going somewhere else (a file, a folder, another tab) closes AI / Diff / Git, which would otherwise sit on top
    keepPanels.current = false;
    // the Relations tab always means "the canvas you last had", even when the step we are on (say the Tree) was reached before you opened it
    const fill: Partial<View> =
      next.tab === 'relations' && !('focus' in next) ? { ...next, focus: lastFocus.current ?? focus } : next;
    const cur: View = { tab, focus, reveal, apiHl },
      v: View = { ...cur, ...fill };
    if (v.tab === 'relations' && v.focus) lastFocus.current = v.focus;
    if (v.tab === cur.tab && v.focus === cur.focus && v.reveal === cur.reveal && v.apiHl === cur.apiHl) return; // nowhere new
    nav.current.views.set(nav.current.pos, cur);
    const p = ++nav.current.pos;
    nav.current.views.set(p, v);
    try {
      history.pushState({ cm: p }, '');
    } catch {
      /* history unavailable: the ← just stays off */
    }
    setCanBack(true);
    apply(v);
  };
  useEffect(() => {
    nav.current.views.set(0, { tab, focus, reveal, apiHl });
    try {
      history.replaceState({ cm: 0 }, '');
    } catch {
      /* ignore */
    }
    const onPop = (e: PopStateEvent) => {
      const p = (e.state as { cm?: number } | null)?.cm;
      const v = typeof p === 'number' ? nav.current.views.get(p) : undefined;
      if (!v || p === undefined) return;
      nav.current.pos = p;
      setCanBack(p > 0);
      apply(v);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [filters, setFiltersState] = useState<Filters>(loadFilters);
  const setFilters = (f: Filters) => {
    setFiltersState(f);
    saveFilters(f);
  };

  /** Read the project. Returns what a Sync found ([new, removed, edited] files), undefined for a plain load, or null if it failed. */
  const load = (refresh = false): Promise<[number, number, number] | undefined | null> =>
    fetch(refresh ? '/graph.json?refresh=1' : '/graph.json')
      .then(async (r) => {
        const j = await r.json().catch(() => ({ error: `server returned non-JSON (HTTP ${r.status})` }));
        if (j.error) throw new Error(j.error);
        setErr(undefined);
        setGraph(j);
        const h = r.headers.get('x-codemap-synced')?.split(',').map(Number);
        return h?.length === 3 && h.every(Number.isFinite) ? (h as [number, number, number]) : undefined;
      })
      .catch((e) => {
        setErr(String(e.message ?? e));
        return null;
      });
  // the Sync button says what it is doing: it spins, then a small bubble says what it found
  const [sync, setSync] = useState<{ busy?: boolean; text?: string }>({});
  const syncTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(syncTimer.current), []);
  const syncNow = async () => {
    if (sync.busy) return;
    clearTimeout(syncTimer.current);
    setSync({ busy: true });
    const [found] = await Promise.all([load(true), new Promise((r) => setTimeout(r, 600))]); // (long enough to see it spin)
    const text =
      found === null
        ? "😕 Couldn't sync. Is codemap still running?"
        : !found || found.every((n) => n === 0)
          ? '🐮 Already up to date!'
          : `🐮 Synced! ${[found[0] && `${found[0]} new`, found[2] && `${found[2]} edited`, found[1] && `${found[1]} removed`].filter(Boolean).join(' · ')}`;
    setSync({ text });
    syncTimer.current = setTimeout(() => setSync({}), 3500);
  };
  useEffect(() => {
    load();
  }, []);
  const idx = useMemo(() => (graph ? index(graph) : undefined), [graph]);

  const [density, setDensity] = useState<'cozy' | 'compact'>(() => getGlobal('density') ?? 'cozy');
  useEffect(() => {
    document.documentElement.dataset.density = density;
    if (getGlobal('density') !== density) setGlobal({ density });
  }, [density]);
  // "Start here": shown on a first visit to a project (not when a link already points somewhere), remembered per project
  const deepLinked = !!(q.get('file') || q.get('tab'));
  const [startOpen, setStartOpen] = useState<boolean>();
  // "Explored" progress: which code files you've opened, remembered per project
  const [explored, setExplored] = useState<Set<string>>(new Set());
  const [toast, setToast] = useState<ToastMsg>();
  const celebrated = useRef<Set<string>>(new Set());
  const exploredRef = useRef(explored);
  exploredRef.current = explored;
  useEffect(() => {
    document.title = graph ? `CodeMap · ${graph.root}` : 'CodeMap';
  }, [graph?.root]); // eslint-disable-line react-hooks/exhaustive-deps
  const [busy, setBusy] = useState(false);
  /** Save what's currently on screen (tree / relations / api) as a PNG. */
  const exportPng = async () => {
    const el = document.querySelector<HTMLElement>('main .tree, main .flow');
    if (!el) return;
    setBusy(true);
    // Showing the busy state re-renders the page, and the API view then rebuilds its boxes (React Flow keeps them invisible until it has measured
    // them again): capturing at once gave an empty picture. A few frames later everything is drawn again.
    for (let i = 0; i < 4; i++) await new Promise((r) => requestAnimationFrame(() => r(undefined)));
    try {
      const dark = matchMedia('(prefers-color-scheme: dark)').matches;
      const bg = dark ? '#0b1020' : '#f8fafc';
      // (the boxes-and-arrows views are exported from React Flow's own drawing layer: pointed at the outer container the picture comes out empty)
      const url = el.classList.contains('tree')
        ? await treeToPng(el, bg)
        : await toPng(el.querySelector<HTMLElement>('.react-flow__renderer') ?? el, {
            pixelRatio: 2,
            backgroundColor: bg,
            filter: (n) =>
              !(
                n instanceof HTMLElement &&
                ['react-flow__controls', 'hint', 'count', 'center-btn', 'tzoom'].some((c) => n.classList.contains(c))
              ),
          });
      const a = document.createElement('a');
      a.href = url;
      a.download = `codemap-${graph?.root ?? 'project'}-${tab}.png`;
      a.click();
    } catch (e) {
      setErr(`PNG export failed: ${e instanceof Error ? e.message : e}`);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!graph || startOpen !== undefined) return;
    setStartOpen(!deepLinked); // the Welcome box comes with every load (closing it only lasts until the next reload)
  }, [graph]); // eslint-disable-line react-hooks/exhaustive-deps
  const viewIdx = useMemo(() => (idx && !filters.showTests ? withoutTests(idx) : idx), [idx, filters.showTests]); // what Relations and the API map show: no test files unless asked
  const overview = useMemo(() => (idx ? summarize(idx) : undefined), [idx]);
  const progress = useMemo(() => (idx ? buildProgress(idx) : undefined), [idx]);
  const readList = (key: 'explored' | 'celebrated') => new Set<string>(getProject(key) ?? []);
  const writeList = (key: 'explored' | 'celebrated', s: Set<string>) => setProject({ [key]: [...s] });
  useEffect(() => {
    // a reload brings back the canvas you left (unless the link names a file)
    if (!graph || !idx || initialFile) return;
    const sc = getProject('canvas');
    if (!sc || !idx.byId.has(sc.focus.id)) return;
    const f = { id: sc.focus.id, sym: sc.focus.sym, nonce: Date.now() };
    setRestore({ nonce: f.nonce, data: sc });
    lastFocus.current = f;
    setFocus(f);
  }, [graph?.root]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    // load what you'd explored before, once the project is known
    if (!graph) return;
    setExplored(readList('explored'));
    celebrated.current = readList('celebrated');
  }, [graph?.root]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Called whenever a file's box opens. Counts it, remembers it, and celebrates a folder you just finished. */
  const markExplored = useCallback(
    (fileId: string) => {
      if (!graph || !progress) return;
      const f = idx?.byId.get(fileId);
      if (!f?.lang || exploredRef.current.has(fileId)) return; // only code files count, once
      const next = new Set(exploredRef.current).add(fileId);
      exploredRef.current = next;
      setExplored(next);
      writeList('explored', next);
      const done = newlyCompleted(progress, next, celebrated.current);
      if (done.length) {
        for (const d of done) celebrated.current.add(d);
        writeList('celebrated', celebrated.current);
        const top = done[0]; // deepest first: that's the one you just finished
        const wholeProject = done.includes('dir:.');
        setToast({
          id: Date.now(),
          big: wholeProject,
          text: wholeProject
            ? `🏆 You've explored the whole of ${graph.root}!`
            : `🎉 You've explored every file in ${top.replace(/^dir:/, '')}/`,
        });
      }
    },
    [graph, progress, idx],
  );
  const resetProgress = () => {
    if (!graph) return;
    const empty = new Set<string>();
    exploredRef.current = empty;
    setExplored(empty);
    celebrated.current = new Set();
    writeList('explored', empty);
    writeList('celebrated', empty);
  };
  const doneCount = progress ? exploredCount(progress, explored) : 0;
  const closeStart = () => setStartOpen(false);
  const showStart = () => {
    go({ tab: 'tree' });
    setStartOpen(true);
  };
  // the cow says moo when clicked (a small speech bubble for a moment; the click still takes you home)
  const [moo, setMoo] = useState<string>();
  const mooTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const mooCount = useRef(0);
  const sayMoo = () => {
    const words = ['Moo!', 'Mooo!', 'Moo-ve along!', 'Moo? 🐮', 'Mooooo!'];
    setMoo(words[mooCount.current++ % words.length]);
    clearTimeout(mooTimer.current);
    mooTimer.current = setTimeout(() => setMoo(undefined), 1600);
  };
  useEffect(() => () => clearTimeout(mooTimer.current), []);

  const openFile = (id: string, sym?: string) => {
    if (!filters.showTests && isTestFile(idx?.byId.get(id)?.path)) setFilters({ ...filters, showTests: true }); // you asked for a test file: it has to be visible
    go({ focus: { id, sym, nonce: Date.now() }, tab: 'relations' });
  };
  const openFolder = (id: string) => go({ focus: { id, nonce: Date.now() }, tab: 'relations' }); // a folder: all its files as small boxes in Relations

  // Notes: pages of Markdown beside the current tab, kept per project and open until you close them
  const [notes, setNotesState] = useState<SavedNotes | undefined>(() => getProject('notes'));
  const setNotes = (n: SavedNotes) => {
    setNotesState(n);
    setProject({ notes: n });
  };
  const toggleNotes = () => setNotes(notes ? { ...notes, open: !notes.open } : newNotes());
  const toggleNotesRef = useRef(toggleNotes);
  toggleNotesRef.current = toggleNotes;
  useEffect(() => {
    const h = (e: globalThis.KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyN') {
        e.preventDefault();
        toggleNotesRef.current();
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
  const openPath = (path: string) => {
    const f = idx && [...idx.byId.values()].find((n) => n.kind === 'file' && n.path === path);
    if (f) openFile(f.id);
    else setToast({ id: Date.now(), text: `"${path}" is not in this project (any more).` });
  };

  // The code panel only opens when you open it, and moving to another tab (Tree, Relations, API…) closes it. The 🗺 button inside the
  // panel is the exception: it jumps to the map on purpose, and the panel stays.
  const keepCode = useRef(false);
  const codeTabs = useCodeTabsState(
    (id) => !!idx?.byId.has(id),
    !!notes?.open,
    (id) => {
      keepCode.current = true;
      setTimeout(() => (keepCode.current = false), 500);
      openFile(id);
    },
  );
  const lastTab = useRef(tab);
  useEffect(() => {
    if (lastTab.current === tab) return;
    lastTab.current = tab;
    if (keepCode.current) keepCode.current = false;
    else codeTabs.setCode(undefined);
  }, [tab]);

  const [changesOpen, setChangesOpen] = useState(false); // the 🔀 Changes panel
  const [changes, setChanges] = useState<ChangesState>({ status: 'idle' });
  const [changesBase, setChangesBase] = useState('');
  const [overlay, setOverlay] = useState(true); // colour the Tree and the boxes
  const loadChanges = useCallback((base: string, refresh = false) => {
    setChanges({ status: 'loading' });
    fetch(`/changes?${base ? `base=${encodeURIComponent(base)}&` : ''}${refresh ? 'refresh=1' : ''}`)
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!r.ok)
          setChanges({
            status: 'error',
            message:
              j.error ??
              (r.status === 404
                ? 'This CodeMap server is older than the page. Stop it (Ctrl+C) and run codemap again.'
                : `Something went wrong (HTTP ${r.status}).`),
            notRepo: !!j.notRepo,
          });
        else setChanges({ status: 'ready', meta: j.meta, result: j.result });
      })
      .catch((e) => setChanges({ status: 'error', message: String(e.message ?? e) }));
  }, []);
  const changeMarks = useMemo(
    () => (changes.status === 'ready' ? marksOf(changes.result, overlay) : NO_CHANGES),
    [changes, overlay],
  );
  const [aiOpen, setAiOpen] = useState(false);
  const [repoOpen, setRepoOpen] = useState<{ url?: string } | undefined>(); // the 📂 Open dialog (optionally already holding a link)
  /** AI, Diff and Git share one spot: opening one closes the others (and the Welcome box), so they never stack. */
  const showPanel = (which: 'ai' | 'diff' | 'git' | null, url?: string) => {
    setAiOpen(which === 'ai');
    setChangesOpen(which === 'diff');
    setRepoOpen(which === 'git' ? { url } : undefined);
    if (which) setStartOpen(false);
    if (which === 'diff' && changes.status === 'idle') loadChanges(changesBase);
  };
  const [repo, setRepo] = useState<{
    name: string;
    display: string;
    ref?: string;
    subdir?: string;
    commit: string;
    fetchedAt: string;
    pr?: { kind: string; number: number; baseBranch: string };
  } | null>(null); // set when this project is a downloaded repository
  useEffect(() => {
    fetch('/repo')
      .then((r) => r.json())
      .then((j) => setRepo(j.repo ?? null))
      .catch(() => {});
  }, []); // the "For AI" panel
  // a pull / merge request viewer opens on what that request changes
  const prShown = useRef(false);
  useEffect(() => {
    if (repo?.pr && idx && !prShown.current) {
      prShown.current = true;
      showPanel('diff');
    }
  }, [repo, idx]); // eslint-disable-line react-hooks/exhaustive-deps
  const [typed, setTyped] = useState<TypedAsk>();
  /** A typed question ("blast X", "path A B", "dead") was chosen in the search box. */
  const onAsk = (o: AskOption) => {
    if (o.open) {
      const n = idx!.byId.get(o.open.id)!;
      if (o.open.kind === 'file') openFile(o.open.id);
      else if (o.open.kind === 'symbol') openFile(`file:${n.path}`, n.name);
      else {
        setFilters({ ...filters, hideMethods: [], showUnmatched: true, showExternalApi: true, apiText: '' });
        go({ apiHl: { id: o.open.id, nonce: Date.now() }, tab: 'api' });
      }
      return;
    }
    if (o.ai) {
      showPanel('ai');
      return;
    }
    if (o.repo) {
      showPanel('git', o.repo);
      return;
    }
    if (o.ask) askImpact(o.ask);
  };
  /** Show an Impact page (what breaks / path) on the Relations tab, on the current canvas (or one for the thing's own file). */
  const askImpact = (ask: ImpactAsk) => {
    if (ask.kind === 'trace' && !ask.frames.length) {
      setTyped({ nonce: Date.now(), ask });
      go({ tab: 'relations' });
      return;
    } // the `error` command: just open the (empty) Error page
    const last = ask.kind === 'trace' ? ask.frames[ask.frames.length - 1] : undefined;
    const id =
        ask.kind === 'blast' ? ask.target : ask.kind === 'path' ? ask.from : last ? (last.symbolId ?? last.fileId) : '',
      n = idx!.byId.get(id);
    const fileId = id.startsWith('file:') ? id : n?.path ? `file:${n.path}` : lastFocus.current?.id;
    const target =
      lastFocus.current ?? (fileId && idx!.byId.has(fileId) ? { id: fileId, nonce: Date.now() } : undefined);
    if (!target) return; // nothing to hang the page on
    setTyped({ nonce: Date.now(), ask });
    go({ focus: target, tab: 'relations' });
  };

  // `codemap run -- <command>` / `codemap watch <log>` put error traces in an inbox; when a NEW one arrives the Error page opens by itself
  const caughtSeq = useRef<number | undefined>(undefined);
  const onCaught = useRef<(e: { source: string; text: string }) => void>(() => {});
  onCaught.current = (e) => {
    if (!idx) return;
    const r = parseTraceAsk(idx, e.text),
      ask = r?.options[0]?.ask;
    askImpact(ask ?? { kind: 'trace', frames: [], skipped: 0, text: e.text });
    setToast({
      id: Date.now(),
      text: ask
        ? `🚨 Caught an error from ${e.source}: here is where it went wrong`
        : `🚨 Caught an error from ${e.source}, but none of its steps are in this project`,
    });
  };
  useEffect(() => {
    if (!idx) return;
    let stop = false;
    const poll = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const j = await (await fetch('/errors')).json();
        if (stop || typeof j.seq !== 'number') return;
        if (caughtSeq.current === undefined) {
          caughtSeq.current = j.seq;
          return;
        } // whatever was there before the page opened is not news
        if (j.seq > caughtSeq.current) {
          caughtSeq.current = j.seq;
          onCaught.current({ source: String(j.source ?? 'your program'), text: String(j.text ?? '') });
        }
      } catch {
        /* the server is busy or gone: try again next time */
      }
    };
    void poll();
    const timer = setInterval(poll, 2000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [!!idx]); // eslint-disable-line react-hooks/exhaustive-deps

  const onPick = (h: Hit) => {
    const n = idx!.byId.get(h.id)!;
    if (h.kind === 'file') openFile(h.id);
    else if (h.kind === 'symbol') openFile(`file:${n.path}`, n.name);
    else if (h.kind === 'dir') {
      setFilters({
        ...filters,
        hideLangs: [],
        treeText: '',
        showTests: filters.showTests || isTestPath(`${n.path ?? ''}/x`),
      });
      go({ reveal: { id: h.id, nonce: Date.now() }, tab: 'tree' });
    } else {
      setFilters({ ...filters, hideMethods: [], showUnmatched: true, showExternalApi: true, apiText: '' });
      go({ apiHl: { id: h.id, nonce: Date.now() }, tab: 'api' });
    }
  };

  return (
    <ColorModeContext.Provider value={colorMode}>
      <FiltersContext.Provider value={filters}>
        <ChangesContext.Provider value={changeMarks}>
          <CodeTabsContext.Provider value={codeTabs}>
            <div className="app">
              <header>
                <h1
                  className={idx ? 'home-link' : ''}
                  {...(idx
                    ? {
                        role: 'button',
                        tabIndex: 0,
                        title: 'Home',
                        'aria-label': 'CodeMap: back to the home screen',
                        onClick: showStart,
                        onKeyDown: (e: KeyboardEvent) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            showStart();
                          }
                        },
                      }
                    : {})}
                >
                  <span className="logo" onClick={sayMoo}>
                    <img src={cowImg} alt="" />
                  </span>{' '}
                  CodeMap
                  {moo && (
                    <span className="moo" role="status" key={mooCount.current}>
                      {moo}
                    </span>
                  )}
                </h1>
                {idx && <SearchBox idx={idx} onPick={onPick} onAsk={onAsk} onFolder={openFolder} />}
                {progress && progress.total > 0 && (
                  <div
                    className="prog"
                    title={
                      repo
                        ? `${repo.display}${repo.ref ? ` @ ${repo.ref}` : ''}${repo.subdir ? ` / ${repo.subdir}` : ''}\ncommit ${repo.commit.slice(0, 8)}, fetched ${new Date(repo.fetchedAt).toLocaleString()}\nA downloaded copy: Sync fetches the latest.\nYou've opened ${doneCount} out of ${progress.total} files`
                        : `You've opened ${doneCount} out of ${progress.total} files`
                    }
                  >
                    <span className="pname">{repo ? `🌐 ${repo.display}` : graph?.root}</span>
                    <span className="bar">
                      <i style={{ width: `${(100 * doneCount) / progress.total}%` }} />
                    </span>
                    <span className="num">
                      {doneCount} / {progress.total}
                    </span>
                    <Bottle done={doneCount} total={progress.total} />
                  </div>
                )}
                <nav>
                  {idx && (
                    <button onClick={showStart} title="Home" aria-label="Home">
                      🏠
                    </button>
                  )}
                  <button
                    className={`tab-tree ${tab === 'tree' ? 'on' : ''}`}
                    onClick={() => go({ tab: 'tree' })}
                    aria-label="Tree"
                    title="Tree: your project's folders and files"
                  >
                    🌳
                  </button>
                  <button
                    className={`tab-relations ${tab === 'relations' ? 'on' : ''}`}
                    onClick={() => go({ tab: 'relations' })}
                    title="How files use each other"
                  >
                    🔗 Relations
                  </button>
                  <button
                    className={`tab-api ${tab === 'api' ? 'on' : ''}`}
                    onClick={() => go({ tab: 'api' })}
                    title="Who calls which server endpoint"
                  >
                    🌐 API
                  </button>
                  <span className="sep" />
                  {idx && (
                    <FilterPanel tab={tab} idx={idx} set={setFilters} density={density} setDensity={setDensity} />
                  )}
                  <button
                    className="colour-btn"
                    data-mode={colorMode}
                    aria-label="Colours"
                    onClick={() => {
                      const m = colorMode === 'type' ? 'file' : 'type';
                      setGlobal({ colorMode: m });
                      setMode(m);
                    }}
                    title="Change color"
                  >
                    🎨
                  </button>
                  <button onClick={exportPng} disabled={busy || !idx} title="Capture">
                    {busy ? '…' : '📷'}
                  </button>
                  <span className="sync-wrap">
                    <button
                      className={`sync-btn ${sync.busy ? 'spin' : ''}`}
                      onClick={syncNow}
                      disabled={sync.busy}
                      aria-busy={sync.busy}
                      aria-label="Sync latest code"
                      title={sync.busy ? 'Syncing…' : 'Sync latest code'}
                    >
                      <SyncIcon />
                    </button>
                    {(sync.busy || sync.text) && (
                      <span className="sync-note" role="status">
                        {sync.busy ? 'Syncing…' : sync.text}
                      </span>
                    )}
                  </span>
                </nav>
              </header>
              <main
                className={notes?.open ? `notes-open notes-${notes.side ?? 'right'}` : undefined}
                style={
                  notes?.open && notes.width ? ({ '--notes-w': `${notes.width}px` } as React.CSSProperties) : undefined
                }
              >
                {err && (
                  <div className="msg">
                    <span className="big">😕</span>
                    {err.startsWith('PNG') ? (
                      err
                    ) : (
                      <>
                        <b>Couldn't read your project.</b>
                        <br />
                        {err}
                        <br />
                        Is the CodeMap server still running in your terminal? If so, press the Sync latest code button
                        again.
                      </>
                    )}
                  </div>
                )}
                {!idx && !err && (
                  <div className="msg boot">
                    <span className="big">🔍</span>
                    <b>Reading your project…</b>
                    <br />
                    Big projects can take a little while the first time.
                  </div>
                )}
                {idx && tab === 'tree' && (
                  <TreeView
                    idx={idx}
                    onOpenFile={(id) => openFile(id)}
                    onOpenFolder={openFolder}
                    reveal={reveal}
                    explored={explored}
                    progress={progress}
                  />
                )}
                {idx && overview && tab === 'tree' && startOpen && (
                  <StartPanel
                    o={overview}
                    onClose={closeStart}
                    explored={doneCount}
                    total={progress?.total ?? 0}
                    onReset={resetProgress}
                    onOpenFile={(id) => {
                      closeStart();
                      openFile(id);
                    }}
                    onApi={() => {
                      closeStart();
                      go({ tab: 'api' });
                    }}
                    onCommand={(word) => {
                      closeStart();
                      setTimeout(() => window.dispatchEvent(new CustomEvent('codemap:search', { detail: word })), 50);
                    }}
                    onAi={() => showPanel('ai')}
                    onOpenRepo={() => showPanel('git')}
                    onDiff={() => showPanel('diff')}
                  />
                )}
                {idx && changesOpen && (
                  <ChangesPanel
                    pr={repo?.pr ? `${repo.pr.kind === 'pull' ? 'PR #' : 'MR !'}${repo.pr.number}` : undefined}
                    state={changes}
                    base={changesBase}
                    setBase={(b) => {
                      setChangesBase(b);
                      loadChanges(b);
                    }}
                    overlay={overlay}
                    setOverlay={setOverlay}
                    reload={() => loadChanges(changesBase, true)}
                    onClose={() => setChangesOpen(false)}
                    onOpenFile={(id, sym) => {
                      keepPanels.current = true;
                      openFile(id, sym);
                    }}
                    onBlast={(id) => {
                      keepPanels.current = true;
                      askImpact({ kind: 'blast', target: id });
                    }}
                  />
                )}
                {idx && aiOpen && <AiPanel onClose={() => setAiOpen(false)} />}
                {repoOpen && (
                  <RepoDialog
                    key={repoOpen.url ?? 'blank'}
                    initialUrl={repoOpen.url}
                    onClose={() => setRepoOpen(undefined)}
                  />
                )}
                {idx && tab === 'api' && (
                  <ApiView
                    idx={viewIdx!}
                    onOpenFile={(id) => openFile(id)}
                    highlight={apiHl}
                    onBlast={(id) => askImpact({ kind: 'blast', target: id })}
                    onPath={(from, to) => askImpact({ kind: 'path', from, to })}
                  />
                )}
                {idx && tab !== 'relations' && canBack && (
                  <button
                    className="tool back floating-back"
                    onClick={() => history.back()}
                    aria-label="Back"
                    title="Back to where you were (Alt+←)"
                  >
                    <BackIcon />
                  </button>
                )}
                {idx && tab === 'relations' && (
                  <RelationsView
                    idx={viewIdx!}
                    focus={focus}
                    onStart={showStart}
                    onExplore={markExplored}
                    store={canvasStore}
                    restore={restore}
                    onPersist={(c) => setProject({ canvas: c })}
                    typed={typed}
                    onTyped={() => setTyped(undefined)}
                    onBack={() => history.back()}
                    onTree={() => go({ tab: 'tree' })}
                    canBack={canBack}
                  />
                )}
                {idx && notes?.open && (
                  <NotesPanel
                    idx={idx}
                    notes={notes}
                    onChange={setNotes}
                    current={lastFocus.current ? idx.byId.get(lastFocus.current.id)?.path : undefined}
                    onOpenPath={openPath}
                  />
                )}
                <div className="dock">
                  {idx && (
                    <button
                      className={`tab-notes ${notes?.open ? 'on' : ''}`}
                      onClick={toggleNotes}
                      title="Notes (Alt+N)"
                      aria-label="Notes"
                    >
                      <img src={notesImg} alt="" />
                    </button>
                  )}
                  {idx && (
                    <button
                      className={`tab-ai ${aiOpen ? 'on' : ''}`}
                      onClick={() => showPanel(aiOpen ? null : 'ai')}
                      title="Plug in AI"
                      aria-label="AI"
                    >
                      <img src={aiImg} alt="" />
                    </button>
                  )}
                  {idx && (
                    <button
                      className={`tab-changes ${changesOpen ? 'on' : ''}`}
                      onClick={() => showPanel(changesOpen ? null : 'diff')}
                      title="Compare changes"
                      aria-label="Diff"
                    >
                      <img src={diffImg} alt="" />
                    </button>
                  )}
                  <button
                    className={`tab-open ${repoOpen ? 'on' : ''}`}
                    onClick={() => showPanel(repoOpen ? null : 'git')}
                    title="Link a repo"
                    aria-label="Git"
                  >
                    <img src={gitImg} alt="" />
                  </button>
                </div>
              </main>
              {toast && <Toast msg={toast} onDone={() => setToast(undefined)} />}
            </div>
          </CodeTabsContext.Provider>
        </ChangesContext.Provider>
      </FiltersContext.Provider>
    </ColorModeContext.Provider>
  );
}
