/* Flat, original illustrations in SAM AI's blue palette. Drawn in SVG so they stay sharp and can animate.
   No third-party logos or emblems: a health product must not imply endorsement by WHO, NMC or any body. */
import './illustrations.css'

const C = {
  ink: '#1b4f8f', line: '#2f6fb7', blue: '#1764e8', mid: '#4f9be6', soft: '#9fcbf2', pale: '#dcecfb', wash: '#eef6fe',
  skin: '#f1b596', skinDark: '#dc9474', hair: '#173a63', white: '#ffffff', teal: '#0e9f86',
}

function Leaf({ x, y, s = 1, r = 0 }: { x: number; y: number; s?: number; r?: number }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${r}) scale(${s})`} className="il-sway">
      <path d="M0 0 C -4 -26 -2 -52 8 -74" stroke={C.soft} strokeWidth="3" fill="none" strokeLinecap="round" />
      <path d="M3 -30 C -14 -34 -22 -48 -20 -58 C -6 -54 2 -44 3 -30Z" fill={C.pale} />
      <path d="M5 -46 C 20 -50 28 -62 26 -72 C 12 -70 5 -60 5 -46Z" fill={C.pale} />
      <path d="M2 -14 C 16 -16 24 -26 24 -36 C 10 -34 3 -26 2 -14Z" fill={C.pale} />
    </g>
  )
}

/** AI assistant in a white coat talking with a patient. Used on the symptom check. */
export function AssistantIllo({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 520 440" className={`illo ${className}`} role="img" aria-label="SAM AI assistant talking with a patient">
      <path d="M58 330 C 30 250 70 160 160 140 C 230 124 260 70 340 82 C 440 96 500 180 482 270 C 466 350 400 380 300 384 C 190 388 80 400 58 330Z" fill={C.wash} />
      <Leaf x={70} y={400} s={1.1} r={-8} />
      <Leaf x={300} y={404} s={.9} r={6} />
      <Leaf x={470} y={404} s={.8} r={10} />

      {/* report panel */}
      <g className="il-float d1" transform="translate(-14 0)">
        <rect x="168" y="34" width="190" height="150" rx="12" fill={C.white} stroke={C.soft} strokeWidth="2.5" />
        <rect x="182" y="50" width="44" height="118" rx="8" fill={C.pale} />
        <circle cx="204" cy="68" r="9" fill={C.soft} /><ellipse cx="204" cy="94" rx="12" ry="8" fill={C.soft} />
        <path d="M194 112 q10 -6 20 0 q4 10 -10 18 q-12 -6 -10 -18Z" fill={C.soft} /><ellipse cx="204" cy="150" rx="10" ry="8" fill={C.soft} />
        {[56, 74, 92, 110, 128, 146].map((y, i) => (
          <rect key={y} x="238" y={y} width={[100, 76, 90, 56, 84, 40][i]} height="7" rx="3.5" fill={i % 2 ? C.pale : C.soft} className="il-line" style={{ animationDelay: `${i * .25}s` }} />
        ))}
      </g>

      {/* "Symptom check" label card */}
      <g className="il-float d2">
        <rect x="26" y="70" width="128" height="64" rx="10" fill={C.white} stroke={C.soft} strokeWidth="2.5" />
        <text x="40" y="96" fontSize="15" fontWeight="600" fill={C.ink} fontFamily="inherit">Symptom</text>
        <text x="40" y="117" fontSize="15" fontWeight="600" fill={C.ink} fontFamily="inherit">check</text>
        <circle cx="134" cy="88" r="6" fill={C.teal} className="il-pulse" />
      </g>
      <rect x="48" y="152" width="58" height="26" rx="13" fill={C.pale} className="il-float d3" />

      {/* checked result card */}
      <g className="il-float d3">
        <rect x="300" y="124" width="124" height="54" rx="10" fill={C.white} stroke={C.soft} strokeWidth="2.5" />
        <circle cx="322" cy="151" r="12" fill={C.mid} />
        <path d="M316 151 l4 4 l8 -9" stroke="#fff" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" className="il-tick" />
        <rect x="342" y="140" width="68" height="6" rx="3" fill={C.soft} /><rect x="342" y="155" width="46" height="6" rx="3" fill={C.pale} />
      </g>

      {/* 24/7 badge */}
      <g className="il-float d2">
        <circle cx="470" cy="70" r="30" fill={C.white} stroke={C.mid} strokeWidth="3" />
        <path d="M470 40 a30 30 0 0 1 30 30" stroke={C.blue} strokeWidth="3" fill="none" className="il-spin-arc" />
        <text x="470" y="77" fontSize="17" fontWeight="700" fill={C.ink} textAnchor="middle" fontFamily="inherit">24/7</text>
      </g>

      {/* assistant */}
      <g className="il-bot">
        <path d="M70 440 L82 316 C 86 290 108 274 134 270 L 200 270 C 228 274 246 292 250 318 L 262 440Z" fill={C.white} stroke={C.line} strokeWidth="2.5" />
        <path d="M140 270 L166 330 L192 270Z" fill={C.mid} />
        <path d="M134 270 L160 336 L146 352 M198 270 L172 336 L186 352" stroke={C.line} strokeWidth="2.5" fill="none" strokeLinejoin="round" />
        <path d="M210 360 h20 M220 350 v20" stroke={C.mid} strokeWidth="6" strokeLinecap="round" />
        <rect x="150" y="238" width="32" height="34" rx="8" fill={C.mid} />
        <g className="il-head">
          <rect x="110" y="152" width="112" height="96" rx="46" fill={C.white} stroke={C.line} strokeWidth="2.5" />
          <path d="M120 200 a46 46 0 0 1 40 -46" stroke={C.pale} strokeWidth="8" fill="none" strokeLinecap="round" />
          <ellipse cx="114" cy="202" rx="12" ry="18" fill={C.mid} stroke={C.line} strokeWidth="2.5" />
          <g className="il-blink"><ellipse cx="160" cy="198" rx="6" ry="8.5" fill={C.hair} /><ellipse cx="196" cy="198" rx="6" ry="8.5" fill={C.hair} /></g>
          <path d="M168 222 q12 9 22 0" stroke={C.hair} strokeWidth="3" fill="none" strokeLinecap="round" />
        </g>
        <g className="il-wave">
          <path d="M240 300 C 262 316 278 318 292 306" stroke={C.line} strokeWidth="26" strokeLinecap="round" fill="none" />
          <path d="M240 300 C 262 316 278 318 292 306" stroke={C.white} strokeWidth="21" strokeLinecap="round" fill="none" />
          <path d="M286 314 c -6 -14 -2 -30 4 -40 c 3 -5 9 -2 8 3 l -2 14 l 10 -22 c 2 -5 9 -3 8 2 l -6 22 l 12 -18 c 3 -4 9 -1 7 4 l -9 20 l 10 -10 c 4 -3 9 1 6 5 c -10 14 -22 26 -38 20Z" fill={C.blue} />
        </g>
        <rect x="96" y="344" width="58" height="74" rx="8" fill={C.pale} stroke={C.line} strokeWidth="2.5" transform="rotate(-8 125 381)" />
        <rect x="106" y="358" width="36" height="5" rx="2.5" fill={C.soft} transform="rotate(-8 125 381)" />
        <rect x="106" y="370" width="26" height="5" rx="2.5" fill={C.soft} transform="rotate(-8 125 381)" />
        <path d="M140 396 c 10 -6 22 -4 26 4 c 2 6 -6 10 -14 8 l -14 -2Z" fill={C.blue} />
      </g>

      {/* patient */}
      <g className="il-person" transform="translate(32 35) scale(.92)">
        <path d="M318 440 L322 360 C 324 330 346 312 376 308 L 420 308 C 452 312 474 332 476 362 L 480 440Z" fill={C.blue} />
        <path d="M372 308 q26 22 50 0" stroke={C.ink} strokeWidth="2.5" fill="none" />
        <rect x="384" y="282" width="28" height="32" rx="10" fill={C.skin} />
        <path d="M342 262 C 330 200 352 156 398 154 C 448 152 466 196 456 250 C 452 276 462 296 470 306 C 440 312 420 296 418 270 L 378 270 C 372 296 356 308 336 306 C 346 292 346 278 342 262Z" fill={C.hair} />
        <ellipse cx="398" cy="232" rx="40" ry="48" fill={C.skin} />
        <path d="M356 214 C 362 178 392 166 420 174 C 432 180 440 196 440 214 C 420 202 392 196 374 184 C 368 196 362 206 356 214Z" fill={C.hair} />
        <ellipse cx="437" cy="236" rx="7" ry="10" fill={C.skinDark} />
        <g className="il-blink"><ellipse cx="380" cy="230" rx="3.6" ry="5" fill={C.hair} /><ellipse cx="410" cy="230" rx="3.6" ry="5" fill={C.hair} /></g>
        <path d="M383 254 q13 11 26 0" stroke="#9a4b3a" strokeWidth="3" fill="#fff" strokeLinecap="round" />
        <path d="M352 420 c 20 -10 70 -10 96 0 c 6 4 2 12 -6 12 l -84 0 c -8 0 -12 -8 -6 -12Z" fill={C.skin} />
        <path d="M372 414 c 14 -4 34 -4 50 0" stroke={C.skinDark} strokeWidth="2" fill="none" strokeLinecap="round" />
      </g>
      <rect x="40" y="432" width="460" height="4" rx="2" fill={C.soft} />
    </svg>
  )
}

/** A doctor on a video call, for "no consultations yet". */
export function DoctorCallIllo({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 360 260" className={`illo ${className}`} role="img" aria-label="Doctor on a video call">
      <ellipse cx="180" cy="236" rx="150" ry="14" fill={C.wash} />
      <path d="M40 210 C 20 150 60 90 130 80 C 190 70 220 30 280 46 C 340 62 350 140 330 190 C 316 224 250 230 180 228 C 110 226 52 240 40 210Z" fill={C.wash} />
      <Leaf x={40} y={232} s={.8} r={-10} />
      <g className="il-float d1">
        <rect x="78" y="40" width="204" height="150" rx="14" fill={C.white} stroke={C.soft} strokeWidth="2.5" />
        <rect x="92" y="54" width="176" height="108" rx="10" fill={C.pale} />
        <path d="M140 162 c 2 -24 18 -36 40 -36 s 38 12 40 36Z" fill={C.white} stroke={C.line} strokeWidth="2" />
        <path d="M164 128 l16 26 l16 -26" fill={C.mid} />
        <path d="M156 136 c -6 14 -2 22 6 24 M204 136 c 6 14 2 22 -6 24" stroke={C.hair} strokeWidth="2.5" fill="none" strokeLinecap="round" />
        <circle cx="162" cy="162" r="4" fill={C.hair} />
        <rect x="172" y="112" width="16" height="16" rx="5" fill={C.skin} />
        <path d="M150 98 c 0 -26 16 -34 30 -34 s 32 8 30 36 c -2 16 -6 20 -8 22 l -44 0 c -4 -4 -8 -10 -8 -24Z" fill={C.hair} />
        <ellipse cx="180" cy="100" rx="22" ry="25" fill={C.skin} />
        <path d="M158 90 c 6 -16 26 -22 44 -10 c -14 2 -30 4 -44 10Z" fill={C.hair} />
        <g className="il-blink"><circle cx="171" cy="100" r="2.6" fill={C.hair} /><circle cx="189" cy="100" r="2.6" fill={C.hair} /></g>
        <path d="M173 112 q7 6 14 0" stroke="#9a4b3a" strokeWidth="2.4" fill="none" strokeLinecap="round" />
        <rect x="236" y="62" width="24" height="18" rx="5" fill={C.white} />
        <circle cx="242" cy="71" r="3" fill="#e5484d" className="il-pulse" />
        <rect x="128" y="170" width="104" height="10" rx="5" fill={C.pale} />
        {[150, 180, 210].map((x, i) => <circle key={x} cx={x} cy="175" r="7" fill={i === 1 ? '#e5484d' : C.mid} />)}
      </g>
      <rect x="150" y="190" width="60" height="22" fill={C.soft} /><rect x="120" y="210" width="120" height="8" rx="4" fill={C.mid} />
      <g className="il-float d2">
        <rect x="262" y="96" width="82" height="40" rx="12" fill={C.white} stroke={C.soft} strokeWidth="2.5" />
        <rect x="274" y="108" width="54" height="6" rx="3" fill={C.soft} /><rect x="274" y="120" width="36" height="6" rx="3" fill={C.pale} />
      </g>
      <g className="il-float d3">
        <rect x="18" y="120" width="76" height="40" rx="12" fill={C.blue} />
        <rect x="30" y="132" width="50" height="6" rx="3" fill="#fff" opacity=".85" /><rect x="30" y="144" width="32" height="6" rx="3" fill="#fff" opacity=".6" />
      </g>
    </svg>
  )
}

/** Clipboard with a tick: "all caught up" and "nothing booked". */
export function AllClearIllo({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 300 220" className={`illo ${className}`} role="img" aria-label="All done">
      <path d="M30 170 C 14 120 50 60 120 54 C 180 48 196 20 246 34 C 296 48 300 120 280 160 C 262 196 200 200 150 198 C 90 196 40 200 30 170Z" fill={C.wash} />
      <Leaf x={248} y={206} s={.75} r={8} />
      <Leaf x={50} y={206} s={.6} r={-12} />
      <g className="il-float d1">
        <rect x="98" y="40" width="104" height="140" rx="12" fill={C.white} stroke={C.soft} strokeWidth="2.5" />
        <rect x="124" y="30" width="52" height="20" rx="8" fill={C.mid} />
        {[74, 100, 126].map((y, i) => (
          <g key={y}>
            <circle cx="122" cy={y} r="8" fill={i < 2 ? C.teal : C.pale} />
            {i < 2 && <path d={`M118 ${y} l3 3 l5 -6`} stroke="#fff" strokeWidth="2.4" fill="none" strokeLinecap="round" />}
            <rect x="138" y={y - 4} width={[48, 40, 44][i]} height="8" rx="4" fill={i < 2 ? C.soft : C.pale} />
          </g>
        ))}
        <rect x="114" y="150" width="72" height="8" rx="4" fill={C.pale} />
      </g>
      <g className="il-float d2">
        <circle cx="214" cy="150" r="26" fill={C.teal} />
        <path d="M202 150 l8 8 l16 -17" stroke="#fff" strokeWidth="5" fill="none" strokeLinecap="round" strokeLinejoin="round" className="il-tick" />
      </g>
    </svg>
  )
}

/** Hospital building with a booking card and a token: for the hospital visit page. */
export function HospitalIllo({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 360 250" className={`illo ${className}`} role="img" aria-label="Hospital booking">
      <path d="M30 210 C 10 150 50 80 130 70 C 200 62 220 24 280 40 C 344 58 352 140 330 186 C 314 220 250 226 180 224 C 110 222 46 236 30 210Z" fill={C.wash} />
      <Leaf x={36} y={236} s={.8} r={-10} />
      <Leaf x={326} y={236} s={.7} r={10} />
      <g>
        <rect x="104" y="70" width="132" height="160" rx="6" fill={C.white} stroke={C.soft} strokeWidth="2.5" />
        <rect x="140" y="40" width="60" height="40" rx="6" fill={C.white} stroke={C.soft} strokeWidth="2.5" />
        <path d="M170 48 v24 M158 60 h24" stroke={C.blue} strokeWidth="7" strokeLinecap="round" />
        {[0, 1, 2].map((r) => [0, 1, 2].map((col) => (
          <rect key={`${r}${col}`} x={120 + col * 36} y={96 + r * 34} width="24" height="20" rx="4" fill={r === 1 && col === 1 ? C.mid : C.pale} />
        )))}
        <rect x="152" y="196" width="36" height="34" rx="4" fill={C.mid} />
        <rect x="90" y="228" width="160" height="5" rx="2.5" fill={C.soft} />
      </g>
      <g className="il-float d1">
        <rect x="22" y="96" width="96" height="74" rx="12" fill={C.white} stroke={C.soft} strokeWidth="2.5" />
        <rect x="22" y="96" width="96" height="20" rx="10" fill={C.blue} />
        <rect x="22" y="106" width="96" height="10" fill={C.blue} />
        {[0, 1, 2, 3].map((i) => <circle key={i} cx={40 + i * 20} cy="134" r="6" fill={i === 2 ? C.teal : C.pale} />)}
        {[0, 1, 2, 3].map((i) => <circle key={i} cx={40 + i * 20} cy="154" r="6" fill={C.pale} />)}
      </g>
      <g className="il-float d2">
        <rect x="246" y="112" width="96" height="58" rx="12" fill={C.white} stroke={C.soft} strokeWidth="2.5" />
        <text x="262" y="137" fontSize="13" fontWeight="600" fill={C.ink} fontFamily="inherit">Token</text>
        <text x="262" y="160" fontSize="20" fontWeight="800" fill={C.blue} fontFamily="inherit">#04</text>
        <circle cx="322" cy="130" r="6" fill={C.teal} className="il-pulse" />
      </g>
    </svg>
  )
}
