import { useEffect, useMemo } from 'react';

export interface ToastMsg {
  id: number;
  text: string;
  big?: boolean;
}

const COLORS = ['#2dbf64', '#2f80ed', '#ff9a1f', '#ff5c8a', '#8b5cf6', '#ffc800'];

/** A small celebration: a message that fades after a few seconds, with confetti (CSS only; skipped for reduced motion). */
export function Toast({ msg, onDone }: { msg: ToastMsg; onDone: () => void }) {
  useEffect(() => {
    const t = setTimeout(onDone, msg.big ? 6000 : 4500);
    return () => clearTimeout(t);
  }, [msg.id, msg.big, onDone]);

  // deterministic "random" so re-renders don't reshuffle the pieces
  const bits = useMemo(
    () =>
      Array.from({ length: msg.big ? 44 : 22 }, (_, i) => {
        const r = (k: number) => {
          const x = Math.sin((msg.id + 1) * 91.7 + i * 12.9898 + k * 78.233) * 43758.5453;
          return x - Math.floor(x);
        };
        return {
          x: (r(1) - 0.5) * (msg.big ? 760 : 420),
          up: 90 + r(2) * 180,
          rot: r(3) * 720 - 360,
          delay: r(4) * 0.25,
          c: COLORS[i % COLORS.length],
        };
      }),
    [msg.id, msg.big],
  );

  return (
    <div className={`toast ${msg.big ? 'big' : ''}`} role="status" aria-live="polite" onClick={onDone}>
      <div className="confetti" aria-hidden="true">
        {bits.map((b, i) => (
          <i
            key={i}
            style={{
              ['--x' as string]: `${b.x}px`,
              ['--up' as string]: `${b.up}px`,
              ['--rot' as string]: `${b.rot}deg`,
              animationDelay: `${b.delay}s`,
              background: b.c,
            }}
          />
        ))}
      </div>
      <span className="msg-text">{msg.text}</span>
    </div>
  );
}
