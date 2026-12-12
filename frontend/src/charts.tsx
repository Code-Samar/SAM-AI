import { useState } from 'react'

/** Single-series vertical bar chart: thin marks, rounded data-ends on the baseline,
 *  recessive grid, hover tooltip, and a hidden table for screen readers. */
export function BarChart({ data, color = '#1764e8', height = 170, label }: {
  data: { label: string; value: number; full?: string }[]
  color?: string
  height?: number
  label: string
}) {
  const [hover, setHover] = useState<number | null>(null)
  const W = 560
  const pad = { l: 28, r: 8, t: 10, b: 24 }
  const max = Math.max(1, ...data.map((d) => d.value))
  const step = max <= 4 ? 1 : Math.ceil(max / 4)
  const top = Math.ceil(max / step) * step
  const innerW = W - pad.l - pad.r
  const innerH = height - pad.t - pad.b
  const slot = innerW / data.length
  const bw = Math.min(26, slot - 2)
  const y = (v: number) => pad.t + innerH - (v / top) * innerH
  const ticks = Array.from({ length: Math.floor(top / step) + 1 }, (_, i) => i * step)
  const h = hover != null ? data[hover] : null

  return (
    <div className="chart">
      <svg viewBox={`0 0 ${W} ${height}`} role="img" aria-label={label} onMouseLeave={() => setHover(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="#e6ecf3" strokeWidth="1" />
            <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" className="ch-tick">{t}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const x = pad.l + i * slot + (slot - bw) / 2
          const yy = y(d.value)
          const bh = pad.t + innerH - yy
          const r = Math.min(4, bh / 2, bw / 2)
          return (
            <g key={d.label + i} onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} tabIndex={0} aria-label={`${d.full ?? d.label}: ${d.value}`}>
              <rect x={pad.l + i * slot} y={pad.t} width={slot} height={innerH} fill="transparent" />
              {d.value > 0 && (
                <path d={`M${x},${pad.t + innerH} V${yy + r} Q${x},${yy} ${x + r},${yy} H${x + bw - r} Q${x + bw},${yy} ${x + bw},${yy + r} V${pad.t + innerH} Z`}
                  fill={color} opacity={hover == null || hover === i ? 1 : 0.45} className="ch-bar"
                  style={{ animationDelay: `${i * 25}ms`, transformOrigin: `0 ${pad.t + innerH}px` }} />
              )}
              {(i % 2 === 0 || data.length <= 8) && <text x={x + bw / 2} y={height - 6} textAnchor="middle" className="ch-tick">{d.label}</text>}
            </g>
          )
        })}
      </svg>
      {h && hover != null && (
        <div className="ch-tip" style={{ left: `${((pad.l + hover * slot + slot / 2) / W) * 100}%` }}>
          <b>{h.value}</b> <span>{h.full ?? h.label}</span>
        </div>
      )}
      <div className="sr-only">
        <table>
          <caption>{label}</caption>
          <tbody>{data.map((d, i) => <tr key={i}><th>{d.full ?? d.label}</th><td>{d.value}</td></tr>)}</tbody>
        </table>
      </div>
    </div>
  )
}

/** Horizontal bars for a ranked list (single hue = magnitude). */
export function HBars({ data, color = '#0e9f86' }: { data: { name: string; count: number }[]; color?: string }) {
  const max = Math.max(1, ...data.map((d) => d.count))
  return (
    <ul className="hbars">
      {data.map((d) => (
        <li key={d.name}>
          <span className="hb-name">{d.name}</span>
          <span className="hb-track"><span className="hb-fill" style={{ width: `${(d.count / max) * 100}%`, background: color }} /></span>
          <b>{d.count}</b>
        </li>
      ))}
    </ul>
  )
}
