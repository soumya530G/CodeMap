import { useEffect, useMemo, useRef, useState } from 'react';
import { colorOf, type Index } from './data';
import { buildItems, search, type Hit } from './search';

const ICON = { file: '📄', symbol: 'ƒ', dir: '📁', endpoint: '🌐' } as const;

export function SearchBox({ idx, onPick }: { idx: Index; onPick: (h: Hit) => void }) {
  const items = useMemo(() => buildItems(idx.g), [idx]);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const hits = useMemo(() => search(items, q), [items, q]);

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

  const pick = (h: Hit) => { onPick(h); setOpen(false); setQ(''); input.current?.blur(); };

  return (
    <div className="search">
      <input ref={input} value={q} placeholder="Search for a file, function, folder or endpoint…  (press / )"
        onChange={e => { setQ(e.target.value); setSel(0); setOpen(true); }}
        onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={e => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setSel(s => Math.min(s + 1, hits.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setSel(s => Math.max(s - 1, 0)); }
          else if (e.key === 'Enter' && hits[sel]) pick(hits[sel]);
          else if (e.key === 'Escape') { setQ(''); setOpen(false); input.current?.blur(); }
        }} />
      {open && q.trim() && (
        <div className="results">
          {hits.length === 0 && <div className="none">🤔 Nothing matches “{q}”.<br />Try fewer letters, or part of a file name.</div>}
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
