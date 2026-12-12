/** Illustrated, animated background for the login and sign-up pages (original SVG, no photos). */
export function AuthBackdrop() {
  const windows: [number, number][] = []
  for (let r = 0; r < 5; r++) for (let c = 0; c < 6; c++) windows.push([640 + c * 34, 520 + r * 44])
  return (
    <div className="auth-backdrop" aria-hidden>
      <svg viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice">
        <defs>
          <linearGradient id="sky" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#0f2d4a" />
            <stop offset=".55" stopColor="#134d75" />
            <stop offset="1" stopColor="#0b7d72" />
          </linearGradient>
          <radialGradient id="glow" cx=".5" cy=".5" r=".5">
            <stop offset="0" stopColor="#7fe0cf" stopOpacity=".55" />
            <stop offset="1" stopColor="#7fe0cf" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="bld" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#1d5a86" /><stop offset="1" stopColor="#123f61" /></linearGradient>
          <linearGradient id="bld2" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#174d74" /><stop offset="1" stopColor="#0f3554" /></linearGradient>
          <linearGradient id="readable" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#0a2238" stopOpacity=".72" />
            <stop offset=".5" stopColor="#0a2238" stopOpacity=".35" />
            <stop offset=".7" stopColor="#0a2238" stopOpacity="0" />
          </linearGradient>
          <pattern id="cross" width="56" height="56" patternUnits="userSpaceOnUse">
            <path d="M25 19h6v6h6v6h-6v6h-6v-6h-6v-6h6z" fill="#ffffff" fillOpacity=".05" />
          </pattern>
        </defs>
        <rect width="1440" height="900" fill="url(#sky)" />
        <rect width="1440" height="900" fill="url(#cross)" />
        <circle className="ab-glow" cx="1120" cy="220" r="320" fill="url(#glow)" />
        <circle cx="1120" cy="220" r="92" fill="#ffffff" fillOpacity=".08" />
        <circle cx="1120" cy="220" r="140" fill="none" stroke="#ffffff" strokeOpacity=".08" />
        <circle cx="1120" cy="220" r="200" fill="none" stroke="#ffffff" strokeOpacity=".05" />

        {/* heartbeat line */}
        <path className="ab-pulse" d="M0 150 H620 l26 -50 l30 100 l26 -120 l24 96 l20 -26 H980 l20 -34 l22 60 l18 -26 H1440"
          fill="none" stroke="#8fe9d8" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />

        {/* far skyline */}
        <g fill="url(#bld2)" opacity=".75">
          <rect x="60" y="600" width="90" height="300" /><rect x="160" y="560" width="70" height="340" /><rect x="250" y="620" width="110" height="280" />
          <rect x="1010" y="580" width="80" height="320" /><rect x="1100" y="540" width="70" height="360" /><rect x="1190" y="610" width="120" height="290" /><rect x="1320" y="570" width="90" height="330" />
        </g>
        {/* hospital */}
        <g transform="translate(70 30)">
          <rect x="600" y="470" width="240" height="430" rx="6" fill="url(#bld)" />
          <rect x="520" y="600" width="90" height="300" rx="4" fill="url(#bld2)" />
          <rect x="830" y="600" width="90" height="300" rx="4" fill="url(#bld2)" />
          {windows.map(([x, y]) => <rect key={`${x}-${y}`} x={x} y={y} width="18" height="24" rx="3" fill="#bfe9ff" fillOpacity={(x + y) % 3 === 0 ? 0.55 : 0.22} />)}
          <rect x="690" y="822" width="60" height="78" rx="4" fill="#bfe9ff" fillOpacity=".35" />
          <circle cx="720" cy="440" r="34" fill="#ffffff" />
          <path d="M712 420h16v12h12v16h-12v12h-16v-12h-12v-16h12z" fill="#e5484d" />
        </g>
        {/* near skyline + trees */}
        <g fill="#0c2c47">
          <rect x="0" y="720" width="140" height="180" /><rect x="380" y="700" width="120" height="200" /><rect x="940" y="710" width="110" height="190" /><rect x="1300" y="690" width="140" height="210" />
        </g>
        <g fill="#0f6b5f">
          <circle cx="470" cy="850" r="46" /><circle cx="530" cy="866" r="36" /><circle cx="910" cy="852" r="44" /><circle cx="970" cy="868" r="32" /><circle cx="210" cy="860" r="40" />
        </g>
        <rect y="880" width="1440" height="20" fill="#0b2a42" />
        <rect width="1440" height="900" fill="url(#readable)" />
      </svg>
      <span className="ab-cross c1" /><span className="ab-cross c2" /><span className="ab-cross c3" /><span className="ab-cross c4" />
    </div>
  )
}
