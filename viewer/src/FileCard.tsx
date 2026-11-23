import { useContext, useEffect, useMemo, useState } from 'react';
import { Handle, Position, useEdges, useUpdateNodeInternals, type NodeProps, type Node } from '@xyflow/react';
import { colorOf, type GEdge, type GNode, type Index } from './data';
import { FiltersContext } from './filters';
import { ColorModeContext } from './colormode';
import { DebugPanel } from './DebugPanel';
import type { CodeInfo } from './CodeDrawer';

export interface CardData extends Record<string, unknown> {
  idx: Index;
  fileId: string;
  onOpen: (id: string, from?: { fileId: string; handle: string; symbol?: string; quiet?: boolean; heuristic?: boolean }, highlightSym?: string) => void;
  onOpenImporter: (importerId: string, targetId: string) => void;   // open a file that imports `targetId`, to its left
  onClose: (id: string) => void;                                     // remove this box from the canvas
  onCode: (info: CodeInfo) => void;                                  // show source code in the drawer
  onPeek: (p?: { box: string; edge?: string }) => void;              // hovering a row: light up the box (and arrow) it leads to
  highlightSym?: string;   // symbol picked from the search box: expanded and flashed
}

interface Row {
  key: string;
  label: string;           // imported name, or "the whole file"
  targetId: string;
  symbol?: string;         // defined-symbol name in target, when resolved
  lines: number[];
  heuristic: boolean;
  samePkg?: boolean;       // Go: defined in another file of the same package (no import)
}
interface Group { key: string; target?: GNode; external: boolean; rows: Row[] }

const FIRST_VIEW = 4;           // rows shown before the rest is folded away (keeps boxes short)
const PER_GROUP_LIMIT = 4;      // rows shown in an open group before "show N more"

/** The small word after a name: what kind of thing it is. */
const KIND_TAG: Record<string, string> = {
  function: 'func', method: 'method', struct: 'struct', interface: 'interface', type: 'type', class: 'class',
  const: 'const', variable: 'var', enum: 'enum', selector: 'css',
};

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;

function rowTip(r: Row, t?: GNode): string | undefined {
  return [
    t ? (t.kind === 'external' ? `From the ${t.symKind === 'stdlib' ? 'built-in library' : 'package'} ${t.name}` : `From ${t.path}`) : '',
    r.samePkg ? 'Defined in another file of the same Go package, so no import is needed.' : '',
    r.heuristic ? (r.samePkg
      ? 'Best guess: this file also declares its own name like this, so it might be a different one.'
      : 'Best guess: found through a re-export or wildcard, or by reading how a variable was created.') : '',
    r.lines.length > 1 ? `Used on lines ${r.lines.slice(0, 30).join(', ')}${r.lines.length > 30 ? '…' : ''}` : '',
  ].filter(Boolean).join('\n') || undefined;
}

