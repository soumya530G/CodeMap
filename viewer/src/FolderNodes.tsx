import { createContext, memo, useContext } from 'react';
import { ChangesContext } from './changes';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';

/** What the folder view is pointing at right now: the file under the mouse (or clicked), and which others it uses / is used by. */
/** What is highlighted while you point at a file: `related` the small file boxes it uses / is used by; `boxes` the folder chips and panels that hold such files that are not drawn as small boxes (so a relation into another folder still shows). */
export interface PillState {
  active?: string;
  related: ReadonlyMap<string, 'uses' | 'usedBy' | 'both'>;
  boxes: ReadonlyMap<string, 'uses' | 'usedBy' | 'both'>;
  opened: ReadonlySet<string>;
}
export const PillContext = createContext<PillState>({ related: new Map(), boxes: new Map(), opened: new Set() });

export interface MiniData extends Record<string, unknown> {
  fileId: string;
  label: string;
  color: string;
  tip: string;
  onHover: (fileId?: string) => void;
  onPick: (fileId: string) => void;
}
export interface FolderData extends Record<string, unknown> {
  dirId: string;
  name: string;
  expanded: boolean;
  isRoot: boolean;
  hasSubdirs: boolean;
  allOpen: boolean;
  directCount: number; // directCount: files sitting directly in this folder
  files: number;
  usesOutside: number;
  usedByOutside: number;
  hidden: number; // hidden: files left out of the panel (too many to show)
  limitIds?: string[]; // the files shown (undefined = all of them)
  onToggle: (dirId: string) => void;
  onOpenAll: (dirId: string) => void;
  onShowAll: (dirId: string) => void;
  onOpenFiles: (dirId: string) => void;
}

const hidden = { opacity: 0, pointerEvents: 'none' as const };

/** A file as a small named box. Arrows are only drawn for the one under the mouse (see RelationsView). */
export const MiniNode = memo(function MiniNode({ data }: NodeProps<Node<MiniData>>) {
  const st = useContext(PillContext);
  const chg = useContext(ChangesContext).files.get(data.fileId),
    chgOn = useContext(ChangesContext).on;
  const rel = st.related.get(data.fileId),
    active = st.active === data.fileId;
  const cls = [
    'mini',
    active ? 'active' : '',
    rel ? `rel-${rel}` : '',
    chgOn && chg ? `chg-${chg}` : '',
    st.opened.has(data.fileId) ? 'opened' : '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <div
      className={cls}
      style={{ borderColor: data.color }}
      title={data.tip}
      onMouseEnter={() => data.onHover(data.fileId)}
      onMouseLeave={() => data.onHover(undefined)}
      onClick={() => data.onPick(data.fileId)}
    >
      <Handle id="t:file" type="target" position={Position.Left} style={hidden} />
      <span className="mdot" style={{ background: data.color }} />
      <span className="mname">{data.label}</span>
      <Handle id="s:head" type="source" position={Position.Right} style={hidden} />
    </div>
  );
});

const statsText = (d: FolderData) =>
  [
    `${d.files} file${d.files === 1 ? '' : 's'}`,
    !d.isRoot && d.usesOutside ? `uses ${d.usesOutside} outside` : '',
    !d.isRoot && d.usedByOutside ? `used by ${d.usedByOutside} outside` : '',
  ]
    .filter(Boolean)
    .join(' · ');

/** An open folder (a panel its file boxes sit on) or a closed one (a small chip you click to open). */
export const FolderNode = memo(function FolderNode({ data }: NodeProps<Node<FolderData>>) {
  const rel = useContext(PillContext).boxes.get(data.dirId),
    ring = rel ? ` rel-${rel}` : '';
  const handles = (
    <>
      <Handle id="t:file" type="target" position={Position.Left} style={hidden} />
      <Handle id="s:head" type="source" position={Position.Right} style={hidden} />
    </>
  );
  if (!data.expanded) {
    return (
      <div
        className={`fchip${ring}`}
        title={`${data.name}\n${statsText(data)}\nClick to open it`}
        onClick={() => data.onToggle(data.dirId)}
      >
        {handles}
        <span className="fico">📁</span>
        <span className="mname">{data.name}</span>
        <span className="fn">{data.files}</span>
      </div>
    );
  }
  return (
    <div className={`fpanel${ring}`}>
      {handles}
      <div className="fhead">
        <span className="fico">📁</span>
        <b className="fname" title={data.dirId.replace(/^dir:/, '') || '.'}>
          {data.name}
        </b>
        <span className="fbtns nodrag">
          {data.directCount > 0 && (
            <button
              className="fbtn"
              title="Open this folder's files as full boxes on the Files page"
              onClick={() => data.onOpenFiles(data.dirId)}
            >
              open files
            </button>
          )}
          {data.hasSubdirs && (
            <button
              className="fbtn"
              title={data.allOpen ? 'Close every folder inside this one' : 'Open every folder inside this one'}
              onClick={() => data.onOpenAll(data.dirId)}
            >
              {data.allOpen ? 'close all folders' : 'open all folders'}
            </button>
          )}
          {!data.isRoot && (
            <button className="fbtn" title="Close this folder" onClick={() => data.onToggle(data.dirId)}>
              ✕
            </button>
          )}
        </span>
      </div>
      <div className="fsum">
        {statsText(data)}
        {data.hidden > 0 && (
          <button className="fbtn nodrag" onClick={() => data.onShowAll(data.dirId)}>
            + show {data.hidden} more
          </button>
        )}
      </div>
    </div>
  );
});
