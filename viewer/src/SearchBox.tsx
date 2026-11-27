import { useEffect, useMemo, useRef, useState } from 'react';
import { colorOf, type Index } from './data';
import { buildItems, search, type Hit } from './search';
import { parseAsk, parseTraceAsk, type AskOption, type AskResult } from './ask';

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

export function SearchBox({ idx, onPick, onAsk }: { idx: Index; onPick: (h: Hit) => void; onAsk: (o: AskOption) => void }) {
  const items = useMemo(() => buildItems(idx.g), [idx]);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const [open, setOpen] = useState(false);
  const [hint, setHint] = useState(0);
  const [focused, setFocused] = useState(false);
  useEffect(() => {                                                // next hint every few seconds; still while you are typing or the box has focus
    if (focused || q) return;
    const id = setInterval(() => setHint(h => (h + 1) % HINTS.length), HINT_MS);
    return () => clearInterval(id);
  }, [focused, q]);
  const input = useRef<HTMLInputElement>(null);
  const [pasted, setPasted] = useState<AskResult>();             // a pasted error trace (it has several lines, which a one-line box would flatten, so it is read at paste time)
  const asked = useMemo(() => pasted ?? parseAsk(idx, q), [idx, q, pasted]);      // "blast X", "path A B", "dead": questions instead of a search
  const hits = useMemo(() => (asked ? [] : search(items, q)), [items, q, asked]);

  // "/" or Ctrl/Cmd+K focuses the box from anywhere
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName);
      if ((e.key === '/' && !typing) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) {
        e.preventDefault(); input.current?.focus(); input.current?.select();
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  const done = () => { setPasted(undefined); setOpen(false); setQ(''); input.current?.blur(); };
  const pick = (h: Hit) => { onPick(h); done(); };
  const choose = (o: AskOption) => { onAsk(o); done(); };

  return (
    <div className="search">
      <input ref={input} value={q} placeholder={HINTS[hint]}
        onPaste={e => {
          const r = parseTraceAsk(idx, e.clipboardData.getData('text'));
          if (!r) return;
          e.preventDefault(); setPasted(r); setQ('🧯 pasted error'); setSel(0); setOpen(true);
        }}
        onChange={e => { setPasted(undefined); setQ(e.target.value); setSel(0); setOpen(true); }}
        onFocus={() => { setOpen(true); setFocused(true); }} onBlur={() => { setFocused(false); setTimeout(() => setOpen(false), 150); }}
        onKeyDown={e => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setSel(s => Math.min(s + 1, (asked ? asked.options.length : hits.length) - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setSel(s => Math.max(s - 1, 0)); }
          else if (e.key === 'Enter' && asked?.options[sel]) choose(asked.options[sel]);
          else if (e.key === 'Enter' && hits[sel]) pick(hits[sel]);
          else if (e.key === 'Escape') { setPasted(undefined); setQ(''); setOpen(false); input.current?.blur(); }
        }} />
      {open && q.trim() && (
        <div className="results">
          {asked && asked.hint && <div className="none ask-hint">{asked.hint}</div>}
          {asked && asked.options.map((o, i) => (
            <div key={i} className={`hit ask ${i === sel ? 'sel' : ''}`} onMouseEnter={() => setSel(i)} onMouseDown={() => choose(o)}>
              <span className="ic" style={{ background: '#16a34a' }}>{o.icon}</span>
              <span className="lab">{o.label}</span>
              <span className="sub">{o.sub}</span>
            </div>
          ))}
          {!asked && hits.length === 0 && <div className="none">🤔 Nothing matches “{q}”.<br />Try fewer letters, or part of a file name.</div>}
          {hits.map((h, i) => {
            const n = idx.byId.get(h.id)!;
            return (
              <div key={h.id} className={`hit ${i === sel ? 'sel' : ''}`} onMouseEnter={() => setSel(i)} onMouseDown={() => pick(h)}>
                <span className="ic" style={{ background: colorOf(n) }}>{ICON[h.kind]}</span>
                <span className="lab">{h.label}</span>
                <span className="sub">{h.sub}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
