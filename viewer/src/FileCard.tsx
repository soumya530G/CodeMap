import { Fragment, useContext, useEffect, useMemo, useState } from 'react';
import { Handle, Position, useEdges, useUpdateNodeInternals, type NodeProps, type Node } from '@xyflow/react';
import { ChangesContext } from './changes';
import { colorOf, type GEdge, type GNode, type Index } from './data';
import { FiltersContext } from './filters';
import { DebugPanel } from './DebugPanel';
import type { CodeInfo } from './CodeDrawer';
import { buildRows, type Row } from './rows';

export interface CardData extends Record<string, unknown> {
  idx: Index;
  fileId: string;
  onOpen: (
    id: string,
    from?: { fileId: string; handle: string; symbol?: string; quiet?: boolean; heuristic?: boolean },
    highlightSym?: string,
  ) => void;
  onOpenImporter: (importerId: string, targetId: string) => void; // open a file that imports `targetId`, to its left
  onClose: (id: string) => void; // remove this box from the canvas
  onBlast?: (id: string) => void; // 💥 on a row: what breaks if I change what this row points at
  onExpand: (id: string) => void; // "open all": open every file this box uses (the canvas asks first when it's a lot)
  onCode: (info: CodeInfo) => void; // show source code in the drawer
  onPeek: (p?: { box: string; edge?: string }) => void; // hovering a row: light up the box (and arrow) it leads to
  highlightSym?: string; // symbol picked from the search box: expanded and flashed
}

interface Group {
  key: string;
  target?: GNode;
  external: boolean;
  rows: Row[];
}
/** A library this file imports (one row per package, however many import lines it took). */
interface Pkg {
  id: string;
  name: string;
  std: boolean;
  names: string[];
  lines: number[];
}

const FIRST_VIEW = 4; // rows shown before the rest is folded away (keeps boxes short)
const PER_GROUP_LIMIT = 4; // rows shown in an open group before "show N more"

/** The small word after a name: what kind of thing it is. */
const KIND_TAG: Record<string, string> = {
  function: 'func',
  method: 'method',
  struct: 'struct',
  interface: 'interface',
  type: 'type',
  class: 'class',
  const: 'const',
  variable: 'var',
  enum: 'enum',
  selector: 'css',
};

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;

function rowTip(r: Row, t?: GNode): string | undefined {
  return (
    [
      t
        ? t.kind === 'external'
          ? `From the ${t.symKind === 'stdlib' ? 'built-in library' : 'package'} ${t.name}`
          : `From ${t.path}`
        : '',
      r.samePkg ? 'Defined in another file of the same Go package, so no import is needed.' : '',
      r.heuristic
        ? r.samePkg
          ? 'Inferred: this file also declares its own name like this, so it might be a different one.'
          : 'Inferred: found through a re-export or wildcard, or from how a variable was created (a call like w = Widget(), not a written type), so it is likely, not proven.'
        : '',
      r.lines.length > 1 ? `Used on lines ${r.lines.slice(0, 30).join(', ')}${r.lines.length > 30 ? '…' : ''}` : '',
    ]
      .filter(Boolean)
      .join('\n') || undefined
  );
}

