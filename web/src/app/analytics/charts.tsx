// The page's tooltip, the opened-and-merged line chart and the repository
// sparklines, drawn as SVG from the sample series.
import { createContext, useContext, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { KitLayer } from '@/app/ui-kit/layer'
import { RNAME, rng, type Point, type Range } from './analytics.data'

// ---------- tooltip ----------

type TipApi = { show: (body: ReactNode, e: MouseEvent) => void; hide: () => void }
// React 19.3 writes `textAnchor` out as-is (no text-anchor attribute), so
// the anchor goes in the style instead.
const ANCHOR_END = { textAnchor: 'end' } as const
const ANCHOR_MID = { textAnchor: 'middle' } as const

const TipCtx = createContext<TipApi>({ show: () => {}, hide: () => {} })
export const useTip = () => useContext(TipCtx)

/** Hover handlers that show `body` in the tooltip next to the pointer. */
export function useTipOn(body: () => ReactNode) {
  const tip = useTip()
  return { onMouseMove: (e: MouseEvent) => tip.show(body(), e), onMouseLeave: tip.hide }
}

/** One line of the tooltip: a swatch (optional), a label and a value. */
export const TipRow = ({ c, l, v }: { c?: string; l: string; v: ReactNode }) => (
  <div className="r">
    <span>
      {c && <i style={{ background: c }} />}
      {l}
    </span>
    <em>{v}</em>
  </div>
)

/** Holds the tooltip: next to the pointer, flipped to stay in the window. */
export function TipProvider({ children }: { children: ReactNode }) {
  const [tip, setTip] = useState<{ body: ReactNode; x: number; y: number } | null>(null)
  const [on, setOn] = useState(false)
  const [pos, setPos] = useState({ left: 0, top: 0 })
  const ref = useRef<HTMLDivElement>(null)
  const api = useRef<TipApi>({
    show: (body, e) => {
      setTip({ body, x: e.clientX, y: e.clientY })
      setOn(true)
    },
    hide: () => setOn(false),
  })
  useLayoutEffect(() => {
    const t = ref.current
    if (!tip || !t) return
    const w = t.offsetWidth
    const h = t.offsetHeight
    let x = tip.x + 14
    let y = tip.y - h - 12
    if (x + w > innerWidth - 8) x = tip.x - w - 14
    if (y < 8) y = tip.y + 16
    setPos({ left: x, top: y })
  }, [tip])
  return (
    <TipCtx.Provider value={api.current}>
      {children}
      <KitLayer>
        <div className="kit tbase an-tipl">
          <div ref={ref} className={'tip' + (on ? ' on' : '')} role="tooltip" style={pos}>
            {tip?.body}
          </div>
        </div>
      </KitLayer>
    </TipCtx.Provider>
  )
}

// ---------- line chart ----------

/** Pull requests opened (blue) and merged (orange), with a crosshair and the last values labelled. */
export function PRChart({ o, m, r }: { o: Point[]; m: Point[]; r: Range }) {
  const box = useRef<HTMLDivElement>(null)
  const [W, setW] = useState(0)
  const [hover, setHover] = useState<number | null>(null)
  const tip = useTip()
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    setW(el.clientWidth)
    let t: ReturnType<typeof setTimeout>
    const ro = new ResizeObserver(() => {
      clearTimeout(t)
      t = setTimeout(() => setW(el.clientWidth), 120)
    })
    ro.observe(el)
    return () => {
      ro.disconnect()
      clearTimeout(t)
    }
  }, [])

  const label = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  const H = 220, pl = 30, pr = 66, pt = 10, pb = 26
  const n = o.length
  const max = Math.max(4, ...o.map((x) => x.v), ...m.map((x) => x.v)) * 1.1
  const step = Math.ceil(max / 4)
  const top = step * 4
  const X = (i: number) => pl + (W - pl - pr) * (n === 1 ? 0.5 : i / (n - 1))
  const Y = (v: number) => pt + (H - pt - pb) * (1 - v / top)
  const line = (vals: number[]) => vals.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join('')
  const every = Math.ceil(n / (W < 500 ? 4 : 6))
  const lo = o[n - 1]!.v
  const lm = m[n - 1]!.v
  let ly1 = Y(lo)
  let ly2 = Y(lm)
  if (Math.abs(ly1 - ly2) < 14) {
    if (ly1 <= ly2) ly2 = ly1 + 14
    else ly1 = ly2 + 14
  }

  const onMove = (e: MouseEvent<SVGRectElement>) => {
    const rect = e.currentTarget.ownerSVGElement!.getBoundingClientRect()
    const x = e.clientX - rect.left
    const i = Math.max(0, Math.min(n - 1, Math.round(((x - pl) / (W - pl - pr)) * (n - 1))))
    setHover(i)
    tip.show(
      <>
        <b>
          {r === 90 ? 'Week of ' : ''}
          {label(o[i]!.d)}
        </b>
        <TipRow c="var(--s1)" l="Opened" v={o[i]!.v} />
        <TipRow c="var(--s2)" l="Merged" v={m[i]!.v} />
      </>,
      e,
    )
  }
  const onLeave = () => {
    setHover(null)
    tip.hide()
  }

  return (
    <div ref={box}>
      {W > 0 && (
        <svg className="chart" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Pull requests opened and merged over ${RNAME[r]}`}>
          {[0, 1, 2, 3, 4].map((k) => (
            <g key={k}>
              <line className="gline" x1={pl} x2={W - pr + 8} y1={Y(k * step)} y2={Y(k * step)} />
              <text x={pl - 8} y={Y(k * step) + 4} style={ANCHOR_END}>
                {k * step}
              </text>
            </g>
          ))}
          {o.map((x, i) =>
            (i % every === 0 && X(n - 1) - X(i) > 48) || i === n - 1 ? (
              <text key={i} x={X(i)} y={H - 6} style={ANCHOR_MID}>
                {label(x.d)}
              </text>
            ) : null,
          )}
          <path d={line(o.map((x) => x.v))} fill="none" stroke="var(--s1)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          <path d={line(m.map((x) => x.v))} fill="none" stroke="var(--s2)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          <circle cx={X(n - 1)} cy={Y(lo)} r="4" fill="var(--s1)" stroke="var(--card)" strokeWidth="2" />
          <circle cx={X(n - 1)} cy={Y(lm)} r="4" fill="var(--s2)" stroke="var(--card)" strokeWidth="2" />
          <text className="lbl" x={X(n - 1) + 10} y={ly1 + 4}>
            Opened
          </text>
          <text className="lbl" x={X(n - 1) + 10} y={ly2 + 4}>
            Merged
          </text>
          <line x1={hover == null ? 0 : X(hover)} x2={hover == null ? 0 : X(hover)} y1={pt} y2={H - pb} stroke="var(--faint)" strokeDasharray="3 3" opacity={hover == null ? 0 : 1} />
          <circle cx={hover == null ? 0 : X(hover)} cy={hover == null ? 0 : Y(o[hover]!.v)} r="4" fill="var(--s1)" stroke="var(--card)" strokeWidth="2" opacity={hover == null ? 0 : 1} />
          <circle cx={hover == null ? 0 : X(hover)} cy={hover == null ? 0 : Y(m[hover]!.v)} r="4" fill="var(--s2)" stroke="var(--card)" strokeWidth="2" opacity={hover == null ? 0 : 1} />
          <rect className="hit" x={pl} y="0" width={W - pl - pr} height={H - pb} onMouseMove={onMove} onMouseLeave={onLeave} />
        </svg>
      )}
    </div>
  )
}

/** A repository's eight-point trend line. */
export function Sparkline({ name, r }: { name: string; r: Range }) {
  const R = rng(name.length * 13 + r)
  const v = Array.from({ length: 8 }, (_, i) => 2 + R() * 6 + i * 0.5)
  const mx = Math.max(...v)
  const pts = v.map((y, i) => `${i * 10},${20 - (y / mx) * 18}`).join(' ')
  return (
    <svg className="spk" width="72" height="22" viewBox="-1 0 72 22" aria-hidden="true">
      <polyline points={pts} fill="none" stroke="var(--s1)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}
