/** A small fishbowl of golden liquid that fills as you explore the project (the same numbers as the bar beside it). */
export function Bottle({ done, total }: { done: number; total: number }) {
  const f = total > 0 ? Math.max(0, Math.min(1, done / total)) : 0,
    full = total > 0 && done >= total;
  const top = 25 - f * 17.5; // the liquid's surface: 24 (bottom of the glass) up to 7.5 (the rim)
  return (
    <span
      className={`bottle ${full ? 'full' : ''}`}
      aria-hidden="true"
      style={{ ['--fill' as string]: `${Math.round(f * 100)}%` }}
    >
      <svg width="20" height="27" viewBox="0 0 20 27">
        <defs>
          <linearGradient id="bottle-gold" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#ffe27a" />
            <stop offset=".45" stopColor="#ffc233" />
            <stop offset="1" stopColor="#e08a00" />
          </linearGradient>
          <clipPath id="bottle-glass">
            <path d="M5.2 7.4C2.2 9.6 1 12.3 1 15.9 1 21 5 25.3 10 25.3S19 21 19 15.9C19 12.3 17.8 9.6 14.8 7.4Z" />
          </clipPath>
        </defs>
        <g clipPath="url(#bottle-glass)">
          <rect x="0" y="0" width="20" height="27" className="b-empty" />
          {f > 0 && (
            <g className="b-liquid" style={{ transform: `translateY(${top}px)` }}>
              <g className="b-wave">
                <path d="M0 0q2.5-2 5 0t5 0 5 0 5 0 5 0 5 0 5 0 5 0V30H0z" />
                <path className="b-surface" d="M0 0q2.5-2 5 0t5 0 5 0 5 0 5 0 5 0 5 0 5 0" />
              </g>
            </g>
          )}
        </g>
        <g clipPath="url(#bottle-glass)">
          <path className="b-shine-line" d="M3.6 13.2C3.3 15.4 3.9 17.8 5.4 19.9" />
          <circle className="b-shine" cx="14.5" cy="20.5" r="0.9" />
        </g>
        <path
          className="b-glass"
          d="M5.2 7.4C2.2 9.6 1 12.3 1 15.9 1 21 5 25.3 10 25.3S19 21 19 15.9C19 12.3 17.8 9.6 14.8 7.4Z"
        />
        <rect className="b-cork" x="4.2" y="5.6" width="11.6" height="2.4" rx="1.2" />
      </svg>
      {full && <span className="b-spark">✨</span>}
    </span>
  );
}
