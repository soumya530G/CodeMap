/** Small drawn icons for toolbar buttons: they take the button's colour, so they match in light and dark mode (emoji and text arrows can't). */
const base = {
  width: 17,
  height: 17,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 3,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const;

export const BackIcon = () => (
  <svg {...base}>
    <path d="M20 12H5" />
    <path d="m11 18-6-6 6-6" />
  </svg>
);
export const UndoIcon = () => (
  <svg {...base}>
    <path d="M9 14 4 9l5-5" />
    <path d="M4 9h10a6 6 0 0 1 0 12h-3" />
  </svg>
);
/** The classic sync icon: two solid arrows chasing each other round a circle (the Material Design "sync" glyph, Apache-2.0). */
export const SyncIcon = () => (
  <svg width="19" height="19" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M12 4V1L8 5l4 4V6c3.31 0 6 2.69 6 6 0 1.01-.25 1.97-.7 2.8l1.46 1.46C19.54 15.03 20 13.57 20 12c0-4.42-3.58-8-8-8zm0 14c-3.31 0-6-2.69-6-6 0-1.01.25-1.97.7-2.8L5.24 7.74C4.46 8.97 4 10.43 4 12c0 4.42 3.58 8 8 8v3l4-4-4-4v3z" />
  </svg>
);
/** A compass: "bring my blocks back to the middle". */
/** Fold the round buttons away (chevron down) / bring them back (chevron up). */
export const FoldIcon = ({ up }: { up?: boolean }) => (
  <svg {...base} width="22" height="22" strokeWidth={2.6}>
    <path d={up ? 'm6 15 6-6 6 6' : 'm6 9 6 6 6-6'} />
  </svg>
);

export const CenterIcon = () => (
  <svg {...base} width="22" height="22" strokeWidth={2.2}>
    <circle cx="12" cy="12" r="9.5" />
    <path d="m15.8 8.2-2.2 5.4-5.4 2.2 2.2-5.4z" fill="currentColor" />
  </svg>
);

/** A folded paper map with a pin line: "show this on the map". Drawn in the button's colour so it is clear in light and dark. */
export const MapIcon = () => (
  <svg
    width="20"
    height="20"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M9 4 3 6.5v13.5l6-2.5 6 2.5 6-2.5V4l-6 2.5z" />
    <path d="M9 4v13.5" />
    <path d="M15 6.5V20" />
  </svg>
);
