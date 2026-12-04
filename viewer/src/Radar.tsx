import { useEffect, useState } from 'react';

/**
 * Just for fun, about 3.5 seconds: concentric circles dilating from the centre and a clock hand with an arrowhead sweeping round while
 * the "blast radius" is measured (it is already worked out: this is a show). Click or Esc to skip. Not shown with reduced motion.
 */
export const RADAR_MS = 3600;
const blip = (i: number) => {
  const a = (i * 137.5) % 360,
    r = 22 + ((i * 53) % 70);
  return { a, r };
}; // spread evenly, always the same

export function Radar({ name, blips, onDone }: { name: string; blips: number; onDone: () => void }) {
  const [leaving, setLeaving] = useState(false);
  const finish = () => setLeaving(true);
  useEffect(() => {
    const t = setTimeout(finish, RADAR_MS);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(onDone, 420);
    return () => clearTimeout(t);
  }, [leaving, onDone]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') finish();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
  return (
    <div
      className={`radar ${leaving ? 'leaving' : ''}`}
      onClick={finish}
      role="dialog"
      aria-label="Measuring the blast radius"
    >
      <div className="radar-stage" aria-hidden="true">
        <i className="rg r1" />
        <i className="rg r2" />
        <i className="rg r3" />
        <i className="rg r4" />
        <i className="rx" />
        <i className="ry" />
        <i className="pulse p1" />
        <i className="pulse p2" />
        <i className="pulse p3" />
        <i className="sweep" />
        <div className="hand">
          <b />
        </div>
        {Array.from({ length: Math.min(blips, 16) }, (_, i) => {
          const { a, r } = blip(i),
            rad = (a * Math.PI) / 180;
          return (
            <i
              key={i}
              className="blip"
              style={{
                left: `${50 + (r / 2) * Math.sin(rad)}%`,
                top: `${50 - (r / 2) * Math.cos(rad)}%`,
                animationDelay: `${0.4 + (a / 360) * 1.15 + (i % 3) * 0.2}s`,
              }}
            />
          );
        })}
        <i className="dot" />
      </div>
      <div className="radar-text">
        Measuring the blast radius of <b>{name}</b>…<small>click to skip</small>
      </div>
    </div>
  );
}