export function FileCard({ id, data }: NodeProps<Node<CardData>>) {
  const { idx, fileId, onOpen, onOpenImporter, onClose, onExpand, onCode, onPeek, onBlast, highlightSym } = data;
  const filters = useContext(FiltersContext);
  const file = idx.byId.get(fileId)!;
  const [showDefs, setShowDefs] = useState(!!highlightSym);
  const [pkgOpen, setPkgOpen] = useState(false); // the 📦 Packages list: folded until you ask
  const [pkgNames, setPkgNames] = useState<Record<string, boolean>>({}); // package id -> showing the full list of imported names?
  const [showDbg, setShowDbg] = useState(false);
  const [showUsers, setShowUsers] = useState(false);
  const [toggled, setToggled] = useState<Record<string, boolean>>({}); // group key -> open?  (overrides the default)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({}); // group key -> show every row
  const [flatAll, setFlatAll] = useState(false); // flat list: show every row
  const showInside = filters.showInside || !!highlightSym; // a symbol picked in the search box always shows where it is
  const importers = (idx.importedBy.get(fileId) ?? []).filter(
    (e) => idx.byId.get(e.from)?.kind === 'file' && (filters.showSamePkg || !e.samePkg),
  );
  const update = useUpdateNodeInternals();
  // symbols in THIS file that another open box points at: always shown, so the edge lands on the real row
  const chg = useContext(ChangesContext);
  const fileChange = chg.on ? chg.files.get(fileId) : undefined; // 🔀 Changes: how this file changed
  const symChange = (id: string) => (chg.on ? chg.syms.get(id) : undefined);
  const allEdges = useEdges();
  const linked = allEdges
    .filter((e) => e.target === id && e.targetHandle && e.targetHandle !== 't:file')
    .map((e) => e.targetHandle!.slice(2));
  const linkedKey = [...new Set(linked)].sort().join(',');

  const { rows, defs } = useMemo(() => {
    const rows = buildRows(idx, fileId);
    // in the order they're written in the file (the graph itself is stored alphabetically)
    const defs = (idx.children.get(fileId) ?? [])
      .map((c) => idx.byId.get(c)!)
      .filter((n) => n.kind === 'symbol')
      .sort((a, b) => (a.line ?? 0) - (b.line ?? 0) || a.name.localeCompare(b.name));
    return { rows, defs };
  }, [idx, fileId]);

  const color = colorOf(file);
  // the main list is only what you can follow: rows that lead to a file of this project (libraries get their own list below)
  const visibleRows = rows.filter(
    (r) => !(r.samePkg && !filters.showSamePkg) && idx.byId.get(r.targetId)?.kind !== 'external',
  );
  // libraries, one row per package: third-party packages and (if ticked) the language's built-ins
  const pkgs = useMemo(() => {
    const m = new Map<string, Pkg>();
    for (const r of rows) {
      const t = idx.byId.get(r.targetId);
      if (t?.kind !== 'external') continue;
      const std = t.symKind === 'stdlib';
      if (std ? !filters.showStd : !filters.showExternal) continue;
      const p = m.get(t.id) ?? m.set(t.id, { id: t.id, name: t.name, std, names: [], lines: [] }).get(t.id)!;
      if (r.label !== 'the whole file')
        for (const n of r.label
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean))
          if (!p.names.includes(n)) p.names.push(n);
      for (const l of r.lines) if (!p.lines.includes(l)) p.lines.push(l);
    }
    for (const p of m.values()) p.lines.sort((a, b) => a - b);
    return [...m.values()].sort((a, b) => (a.lines[0] ?? 0) - (b.lines[0] ?? 0));
  }, [idx, rows, filters.showStd, filters.showExternal]);

  // group rows by where they come from, in order of first appearance in the file
  const groups = useMemo(() => {
    const m = new Map<string, Group>();
    for (const r of visibleRows) {
      const t = idx.byId.get(r.targetId);
      (
        m.get(r.targetId) ??
        m.set(r.targetId, { key: r.targetId, target: t, external: t?.kind === 'external', rows: [] }).get(r.targetId)!
      ).rows.push(r);
    }
    return [...m.values()];
  }, [idx, visibleRows.map((r) => r.key).join('|')]); // eslint-disable-line react-hooks/exhaustive-deps

  // small first view: groups open while there is budget (4 rows), each open group shows its first 4 rows; click a header to fold or unfold
  const defaultOpen = useMemo(() => {
    const open = new Set<string>();
    let left = FIRST_VIEW;
    for (const g of groups)
      if (left > 0) {
        open.add(g.key);
        left -= Math.min(g.rows.length, PER_GROUP_LIMIT);
      } // open while there's budget; an open group shows its first 4 rows
    return open;
  }, [groups]);
  const isOpen = (g: Group) => toggled[g.key] ?? defaultOpen.has(g.key);
  const shownRows = (g: Group) => (!isOpen(g) ? [] : expanded[g.key] ? g.rows : g.rows.slice(0, PER_GROUP_LIMIT));

  // handles of rows that aren't on screen (folded away) still have to exist, so existing edges don't vanish
  const sig = groups.map((g) => `${g.key}:${isOpen(g)}:${expanded[g.key] ? 1 : 0}`).join('|');
  useEffect(() => {
    update(id);
  }, [
    sig,
    linkedKey,
    showDefs,
    showUsers,
    showDbg,
    showInside,
    filters.showUsedBy,
    filters.groupByFile,
    flatAll,
    pkgOpen,
    pkgs.length,
    filters.showStd,
    filters.showExternal,
    filters.showSamePkg,
    id,
    update,
  ]);

  // "Uses 43 things from 7 files": a quick sense of how much this file leans on the rest of the project
  const summary =
    visibleRows.length === 0
      ? 'Uses from other files'
      : `Uses ${plural(visibleRows.length, 'thing')} from ${plural(groups.length, 'file')}`;
  const summaryTip = groups.map((g) => `${g.target?.name ?? '?'} (${g.rows.length})`).join('\n') || undefined;
  const tagOf = (r: Row) => (r.key.startsWith('sym:') ? KIND_TAG[idx.byId.get(r.key)?.symKind ?? ''] : undefined);
  const Lead = ({ r, children }: { r: Row; children?: React.ReactNode }) => {
    // name + kind tag + best-guess chip
    const tag = tagOf(r);
    return (
      <span className="lead">
        <span className="name">{r.label}</span>
        {tag && <span className={`tag k-${tag}`}>{tag}</span>}
        {children}
        {r.heuristic && <span className="guess">inferred</span>}
      </span>
    );
  };
  const peekProps = (r: Row) =>
    idx.byId.get(r.targetId)?.kind === 'file'
      ? {
          onMouseEnter: () => onPeek({ box: r.targetId, edge: `${id}:s:${r.key}->${r.targetId}` }),
          onMouseLeave: () => onPeek(undefined),
        }
      : {};
  /** `</>` on a row: the code of what it points at, next to the lines in THIS file that use it. */
  const showCode = (r: Row) =>
    onCode({
      fileId: r.targetId,
      symbolId: r.key.startsWith('sym:') ? r.key : undefined,
      callerId: id,
      callLines: r.lines,
    });
  const CodeBtn = ({ r }: { r: Row }) =>
    idx.byId.get(r.targetId)?.kind === 'file' ? (
      <button
        className="codebtn"
        title="Show the code"
        onClick={(e) => {
          e.stopPropagation();
          showCode(r);
        }}
      >
        {'</>'}
      </button>
    ) : null;
  /** 💥 on a row: what breaks if I change what the row points at (the function, or the whole file). */
  const BlastBtn = ({ target }: { target: string }) =>
    onBlast ? (
      <button
        className="codebtn blastbtn"
        title="What breaks if I change this?"
        aria-label="What breaks if I change this?"
        onClick={(e) => {
          e.stopPropagation();
          onBlast(target);
        }}
      >
        💥
      </button>
    ) : null;
  const rowTarget = (r: Row) => (r.key.startsWith('sym:') ? r.key : r.targetId);
  const openRow = (r: Row, quiet = false) => {
    const t = idx.byId.get(r.targetId);
    if (t?.kind === 'file')
      onOpen(r.targetId, { fileId: id, handle: `s:${r.key}`, symbol: r.symbol, quiet, heuristic: r.heuristic });
  };
  /** Where something is: only when "Line numbers" is ticked (the how-many-times count stays; hovering a row still lists the lines). */
  const lineAt = (n?: number) => (filters.showLines && n ? `line ${n}` : '');
  const usesText = (r: Row) =>
    (r.lines.length > 1 ? [`×${r.lines.length}`, lineAt(r.lines[0])] : [lineAt(r.lines[0])])
      .filter(Boolean)
      .join(' · ');
  const pkgUses = (p: Pkg) =>
    (p.lines.length > 1 ? [`×${p.lines.length}`, lineAt(p.lines[0])] : [lineAt(p.lines[0])])
      .filter(Boolean)
      .join(' · ');
  const kindName = (e: GEdge) => idx.byId.get(e.from)!;
  // "open all" is pointless once every file this box uses is on the canvas with its arrow: then the button says so
  const openable = visibleRows.filter((r) => idx.byId.get(r.targetId)?.kind === 'file' && r.targetId !== fileId);
  const allOpen =
    openable.length > 0 && openable.every((r) => allEdges.some((e) => e.id === `${fileId}:s:${r.key}->${r.targetId}`));
  const toOpen = new Set(
    openable
      .filter((r) => !allEdges.some((e) => e.id === `${fileId}:s:${r.key}->${r.targetId}`))
      .map((r) => r.targetId),
  ).size; // how many files "open all" would add
  const landed = defs.filter((d) => linkedKey.split(',').includes(d.name)); // what an arrow from another box points at (shown even when "Defined here" is off)

  return (
    <div className="card" style={{ borderColor: color }}>
      <Handle id="t:file" type="target" position={Position.Left} style={{ opacity: 0, top: 22 }} />
      <Handle id="s:head" type="source" position={Position.Right} style={{ opacity: 0, top: 22 }} />
      <div className="card-head" style={{ background: color }}>
        <b title={file.name}>{file.name}</b>
        {fileChange && (
          <span
            className={`chg-badge ${fileChange}`}
            title={`${fileChange === 'added' ? 'New' : fileChange === 'renamed' ? 'Renamed' : 'Edited'} in this change`}
          >
            {fileChange === 'added' ? 'NEW' : fileChange === 'renamed' ? 'MOVED' : 'EDITED'}
          </span>
        )}
        <span className="meta">
          {filters.showLines && `${file.loc ?? '?'} lines`}
          <button
            className="open-all codebtn-head"
            title="Open the whole file"
            aria-label="Open the whole file"
            onClick={() => onCode({ fileId })}
          >
            {'</>'}
          </button>
          {filters.showDebug && (
            <button className="open-all" title="What CodeMap found in this file" onClick={() => setShowDbg((v) => !v)}>
              {showDbg ? 'hide ⓘ' : 'ⓘ'}
            </button>
          )}
          <button
            className="open-all"
            disabled={openable.length === 0 || allOpen}
            title={
              openable.length === 0
                ? "Nothing to open: this file doesn't use other files of the project"
                : allOpen
                  ? 'Everything this file uses is already open'
                  : `Open the ${toOpen} file${toOpen === 1 ? '' : 's'} this one uses`
            }
            onClick={() => onExpand(id)}
          >
            {allOpen ? '✓ all open' : toOpen > 0 ? `open all (${toOpen})` : 'open all'}
          </button>
          <button className="open-all close" title="Close this box" onClick={() => onClose(id)}>
            ✕
          </button>
        </span>
      </div>
      <div className="card-path" title={file.path}>
        {file.path}
        {/* the "Defined here" list is optional; edges that point at a symbol still need a place to land, so park hidden handles here */}
        {!showInside &&
          defs
            .filter((d) => !linkedKey.split(',').includes(d.name))
            .map((d) => (
              <Handle
                key={d.id}
                id={`t:${d.name}`}
                type="target"
                position={Position.Left}
                style={{ background: color, opacity: 0 }}
              />
            ))}
      </div>
      {filters.showDebug && showDbg && <DebugPanel file={file} idx={idx} />}

      <div className="sect" title={summaryTip}>
        {summary}
      </div>
      {visibleRows.length === 0 && <div className="empty">Nothing here: this file stands on its own. 🎉</div>}
      {!filters.groupByFile &&
        visibleRows.length > 0 &&
        (() => {
          // (nothing to list: no empty rounded strip, the note above says so)
          const shown = flatAll ? visibleRows : visibleRows.slice(0, FIRST_VIEW);
          const shownKeys = new Set(shown.map((r) => r.key));
          return (
            <div className="grp flat">
              {shown.map((r) => {
                const t = idx.byId.get(r.targetId);
                return (
                  <div
                    key={r.key}
                    className={`row flatrow link ${symChange(r.key) ? `chg-${symChange(r.key)}` : ''}`}
                    title={rowTip(r, t)}
                    onClick={() => openRow(r)}
                    {...peekProps(r)}
                  >
                    <Lead r={r} />
                    <span className="from">
                      {[filters.showSource ? t?.name : '', usesText(r)].filter(Boolean).join(' · ')}
                    </span>
                    <CodeBtn r={r} />
                    <BlastBtn target={rowTarget(r)} />
                    <Handle
                      id={`s:${r.key}`}
                      type="source"
                      position={Position.Right}
                      style={{ background: colorOf(t!) }}
                    />
                  </div>
                );
              })}
              {visibleRows.length > FIRST_VIEW && (
                <div className="more" onClick={() => setFlatAll((v) => !v)}>
                  {flatAll ? 'show fewer' : `+ show ${visibleRows.length - shown.length} more`}
                  {/* rows that are folded away keep a (hidden) handle on this line, so their arrows start HERE (where you can see them go) */}
                  <span className="park">
                    {visibleRows
                      .filter((r) => !shownKeys.has(r.key) && idx.byId.get(r.targetId)?.kind === 'file')
                      .map((r) => (
                        <Handle
                          key={r.key}
                          id={`s:${r.key}`}
                          type="source"
                          position={Position.Right}
                          style={{ opacity: 0 }}
                        />
                      ))}
                  </span>
                </div>
              )}
            </div>
          );
        })()}
      {filters.groupByFile &&
        groups.map((g) => {
          const open = isOpen(g),
            shown = shownRows(g),
            shownKeys = new Set(shown.map((r) => r.key));
          const hidden = g.rows.filter((r) => !shownKeys.has(r.key));
          const t = g.target;
          return (
            <div className="grp" key={g.key}>
              <div
                className="grp-head"
                onClick={() => setToggled((s) => ({ ...s, [g.key]: !open }))}
                title={open ? 'Click to fold' : 'Click to unfold'}
              >
                <span className="dot" style={{ background: t ? colorOf(t) : '#94a3b8' }} />
                <span className="nm">{g.external ? `📦 ${t?.name}` : t?.name}</span>
                {!g.external && <span className="where">{t?.path}</span>}
                <span className="n">{g.rows.length}</span>
                <span className="chev">{open ? '▾' : '▸'}</span>
                {/* handles of rows that are folded away park here so their edges keep a place to attach */}
                {!g.external &&
                  hidden.map((r) => (
                    <Handle
                      key={r.key}
                      id={`s:${r.key}`}
                      type="source"
                      position={Position.Right}
                      style={{ background: colorOf(t!), opacity: 0 }}
                    />
                  ))}
              </div>
              {open && (
                <div className="grp-rows">
                  {shown.map((r) => (
                    <div
                      key={r.key}
                      className={`row ${g.external ? 'ext' : 'link'}`}
                      title={rowTip(r, t)}
                      onClick={() => openRow(r)}
                      {...peekProps(r)}
                    >
                      <Lead r={r} />
                      <span className="from">{usesText(r)}</span>
                      <CodeBtn r={r} />
                      <BlastBtn target={rowTarget(r)} />
                      {!g.external && (
                        <Handle
                          id={`s:${r.key}`}
                          type="source"
                          position={Position.Right}
                          style={{ background: colorOf(t!) }}
                        />
                      )}
                    </div>
                  ))}
                  {g.rows.length > PER_GROUP_LIMIT && (
                    <div className="more" onClick={() => setExpanded((s) => ({ ...s, [g.key]: !s[g.key] }))}>
                      {expanded[g.key] ? 'show fewer' : `+ show ${g.rows.length - shown.length} more`}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      {pkgs.length > 0 && (
        <div className="grp pkgs">
          <div
            className="grp-head"
            onClick={() => setPkgOpen((v) => !v)}
            title="Libraries this file imports from outside your project (nothing to open: they are not part of it)"
          >
            <span className="nm">📦 Packages</span>
            <span className="n">{pkgs.length}</span>
            <span className="chev">{pkgOpen ? '▾' : '▸'}</span>
          </div>
          {pkgOpen && (
            <div className="grp-rows">
              {pkgs.map((p) => (
                <Fragment key={p.id}>
                  <div
                    className="row ext pkgrow"
                    onClick={() => setPkgNames((s) => ({ ...s, [p.id]: !s[p.id] }))}
                    title={`${p.std ? 'Built-in library' : 'Package'} ${p.name}${p.names.length ? `\nImports: ${p.names.join(', ')}` : ''}\nClick to ${pkgNames[p.id] ? 'hide' : 'show'} the names`}
                  >
                    <span className="lead">
                      <span className="name">{p.name}</span>
                      {p.std && <span className="tag k-lib">built-in</span>}
                      {p.names.length > 0 && <span className="npk">{plural(p.names.length, 'name')}</span>}
                    </span>
                    <span className="from">{pkgUses(p)}</span>
                    <button
                      className="codebtn"
                      title="Show where this file uses it"
                      onClick={(e) => {
                        e.stopPropagation();
                        onCode({ fileId, callerId: fileId, callLines: p.lines, package: p.name });
                      }}
                    >
                      {'</>'}
                    </button>
                  </div>
                  {pkgNames[p.id] && (
                    <div className="pkgnames">
                      {p.names.length ? (
                        p.names.map((n) => (
                          <span key={n} className="pn">
                            {n}
                          </span>
                        ))
                      ) : (
                        <span className="pn whole">the whole package</span>
                      )}
                    </div>
                  )}
                </Fragment>
              ))}
            </div>
          )}
        </div>
      )}

      {!showDefs && landed.length > 0 && (
        <div className="grp panel">
          {landed.map((d) => (
            <div
              key={d.id}
              className={`row def hit ${symChange(d.id) ? `chg-${symChange(d.id)}` : ''}`}
              title="This is where an arrow from another box lands"
            >
              <span className="lead">
                <span className="name">{d.name}</span>
                {KIND_TAG[d.symKind ?? ''] && (
                  <span className={`tag k-${KIND_TAG[d.symKind ?? '']}`}>{KIND_TAG[d.symKind ?? '']}</span>
                )}
              </span>
              <span className="from">{lineAt(d.line)}</span>
              <button className="codebtn" title="Show the code" onClick={() => onCode({ fileId, symbolId: d.id })}>
                {'</>'}
              </button>
              <BlastBtn target={d.id} />
              <Handle id={`t:${d.name}`} type="target" position={Position.Left} style={{ background: color }} />
            </div>
          ))}
        </div>
      )}
      {filters.showUsedBy && importers.length > 0 && (
        <>
          <div className="toggle" onClick={() => setShowUsers((v) => !v)}>
            {showUsers ? '▾' : '▸'} Used by {plural(importers.length, 'file')}
          </div>
          {showUsers && (
            <div className="grp panel">
              {importers.map((e) => (
                <div
                  key={e.from}
                  className="row link user"
                  onClick={() => onOpenImporter(e.from, fileId)}
                  title="Opens that file on the left, with an arrow pointing here"
                >
                  <span className="name">{kindName(e).name}</span>
                  <span className="from">
                    {(e.names ?? []).slice(0, 3).join(', ')}
                    {(e.names?.length ?? 0) > 3 ? '…' : ''}
                  </span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
      {showInside && (
        <>
          <div className="toggle" onClick={() => setShowDefs((v) => !v)}>
            {showDefs ? '▾' : '▸'} Defined here ({defs.length})
            {!showDefs &&
              defs
                .filter((d) => !linkedKey.split(',').includes(d.name))
                .map((d) => (
                  <Handle
                    key={d.id}
                    id={`t:${d.name}`}
                    type="target"
                    position={Position.Left}
                    style={{ background: color, opacity: 0 }}
                  />
                ))}
          </div>
          {showDefs && (
            <div className="grp panel">
              {defs.map((d) => (
                <div
                  key={d.id}
                  ref={(el) => {
                    if (el && d.name === highlightSym) el.scrollIntoView({ block: 'nearest' });
                  }}
                  className={`row def ${d.name === highlightSym ? 'flash' : ''} ${symChange(d.id) ? `chg-${symChange(d.id)}` : ''}`}
                >
                  <span className="lead">
                    <span className="name">{d.name}</span>
                    {KIND_TAG[d.symKind ?? ''] && (
                      <span className={`tag k-${KIND_TAG[d.symKind ?? '']}`}>{KIND_TAG[d.symKind ?? '']}</span>
                    )}
                  </span>
                  <span className="from">{lineAt(d.line)}</span>
                  <button className="codebtn" title="Show the code" onClick={() => onCode({ fileId, symbolId: d.id })}>
                    {'</>'}
                  </button>
                  <BlastBtn target={d.id} />
                  <Handle id={`t:${d.name}`} type="target" position={Position.Left} style={{ background: color }} />
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
