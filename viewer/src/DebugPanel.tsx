import type { GNode, Index } from './data';

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;

/** "How was this file read?" — the analyzer's raw facts for one file, so you can check what it found and why. */
export function DebugPanel({ file, idx }: { file: GNode; idx: Index }) {
  const raw = file.raw;
  if (!raw)
    return (
      <div className="dbg">
        <div className="dbg-empty">This kind of file isn't read in detail, so there's nothing to show.</div>
      </div>
    );
  const defs = (idx.children.get(file.id) ?? []).map((c) => idx.byId.get(c)!).filter((n) => n.kind === 'symbol');
  const bad = raw.imports.filter((i) => i.unresolved).length;

  const copy = () => {
    try {
      void navigator.clipboard.writeText(
        JSON.stringify(
          { file: file.path, defs: defs.map((d) => ({ name: d.name, kind: d.symKind, line: d.line })), ...raw },
          null,
          2,
        ),
      );
    } catch {
      /* clipboard unavailable */
    }
  };

  return (
    <div className="dbg" onClick={(e) => e.stopPropagation()}>
      <div className="dbg-sum">
        {plural(raw.imports.length, 'import')}
        {bad > 0 && <b className="bad"> ({bad} couldn't be found)</b>} · {plural(defs.length, 'thing')} defined
        {raw.routes.length > 0 && ` · ${plural(raw.routes.length, 'route')}`}
        {raw.calls.length > 0 && ` · ${plural(raw.calls.length, 'API call')}`}
        <button onClick={copy} title="Copy everything below">
          copy
        </button>
      </div>

      {raw.imports.length > 0 && (
        <>
          <div className="dbg-h">What this file imports, and where it points</div>
          {raw.imports.map((i, k) => (
            <div key={k} className={`dbg-row ${i.unresolved ? 'bad' : ''}`}>
              <span className="ln">L{i.line}</span>
              <span className="w">
                {i.spec}
                {i.names.length ? ` { ${i.names.join(', ')} }` : ''}
              </span>
              <span className="r">
                {i.usage && Object.keys(i.usage).length > 0 && (
                  <span className="use">
                    used:{' '}
                    {Object.entries(i.usage)
                      .map(([n, ls]) => `${n} L${ls.slice(0, 8).join(',')}${ls.length > 8 ? '…' : ''}`)
                      .join(' · ')}
                    <br />
                  </span>
                )}
                {i.unresolved
                  ? "⚠ couldn't find this in your project"
                  : i.external
                    ? `${i.stdlib ? 'stdlib' : 'package'}: ${i.external}`
                    : i.dir !== undefined && !i.resolved.length
                      ? `dir ${i.dir || '.'}`
                      : i.resolved.join(', ')}
              </span>
            </div>
          ))}
        </>
      )}

      {raw.mounts.length > 0 && (
        <>
          <div className="dbg-h">Routers mounted under a prefix</div>
          {raw.mounts.map((m, k) => (
            <div key={k} className="dbg-row">
              <span className="ln">L{m.line}</span>
              <span className="w">{m.prefix || '(no prefix)'}</span>
              <span className="r">→ {m.target}</span>
            </div>
          ))}
        </>
      )}

      {raw.routes.length > 0 && (
        <>
          <div className="dbg-h">Server routes (final path)</div>
          {raw.routes.map((r, k) => (
            <div key={k} className="dbg-row">
              <span className="ln">L{r.line}</span>
              <span className="w">
                {r.method} {r.path}
              </span>
              <span className="r">
                {r.written !== r.path ? `written in the code as ${r.written} · ` : ''}
                {r.handler ? `handler ${r.handler}` : 'inline handler'}
              </span>
            </div>
          ))}
        </>
      )}

      {raw.calls.length > 0 && (
        <>
          <div className="dbg-h">Calls to other endpoints</div>
          {raw.calls.map((c, k) => (
            <div key={k} className="dbg-row">
              <span className="ln">L{c.line}</span>
              <span className="w">
                {c.method} {c.path}
              </span>
              <span className="r">{c.heuristic ? 'best guess (through a helper or unknown client)' : 'sure'}</span>
            </div>
          ))}
        </>
      )}
    </div>
  );
}