export function FileCard({ id, data }: NodeProps<Node<CardData>>) {
  const { idx, fileId, onOpen, onOpenImporter, onClose, onCode, onPeek, highlightSym } = data;
  const filters = useContext(FiltersContext);
  useContext(ColorModeContext);                      // re-render when the colour mode changes (colours are read via colorOf)
  const file = idx.byId.get(fileId)!;
  const [showDefs, setShowDefs] = useState(!!highlightSym);
  const [stdToggle, setStdToggle] = useState<boolean>();                // built-in libraries group: your choice, else the filter's default
  const stdOpen = stdToggle ?? filters.showStd;
  const [showDbg, setShowDbg] = useState(false);
  const [showUsers, setShowUsers] = useState(false);
  const [toggled, setToggled] = useState<Record<string, boolean>>({});   // group key -> open?  (overrides the default)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({}); // group key -> show every row
  const [flatAll, setFlatAll] = useState(false);                          // flat list: show every row
  const showInside = filters.showInside || !!highlightSym;               // a symbol picked in the search box always shows where it is
  const importers = (idx.importedBy.get(fileId) ?? []).filter(e => idx.byId.get(e.from)?.kind === 'file' && (filters.showSamePkg || !e.samePkg));
  const update = useUpdateNodeInternals();
  // symbols in THIS file that another open box points at: always shown, so the edge lands on the real row
  const linked = useEdges().filter(e => e.target === id && e.targetHandle && e.targetHandle !== 't:file').map(e => e.targetHandle!.slice(2));
  const linkedKey = [...new Set(linked)].sort().join(',');

  const { rows, defs } = useMemo(() => {
    const rows: Row[] = [];
    // 1) one row per imported symbol we could pin to its definition
    const covered = new Set<string>();
    for (const u of idx.uses.get(fileId) ?? []) {
      const s = idx.byId.get(u.to);
      if (!s) continue;
      covered.add(s.name);
      rows.push({ key: u.to, label: s.name, targetId: `file:${s.path}`, symbol: s.name, lines: u.lines ?? [], heuristic: u.confidence === 'heuristic', samePkg: u.samePkg });
    }
    // 2) imports (or parts of imports) we couldn't resolve to a definition: whole-module, default, external, etc.
    for (const e of idx.imports.get(fileId) ?? []) {
      if (!idx.byId.has(e.to)) continue;
      const rest = (e.names ?? []).filter(n => !covered.has(n));
      if ((e.names ?? []).length > 0 && rest.length === 0) continue;
      if ((e.names ?? []).length === 0 && rows.some(r => r.targetId === e.to)) continue; // e.g. <link> already shown via its .class rows
      rows.push({ key: `${e.to}#mod`, label: rest.length ? rest.join(', ') : 'the whole file', targetId: e.to, lines: e.lines ?? [], heuristic: e.confidence === 'heuristic' });
    }
    rows.sort((a, b) => (a.lines[0] ?? 0) - (b.lines[0] ?? 0));
    // in the order they're written in the file (the graph itself is stored alphabetically)
    const defs = (idx.children.get(fileId) ?? []).map(c => idx.byId.get(c)!).filter(n => n.kind === 'symbol')
      .sort((a, b) => (a.line ?? 0) - (b.line ?? 0) || a.name.localeCompare(b.name));
    return { rows, defs };
  }, [idx, fileId]);

  const color = colorOf(file);
  const isStd = (r: Row) => idx.byId.get(r.targetId)?.symKind === 'stdlib';
  const visibleRows = rows.filter(r => {
    if (r.samePkg && !filters.showSamePkg) return false;
    const t = idx.byId.get(r.targetId);
    if (t?.kind === 'external') return t.symKind === 'stdlib' ? false : filters.showExternal;   // built-ins live in their own group below
    return true;
  });
  const stdRows = rows.filter(isStd);

  // group rows by where they come from, in order of first appearance in the file
  const groups = useMemo(() => {
    const m = new Map<string, Group>();
    for (const r of visibleRows) {
      const t = idx.byId.get(r.targetId);
      (m.get(r.targetId) ?? m.set(r.targetId, { key: r.targetId, target: t, external: t?.kind === 'external', rows: [] }).get(r.targetId)!).rows.push(r);
    }
    return [...m.values()];
  }, [idx, visibleRows.map(r => r.key).join('|')]); // eslint-disable-line react-hooks/exhaustive-deps

  // small first view: groups open while there is budget (4 rows), each open group shows its first 4 rows; click a header to fold or unfold
  const defaultOpen = useMemo(() => {
    const open = new Set<string>(); let left = FIRST_VIEW;
    for (const g of groups) if (left > 0) { open.add(g.key); left -= Math.min(g.rows.length, PER_GROUP_LIMIT); }   // open while there's budget; an open group shows its first 4 rows
    return open;
  }, [groups]);
  const isOpen = (g: Group) => toggled[g.key] ?? defaultOpen.has(g.key);
  const shownRows = (g: Group) => (!isOpen(g) ? [] : expanded[g.key] ? g.rows : g.rows.slice(0, PER_GROUP_LIMIT));

  // handles of rows that aren't on screen (folded away) still have to exist, so existing edges don't vanish
  const sig = groups.map(g => `${g.key}:${isOpen(g)}:${expanded[g.key] ? 1 : 0}`).join('|');
  useEffect(() => { update(id); }, [sig, linkedKey, showDefs, showUsers, showDbg, showInside, filters.showUsedBy, filters.groupByFile, flatAll, stdOpen, stdRows.length, filters.showStd, filters.showExternal, filters.showSamePkg, id, update]);

  // "Uses 43 things from 7 files": a quick sense of how much this file leans on the rest of the project
  const nFiles = groups.filter(g => !g.external).length, nPkgs = groups.filter(g => g.external).length;
  const summary = visibleRows.length === 0 ? 'Uses from other files'
    : `Uses ${plural(visibleRows.length, 'thing')} from ${[nFiles && plural(nFiles, 'file'), nPkgs && plural(nPkgs, 'package')].filter(Boolean).join(' and ')}`;
  const summaryTip = groups.map(g => `${g.external ? '📦 ' : ''}${g.target?.name ?? '?'} (${g.rows.length})`).join('\n') || undefined;
  const tagOf = (r: Row) => (r.key.startsWith('sym:') ? KIND_TAG[idx.byId.get(r.key)?.symKind ?? ''] : undefined);
  const Lead = ({ r, children }: { r: Row; children?: React.ReactNode }) => {                // name + kind tag + best-guess chip
    const tag = tagOf(r);
    return <span className="lead"><span className="name">{r.label}</span>{tag && <span className={`tag k-${tag}`}>{tag}</span>}{children}{r.heuristic && <span className="guess">best guess</span>}</span>;
  };
  const peekProps = (r: Row) => idx.byId.get(r.targetId)?.kind === 'file'
    ? { onMouseEnter: () => onPeek({ box: r.targetId, edge: `${id}:s:${r.key}->${r.targetId}` }), onMouseLeave: () => onPeek(undefined) } : {};
  /** `</>` on a row: the code of what it points at, next to the lines in THIS file that use it. */
  const showCode = (r: Row) => onCode({ fileId: r.targetId, symbolId: r.key.startsWith('sym:') ? r.key : undefined, callerId: id, callLines: r.lines });
  const CodeBtn = ({ r }: { r: Row }) => idx.byId.get(r.targetId)?.kind === 'file'
    ? <button className="codebtn" title="Show the code" onClick={e => { e.stopPropagation(); showCode(r); }}>{'</>'}</button> : null;
  const openRow = (r: Row, quiet = false) => { const t = idx.byId.get(r.targetId); if (t?.kind === 'file') onOpen(r.targetId, { fileId: id, handle: `s:${r.key}`, symbol: r.symbol, quiet, heuristic: r.heuristic }); };
  const usesText = (r: Row) => r.lines.length > 1 ? `×${r.lines.length} · line ${r.lines[0]}` : r.lines.length ? `line ${r.lines[0]}` : '';
  const kindName = (e: GEdge) => idx.byId.get(e.from)!;

  return (
    <div className="card" style={{ borderColor: color }}>
      <Handle id="t:file" type="target" position={Position.Left} style={{ background: color, top: 22 }} />
      <Handle id="s:head" type="source" position={Position.Right} style={{ opacity: 0, top: 22 }} />
      <div className="card-head" style={{ background: color }}>
        <b title={file.name}>{file.name}</b>
        <span className="meta">
          {file.loc ?? '?'} lines
          <button className="open-all" title="How did codemap read this file?" onClick={() => setShowDbg(v => !v)}>{showDbg ? 'hide ⓘ' : 'ⓘ'}</button>
          <button className="open-all" title="Open every file this one uses things from"
            onClick={() => visibleRows.filter(r => idx.byId.get(r.targetId)?.kind === 'file').forEach(r => openRow(r, true))}>open all</button>
          <button className="open-all close" title="Close this box" onClick={() => onClose(id)}>✕</button>
        </span>
      </div>
      <div className="card-path" title={file.path}>
        {file.path}
        {/* the "What's inside" list is optional; edges that point at a symbol still need a place to land, so park hidden handles here */}
        {!showInside && defs.filter(d => !linkedKey.split(',').includes(d.name)).map(d => (
          <Handle key={d.id} id={`t:${d.name}`} type="target" position={Position.Left} style={{ background: color, opacity: 0 }} />
        ))}
      </div>
      {showDbg && <DebugPanel file={file} idx={idx} />}

      <div className="sect" title={summaryTip}>{summary}</div>
      {visibleRows.length === 0 && <div className="empty">Nothing here: this file stands on its own. 🎉</div>}
      {!filters.groupByFile && (() => {
        const shown = flatAll ? visibleRows : visibleRows.slice(0, FIRST_VIEW);
        const shownKeys = new Set(shown.map(r => r.key));
        return (
          <div className="grp flat">
            {shown.map(r => {
              const t = idx.byId.get(r.targetId), ext = t?.kind === 'external';
              return (
                <div key={r.key} className={`row flatrow ${ext ? 'ext' : 'link'}`} title={rowTip(r, t)} onClick={() => openRow(r)} {...peekProps(r)}>
                  <span className="dot" style={{ background: t ? colorOf(t) : '#94a3b8' }} />
                  <Lead r={r} />
                  <span className="from">{[ext ? `📦 ${t?.name}` : filters.showSource ? t?.name : '', usesText(r)].filter(Boolean).join(' · ')}</span>
                  <CodeBtn r={r} />
                  {!ext && <Handle id={`s:${r.key}`} type="source" position={Position.Right} style={{ background: colorOf(t!) }} />}
                </div>
              );
            })}
            {visibleRows.length > FIRST_VIEW && <div className="more" onClick={() => setFlatAll(v => !v)}>{flatAll ? 'show fewer' : `+ show ${visibleRows.length - shown.length} more`}</div>}
            {/* rows that are folded away keep a (hidden) handle here so their edges stay attached */}
            <span className="park">{visibleRows.filter(r => !shownKeys.has(r.key) && idx.byId.get(r.targetId)?.kind === 'file')
              .map(r => <Handle key={r.key} id={`s:${r.key}`} type="source" position={Position.Right} style={{ opacity: 0 }} />)}</span>
          </div>
        );
      })()}
      {filters.groupByFile && groups.map(g => {
        const open = isOpen(g), shown = shownRows(g), shownKeys = new Set(shown.map(r => r.key));
        const hidden = g.rows.filter(r => !shownKeys.has(r.key));
        const t = g.target;
        return (
          <div className="grp" key={g.key}>
            <div className="grp-head" onClick={() => setToggled(s => ({ ...s, [g.key]: !open }))} title={open ? 'Click to fold' : 'Click to unfold'}>
              <span className="dot" style={{ background: t ? colorOf(t) : '#94a3b8' }} />
              <span className="nm">{g.external ? `📦 ${t?.name}` : t?.name}</span>
              {!g.external && <span className="where">{t?.path}</span>}
              <span className="n">{g.rows.length}</span>
              <span className="chev">{open ? '▾' : '▸'}</span>
              {/* handles of rows that are folded away park here so their edges keep a place to attach */}
              {!g.external && hidden.map(r => <Handle key={r.key} id={`s:${r.key}`} type="source" position={Position.Right} style={{ background: colorOf(t!), opacity: 0 }} />)}
            </div>
            {open && (
              <div className="grp-rows">
                {shown.map(r => (
                  <div key={r.key} className={`row ${g.external ? 'ext' : 'link'}`} title={rowTip(r, t)} onClick={() => openRow(r)} {...peekProps(r)}>
                    <Lead r={r} />
                    <span className="from">{usesText(r)}</span>
                    <CodeBtn r={r} />
                    {!g.external && <Handle id={`s:${r.key}`} type="source" position={Position.Right} style={{ background: colorOf(t!) }} />}
                  </div>
                ))}
                {g.rows.length > PER_GROUP_LIMIT && (
                  <div className="more" onClick={() => setExpanded(s => ({ ...s, [g.key]: !s[g.key] }))}>{expanded[g.key] ? 'show fewer' : `+ show ${g.rows.length - shown.length} more`}</div>
                )}
              </div>
            )}
          </div>
        );
      })}
      {stdRows.length > 0 && (
        <div className="grp stdgrp">
          <div className="grp-head" onClick={() => setStdToggle(!stdOpen)} title={stdOpen ? 'Click to fold' : 'Click to show'}>
            <span className="nm">📚 Built-in libraries</span>
            <span className="n">{stdRows.length}</span><span className="chev">{stdOpen ? '▾' : '▸'}</span>
          </div>
          {stdOpen && <div className="grp-rows">{stdRows.map(r => (
            <div key={r.key} className="row ext" title={rowTip(r, idx.byId.get(r.targetId))}>
              <span className="lead"><span className="name">{idx.byId.get(r.targetId)?.name}</span></span><span className="from">{usesText(r)}</span>
            </div>
          ))}</div>}
        </div>
      )}

      {!showDefs && defs.filter(d => linkedKey.split(',').includes(d.name)).map(d => (
        <div key={d.id} className="row def hit" title="This is where an arrow from another box lands">
          <span className="lead"><span className="name">{d.name}</span>{KIND_TAG[d.symKind ?? ''] && <span className={`tag k-${KIND_TAG[d.symKind ?? '']}`}>{KIND_TAG[d.symKind ?? '']}</span>}</span><span className="from">{d.line ? `line ${d.line}` : ''}</span>
          <button className="codebtn" title="Show the code" onClick={() => onCode({ fileId, symbolId: d.id })}>{'</>'}</button>
          <Handle id={`t:${d.name}`} type="target" position={Position.Left} style={{ background: color }} />
        </div>
      ))}
      {filters.showUsedBy && importers.length > 0 && <>
        <div className="toggle" onClick={() => setShowUsers(v => !v)}>
          {showUsers ? '▾' : '▸'} Used by {plural(importers.length, 'file')}
        </div>
        {showUsers && importers.map(e => (
          <div key={e.from} className="row link user" onClick={() => onOpenImporter(e.from, fileId)}
            title="Opens that file on the left, with an arrow pointing here">
            <span className="name">{kindName(e).name}</span>
            <span className="from">{(e.names ?? []).slice(0, 3).join(', ')}{(e.names?.length ?? 0) > 3 ? '…' : ''}</span>
          </div>
        ))}
      </>}
      {showInside && <>
      <div className="toggle" onClick={() => setShowDefs(v => !v)}>
          {showDefs ? '▾' : '▸'} What's inside ({defs.length})
          {!showDefs && defs.filter(d => !linkedKey.split(',').includes(d.name)).map(d => (
            <Handle key={d.id} id={`t:${d.name}`} type="target" position={Position.Left} style={{ background: color, opacity: 0 }} />
          ))}
        </div>
        {showDefs && defs.map(d => (
          <div key={d.id} ref={el => { if (el && d.name === highlightSym) el.scrollIntoView({ block: 'nearest' }); }}
            className={`row def ${d.name === highlightSym ? 'flash' : ''}`}>
            <span className="lead"><span className="name">{d.name}</span>{KIND_TAG[d.symKind ?? ''] && <span className={`tag k-${KIND_TAG[d.symKind ?? '']}`}>{KIND_TAG[d.symKind ?? '']}</span>}</span><span className="from">{d.line ? `line ${d.line}` : ''}</span>
            <button className="codebtn" title="Show the code" onClick={() => onCode({ fileId, symbolId: d.id })}>{'</>'}</button>
            <Handle id={`t:${d.name}`} type="target" position={Position.Left} style={{ background: color }} />
          </div>
        ))}
      </>}
    </div>
  );
}
