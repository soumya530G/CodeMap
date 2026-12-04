import { CenterIcon } from './icons';

/** Bottom-right on every canvas: brings all the blocks back into view (zoomed out too far, or panned away). Moves the camera only, never the blocks. */
export const CenterButton = ({ onClick }: { onClick: () => void }) => (
  <button
    className="center-btn"
    onClick={onClick}
    onPointerDown={(e) => e.stopPropagation()}
    aria-label="Center view"
    title="Center all"
  >
    <CenterIcon />
  </button>
);
