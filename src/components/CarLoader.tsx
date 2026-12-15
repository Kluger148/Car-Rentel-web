import { useEffect, useState } from 'react';

/** What the server is doing while it builds a scan's deal list, shown one after another. */
const STEPS = [
  'Gathering every offer from this scan',
  'Picking the cheapest price for each car',
  'Counting branches and rental companies',
  'Almost ready: this page updates on its own',
];
const STEP_MS = 3500;

/**
 * The "Preparing deals" loader: a car driving along a road past map pins, wheels turning, with what
 * the server is doing underneath and how long it has taken. Still (no motion) for people who ask
 * their system for reduced motion.
 */
export function CarLoader({ title, note }: { title: string; note?: string }) {
  const [started] = useState(() => Date.now());
  const [now, setNow] = useState(started);
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const elapsed = Math.max(0, Math.floor((now - started) / 1000));
  const step = Math.min(Math.floor((elapsed * 1000) / STEP_MS), STEPS.length - 1);
  const clock = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`;

  return (
    <div className="card car-loader" role="status" aria-live="polite">
      <svg className="car-loader__scene" viewBox="0 0 360 130" aria-hidden="true">
        <defs>
          <linearGradient id="cl-body" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#38bdf8" />
            <stop offset="1" stopColor="#6366f1" />
          </linearGradient>
          <linearGradient id="cl-beam" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#fde68a" stopOpacity="0.75" />
            <stop offset="1" stopColor="#fde68a" stopOpacity="0" />
          </linearGradient>
          <radialGradient id="cl-glow" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stopColor="#38bdf8" stopOpacity="0.35" />
            <stop offset="1" stopColor="#38bdf8" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* Map pins drifting past: the branches being looked through. */}
        {[0, 1, 2].map((i) => (
          <g key={i} className={`car-loader__pin car-loader__pin--${i}`}>
            <path d="M0 -14 a9 9 0 0 1 9 9 c0 7 -9 15 -9 15 s-9 -8 -9 -15 a9 9 0 0 1 9 -9z" />
            <circle cx="0" cy="-5" r="3.2" className="car-loader__pin-dot" />
          </g>
        ))}

        <ellipse cx="180" cy="104" rx="120" ry="16" fill="url(#cl-glow)" />

        {/* The road, its centre line moving. */}
        <line x1="0" y1="112" x2="360" y2="112" className="car-loader__road" />
        <line x1="0" y1="112" x2="360" y2="112" className="car-loader__lane" />

        {/* Speed lines behind the car. */}
        <g className="car-loader__speed">
          <line x1="34" y1="62" x2="70" y2="62" />
          <line x1="22" y1="76" x2="66" y2="76" />
          <line x1="40" y1="90" x2="72" y2="90" />
        </g>

        <g className="car-loader__car">
          <g className="car-loader__body">
            {/* Headlight beam. */}
            <path d="M276 76 L344 64 L344 94 Z" fill="url(#cl-beam)" className="car-loader__beam" />
            {/* Car body: boot, roof, sloped windscreen, bonnet. */}
            <path
              d="M88 96 Q80 96 80 89 V78 Q80 70 90 68 L110 66 L136 49 Q141 45 148 45 H200 Q208 45 214 50 L236 65 L264 69 Q280 72 280 84 V90 Q280 96 273 96 Z"
              fill="url(#cl-body)"
            />
            {/* Windows. */}
            <path d="M117 66 L139 51 Q142 49 147 49 H171 V66 Z" className="car-loader__glass" />
            <path d="M176 49 H199 Q205 49 210 53 L227 66 H176 Z" className="car-loader__glass" />
            {/* Waist line, door line, handles, lights. */}
            <path d="M82 79 H278" stroke="#fff" strokeOpacity="0.22" strokeWidth="2" />
            <line x1="173.5" y1="49" x2="173.5" y2="94" stroke="#0b1220" strokeOpacity="0.2" strokeWidth="1.5" />
            <rect x="150" y="71" width="9" height="2.5" rx="1.2" fill="#fff" opacity="0.7" />
            <rect x="184" y="71" width="9" height="2.5" rx="1.2" fill="#fff" opacity="0.7" />
            <path d="M268 72 Q276 72 279 78 H268 Z" fill="#fde68a" />
            <rect x="80" y="71" width="5" height="8" rx="2" fill="#f87171" />
          </g>

          {/* Wheels: tyre, rim and turning spokes. */}
          {[124, 240].map((cx) => (
            <g key={cx}>
              <circle cx={cx} cy="98" r="15" className="car-loader__tyre" />
              <circle cx={cx} cy="98" r="8" className="car-loader__rim" />
              <g className="car-loader__spokes">
                <line x1={cx - 7} y1="98" x2={cx + 7} y2="98" />
                <line x1={cx} y1="91" x2={cx} y2="105" />
              </g>
            </g>
          ))}
        </g>
      </svg>

      <h2 className="car-loader__title">{title}</h2>
      <p className="car-loader__step" key={step}>
        {STEPS[step]}
      </p>
      <div className="car-loader__dots" aria-hidden="true">
        {STEPS.map((s, i) => (
          <span key={s} className={i <= step ? 'is-on' : undefined} />
        ))}
      </div>
      <p className="car-loader__note">
        {note ?? 'A large scan takes a little longer the first time'} · {clock}
      </p>
    </div>
  );
}
