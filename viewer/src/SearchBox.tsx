import { useEffect, useMemo, useRef, useState } from 'react';
import { CmdIcon } from './CmdIcon';
import { colorOf, type Index } from './data';
import { buildItems, search, type Hit } from './search';
import { COMMANDS, commandHints, exampleRows, parseAsk, parseTraceAsk, type AskOption, type AskResult } from './ask';

/** The grey hint in the empty box rotates through the five most useful things you can type. */
export const HINTS = [
  'Press / to find a file, function, folder or endpoint',
  'Press / and type  blast name  to see what breaks if you change it',
  'Press / and type  dead  to find code nothing uses',
  'Press / and type  missing  to find imports that cannot work',
  'Press / and paste an error to see where it went wrong',
];
const HINT_MS = 4500;

const ICON = { file: '📄', symbol: 'ƒ', dir: '📁', endpoint: '🌐' } as const;

export function SearchBox({
  idx,
  onPick,
  onAsk,
  onFolder,
}: {
  idx: Index;
  onPick: (h: Hit) => void;
  onAsk: (o: AskOption) => void;
  onFolder: (dirId: string) => void;
}) {
  const items = useMemo(() => buildItems(idx.g), [idx]);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const [open, setOpen] = useState(false);
  const [hint, setHint] = useState(0);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    // next hint every few seconds; still while you are typing or the box has focus
    if (focused || q) return;
    const id = setInterval(() => setHint((h) => (h + 1) % HINTS.length), HINT_MS);
    return () => clearInterval(id);
  }, [focused, q]);
  const input = useRef<HTMLInputElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [pasted, setPasted] = useState<AskResult>(); // a pasted error trace (it has several lines, which a one-line box would flatten, so it is read at paste time)
  const asked = useMemo(() => pasted ?? parseAsk(idx, q), [idx, q, pasted]); // "blast X", "path A B", "dead": questions instead of a search
  const hits = useMemo(() => (asked ? [] : search(items, q)), [items, q, asked]);
  const cmds = useMemo(() => (asked ? [] : commandHints(q)), [q, asked]); // "mi" -> the missing command
  const useCmd = (i: number) => {
    const c = cmds[i];
    setQ(c.word + (c.arg ? ' ' : ''));
    setSel(0);
    input.current?.focus();
  };
  // The default menu (an empty focused box, or a lone "/"): the commands, then ONE example of each kind of ordinary result.
  const menu = !pasted && /^\s*\/*\s*$/.test(q);
  const examples = useMemo(
    () =>
      exampleRows(idx)
        .map((e) => ({ e, hit: items.find((i) => i.id === e.id) }))
        .filter((x): x is { e: ReturnType<typeof exampleRows>[number]; hit: (typeof items)[number] } => !!x.hit),
    [idx, items],
  );
  const menuRows = [
    ...COMMANDS.map((c) => ({ cmd: c }) as const),
    ...examples.map((x) => ({ eg: x.hit, kind: x.e.kind }) as const),
  ];
  const runMenuCmd = (c: (typeof COMMANDS)[number]) => {
    if (c.word === 'error' || c.word === 'ai') {
      const r = parseAsk(idx, c.word);
      if (r?.options[0]) {
        onAsk(r.options[0]);
        done();
      }
      return;
    }
    setQ(c.word + (c.arg ? ' ' : ''));
    setSel(0);
    input.current?.focus();
  };
  useEffect(() => {
    // the Welcome box's command rows put a command into the box
    const h = (e: Event) => {
      const w = (e as CustomEvent<string>).detail;
      const c = COMMANDS.find((x) => x.word === w);
      setQ(w + (c?.arg ? ' ' : ''));
      setSel(0);
      setOpen(true);
      input.current?.focus();
    };
    window.addEventListener('codemap:search', h);
    return () => window.removeEventListener('codemap:search', h);
  }, []);

  // a click anywhere outside the box closes the results (the map keeps the box focused when clicked, so blur alone is not enough)
  useEffect(() => {
    const h = (e: PointerEvent) => {
      if (wrap.current?.contains(e.target as Node)) return;
      setOpen(false);
      if (document.activeElement === input.current) input.current?.blur();
    };
    document.addEventListener('pointerdown', h, true);
    return () => document.removeEventListener('pointerdown', h, true);
  }, []);

  // "/" or Ctrl/Cmd+K focuses the box from anywhere
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName);
      if ((e.key === '/' && !typing) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) {
        e.preventDefault();
        input.current?.focus();
        input.current?.select();
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  const done = () => {
    setPasted(undefined);
    setOpen(false);
    setQ('');
    input.current?.blur();
  };
  const pick = (h: Hit) => {
    onPick(h);
    done();
  };
  const choose = (o: AskOption) => {
    onAsk(o);
    done();
  };

  return (
    <div className="search" ref={wrap}>
      <input
        ref={input}
        value={q}
        placeholder={HINTS[hint]}
        onPaste={(e) => {
          const r = parseTraceAsk(idx, e.clipboardData.getData('text'));
          if (!r) return;
          e.preventDefault();
          setPasted(r);
          setQ('🧯 pasted error');
          setSel(0);
          setOpen(true);
        }}
        onChange={(e) => {
          setPasted(undefined);
          setQ(e.target.value);
          setSel(0);
          setOpen(true);
        }}
        onFocus={() => {
          setOpen(true);
          setFocused(true);
        }}
        onBlur={() => {
          setFocused(false);
          setTimeout(() => setOpen(false), 150);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setSel((s) =>
              Math.min(s + 1, (menu ? menuRows.length : asked ? asked.options.length : cmds.length + hits.length) - 1),
            );
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setSel((s) => Math.max(s - 1, 0));
          } else if (e.key === 'Enter' && menu && menuRows[sel]) {
            const r = menuRows[sel];
            if ('cmd' in r) runMenuCmd(r.cmd);
            else pick({ ...r.eg, score: 0 });
          } else if (e.key === 'Enter' && asked?.options[sel]) choose(asked.options[sel]);
          else if (e.key === 'Enter' && sel < cmds.length) useCmd(sel);
          else if (e.key === 'Enter' && hits[sel - cmds.length]) pick(hits[sel - cmds.length]);
          else if (e.key === 'Escape') {
            setPasted(undefined);
            setQ('');
            setOpen(false);
            input.current?.blur();
          }
        }}
      />
      {open && menu && (
        <div className="results menu" role="listbox" aria-label="What you can type">
          <div className="menu-h">Commands</div>
          {COMMANDS.map((c, i) => (
            <div
              key={c.word}
              className={`hit cmd ${i === sel ? 'sel' : ''}`}
              onMouseEnter={() => setSel(i)}
              onMouseDown={(e) => {
                e.preventDefault();
                runMenuCmd(c);
              }}
            >
              <span className="ic" style={{ background: '#16a34a' }}>
                <CmdIcon word={c.word} />
              </span>
              <span className="lab">{c.usage}</span>
              <span className="sub">{c.sub}</span>
            </div>
          ))}
          {examples.length > 0 && <div className="menu-h">Or search for a file, function or endpoint, for example</div>}
          {examples.map((x, j) => {
            const i = COMMANDS.length + j,
              n = idx.byId.get(x.hit.id)!;
            return (
              <div
                key={x.hit.id}
                className={`hit eg ${i === sel ? 'sel' : ''}`}
                onMouseEnter={() => setSel(i)}
                onMouseDown={() => pick({ ...x.hit, score: 0 })}
              >
                <span className="ic" style={{ background: colorOf(n) }}>
                  {ICON[x.hit.kind]}
                </span>
                <span className="lab">{x.hit.label}</span>
                <span className="sub">
                  {x.e.kind === 'symbol' ? 'function' : x.e.kind} · {x.hit.sub}
                </span>
              </div>
            );
          })}
        </div>
      )}
      {open && !menu && q.trim() && (
        <div className="results">
          {asked && asked.hint && <div className="none ask-hint">{asked.hint}</div>}
          {asked &&
            asked.options.map((o, i) => (
              <div
                key={i}
                className={`hit ask ${i === sel ? 'sel' : ''}`}
                onMouseEnter={() => setSel(i)}
                onMouseDown={() => choose(o)}
              >
                <span className="ic" style={{ background: '#16a34a' }}>
                  {o.icon}
                </span>
                <span className="lab">{o.label}</span>
                <span className="sub">{o.sub}</span>
              </div>
            ))}
          {cmds.map((c, i) => (
            <div
              key={c.word}
              className={`hit cmd ${i === sel ? 'sel' : ''}`}
              onMouseEnter={() => setSel(i)}
              onMouseDown={(e) => {
                e.preventDefault();
                useCmd(i);
              }}
            >
              <span className="ic" style={{ background: '#16a34a' }}>
                <CmdIcon word={c.word} />
              </span>
              <span className="lab">{c.word}</span>
              <span className="sub">{c.sub}</span>
            </div>
          ))}
          {!asked && hits.length === 0 && cmds.length === 0 && (
            <div className="none">
              🤔 Nothing matches “{q}”.
              <br />
              Try fewer letters, or part of a file name.
            </div>
          )}
          {hits.map((h, i) => {
            const n = idx.byId.get(h.id)!;
            return (
              <div
                key={h.id}
                className={`hit ${cmds.length + i === sel ? 'sel' : ''}`}
                onMouseEnter={() => setSel(cmds.length + i)}
                onMouseDown={() => pick(h)}
              >
                <span className="ic" style={{ background: colorOf(n) }}>
                  {ICON[h.kind]}
                </span>
                <span className="lab">{h.label}</span>
                <span className="sub">{h.sub}</span>
                {h.kind === 'dir' && (
                  <button
                    className="hit-go"
                    title="Show this folder's files in Relations"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onFolder(h.id);
                      done();
                    }}
                  >
                    ↗ Relations
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
