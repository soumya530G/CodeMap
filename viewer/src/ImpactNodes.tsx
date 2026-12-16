import { createContext, memo, useContext } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';

/** What the Impact page is pointing at: the box under the mouse and the chain from it back to the thing you change. */
export interface ImpactState {
  hover?: string;
  chain: ReadonlySet<string>;
}
export const ImpactContext = createContext<ImpactState>({ chain: new Set() });

export interface ImpactNodeData extends Record<string, unknown> {
  label: string;
  sub: string;
  kind: 'target' | 'affected' | 'endpoint' | 'step' | 'more';
  confidence: 'exact' | 'heuristic';
  hidden?: number;
  real?: string;
  layer?: number;
  line?: number;
  onHover: (id?: string) => void;
  onOpen: (realId: string) => void;
  onMore: (layer: number) => void;
  onCode: (realId: string, line?: number) => void;
}
const hid = { opacity: 0, pointerEvents: 'none' as const };

export const ImpactNode = memo(function ImpactNode({ id, data }: NodeProps<Node<ImpactNodeData>>) {
  const st = useContext(ImpactContext);
  const lit = st.chain.has(id);
  const cls = ['inode', `k-${data.kind}`, data.confidence === 'heuristic' ? 'guess' : '', lit ? 'lit' : '']
    .filter(Boolean)
    .join(' ');
  const act = () => (data.kind === 'more' ? data.onMore(data.layer ?? 0) : data.real && data.onOpen(data.real));
  return (
    <div
      className={cls}
      title={
        data.kind === 'more'
          ? 'Show them all'
          : `${data.sub}\n${data.confidence === 'heuristic' ? 'Inferred, not proven\n' : ''}Click to open its file`
      }
      onMouseEnter={() => data.onHover(id)}
      onMouseLeave={() => data.onHover(undefined)}
      onClick={act}
    >
      <Handle id="out" type="source" position={Position.Left} style={hid} />
      <Handle id="t:file" type="target" position={Position.Left} style={hid} />
      {data.real && data.kind !== 'more' && (
        <button
          className="icode nodrag"
          title="Show the code"
          aria-label="Show the code"
          onClick={(e) => {
            e.stopPropagation();
            data.onCode(data.real!, data.line);
          }}
        >
          {'</>'}
        </button>
      )}
      <span className="ilab">
        {data.kind === 'endpoint' && '🌐 '}
        {data.label}
      </span>
      <span className="isub">{data.sub}</span>
      <Handle id="in" type="target" position={Position.Right} style={hid} />
      <Handle id="s:head" type="source" position={Position.Right} style={hid} />
    </div>
  );
});

export const ImpactHead = memo(function ImpactHead({ data }: NodeProps<Node<{ text: string }>>) {
  return <div className="ihead">{data.text}</div>;
});
