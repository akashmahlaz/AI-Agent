// The audit log's special moment: seven days of events per hour, stacked by
// type, with the type legend that is also a filter. Hover an hour for its
// breakdown; click an hour or drag across hours to filter the list.
import { useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { KitLayer } from '@/app/ui-kit/layer'
import { H, HOURS, START, T, TYPES, type AuditEvent, type TypeId } from './audit.data'
import { fmtT, hm, hourCounts, hourLabel, match, rangeLabel, type Filters, type Tz } from './audit.logic'
import { Skel } from './bits'

const HT = 132
const TOP = 10
const BOT = 24
const PH = HT - TOP - BOT

export function Timeline({
  ev,
  F,
  now,
  tz,
  loading,
  onTypes,
  onRange,
}: {
  ev: AuditEvent[]
  F: Filters
  now: number
  tz: Tz
  loading: boolean
  onTypes: (types: Set<TypeId>) => void
  onRange: (r: [number, number] | null) => void
}) {
  const svg = useRef<SVGSVGElement>(null)
  const [W, setW] = useState(800)
  const [hover, setHover] = useState(-1)
  const [drag, setDrag] = useState<{ a: number; moved: boolean; range: [number, number] } | null>(null)
  const range = drag ? drag.range : F.range

  useLayoutEffect(() => {
    const el = svg.current
    if (!el) return
    const ro = new ResizeObserver(() => setW(el.clientWidth || 800))
    ro.observe(el)
    setW(el.clientWidth || 800)
    return () => ro.disconnect()
  }, [loading])

  const c = useMemo(() => hourCounts(ev, F, now), [ev, F, now])
  const tot = useMemo(() => c.map((o) => Object.values(o).reduce((a, b) => a + b, 0)), [c])
  // The legend's counts: each type on its own, with every other filter.
  const cnt = useMemo(() => {
    const out = Object.fromEntries(TYPES.map((t) => [t.id, 0])) as Record<TypeId, number>
    for (const e of ev) if (match(e, F, now, false, new Set([e.type]))) out[e.type]++
    return out
  }, [ev, F, now])
  const inView = useMemo(() => ev.filter((e) => match(e, { ...F, range }, now)).length, [ev, F, now, range])
  const busiest = useMemo(() => {
    let m = 0
    let i0 = 0
    tot.forEach((v, i) => {
      if (v > m) {
        m = v
        i0 = i
      }
    })
    return m ? hourLabel(tz, i0) : '\u2014'
  }, [tot, tz])

  const typeClick = (id: TypeId, solo: boolean) => {
    const all = F.types.size === TYPES.length
    if (solo || all) return onTypes(new Set([id])) // the first click isolates a type
    const next = new Set(F.types)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    onTypes(next.size ? next : new Set(TYPES.map((t) => t.id)))
  }

  const colAt = (ev: PointerEvent) => {
    const r = svg.current!.getBoundingClientRect()
    return Math.max(0, Math.min(HOURS - 1, Math.floor(((ev.clientX - r.left) / r.width) * HOURS)))
  }
  const [tip, setTip] = useState<{ i: number; x: number; top: number; bottom: number } | null>(null)
  const tipRef = useRef<HTMLDivElement>(null)
  // Place the tooltip above the hour, or below it when there's no room.
  useLayoutEffect(() => {
    const t = tipRef.current
    if (!t || !tip) return
    t.style.left = Math.min(innerWidth - 222, Math.max(12, tip.x - 105)) + 'px'
    t.style.top = (tip.top - t.offsetHeight - 8 < 8 ? tip.bottom + 8 : tip.top - t.offsetHeight - 8) + 'px'
  })

  const down = (e: PointerEvent<SVGSVGElement>) => {
    try {
      svg.current!.setPointerCapture(e.pointerId)
    } catch {
      /* capture is optional */
    }
    const i = colAt(e)
    setDrag({ a: i, moved: false, range: [i, i] })
    setTip(null)
  }
  const move = (e: PointerEvent<SVGSVGElement>) => {
    const i = colAt(e)
    if (drag) {
      setDrag({ a: drag.a, moved: drag.moved || i !== drag.a, range: [Math.min(drag.a, i), Math.max(drag.a, i)] })
      setHover(-1)
      return
    }
    setHover(i)
    const r = svg.current!.getBoundingClientRect()
    setTip({ i, x: r.left + ((i + 0.5) * r.width) / HOURS, top: r.top, bottom: r.bottom })
  }
  const up = (e: PointerEvent<SVGSVGElement>) => {
    if (!drag) return
    const i = colAt(e)
    const next: [number, number] | null = drag.moved ? drag.range : F.range && F.range[0] === i && F.range[1] === i ? null : [i, i]
    setDrag(null)
    onRange(next)
  }
  const leave = () => {
    if (drag) return
    setHover(-1)
    setTip(null)
  }

  // ---------- the chart ----------
  const mx = Math.max(4, ...tot)
  const cw = W / HOURS
  const bw = Math.max(1.5, cw - (cw > 4 ? 1.5 : 0.8))
  const y = (v: number) => TOP + PH - (v / mx) * PH
  const nx = Math.min(W - 1, ((now - START) / H) * cw)

  return (
    <section className="card tl" aria-labelledby="au-tlT">
      <div className="tlh">
        <div className="big">
          <span id="au-tlT">Last 7 days</span>
          <small>Drag across the chart to look at a stretch of time</small>
        </div>
        <span className="sp" />
        <div className="types" role="group" aria-label="Event types">
          {loading ? (
            <Skel w={420} h={28} />
          ) : (
            TYPES.map((t) => {
              const on = F.types.has(t.id)
              return (
                <button key={t.id} type="button" className="ty" aria-pressed={on} onClick={(e) => typeClick(t.id, e.altKey || e.metaKey)}>
                  <i style={{ background: t.c }} />
                  {t.n}
                  <span className="n">{cnt[t.id]}</span>
                </button>
              )
            })
          )}
        </div>
      </div>
      <div className="tlw">
        <svg
          ref={svg}
          className="tlsvg"
          role="img"
          aria-label="Events per hour over the last seven days, stacked by type. Drag to filter the list to a time range."
          viewBox={`0 0 ${W} ${HT}`}
          onPointerDown={loading ? undefined : down}
          onPointerMove={loading ? undefined : move}
          onPointerUp={loading ? undefined : up}
          onPointerLeave={loading ? undefined : leave}
        >
          {!loading && (
            <>
              <line className="gl" x1="0" x2={W} y1={TOP + PH + 0.5} y2={TOP + PH + 0.5} />
              <line className="gl" x1="0" x2={W} y1={y(mx / 2)} y2={y(mx / 2)} />
              {Array.from({ length: 7 }, (_, d) => {
                const x = d * 24 * cw
                return (
                  <g key={d}>
                    {d > 0 && <line className="day" x1={x} x2={x} y1={TOP} y2={TOP + PH} />}
                    <text className="d" x={x + 4} y={HT - 6}>
                      {fmtT(tz, START + d * 24 * H + 12 * H, { weekday: 'short', day: 'numeric' })}
                    </text>
                  </g>
                )
              })}
              <text x="2" y={TOP + 8}>
                {mx} an hour
              </text>
              {range && <rect className="brush" x={range[0] * cw} y={TOP - 6} width={(range[1] - range[0] + 1) * cw} height={PH + 6} rx="4" />}
              {hover >= 0 && <rect className="hov" x={hover * cw} y={TOP - 6} width={cw} height={PH + 6} rx="2" />}
              {c.map((col, i) => {
                if (!tot[i]) return null
                const dim = range && (i < range[0] || i > range[1])
                const order = TYPES.filter((t) => F.types.has(t.id) && col[t.id])
                let acc = 0
                return (
                  <g key={i} className={dim ? 'col dim' : 'col'}>
                    {order.map((t, k) => {
                      const v = col[t.id]
                      const y1 = y(acc + v)
                      const y0 = y(acc)
                      const gap = k < order.length - 1 ? 1 : 0
                      const hgt = Math.max(1.2, y0 - y1 - gap)
                      acc += v
                      return <rect key={t.id} x={i * cw + (cw - bw) / 2} y={y0 - hgt} width={bw} height={hgt} rx={k === order.length - 1 ? Math.min(2, bw / 2) : 0} fill={t.c} />
                    })}
                  </g>
                )
              })}
              <line className="now" x1={nx} x2={nx} y1={TOP - 4} y2={TOP + PH} />
              <text className="nowl" x={nx - 4} y={TOP + 2} style={{ textAnchor: 'end' }}>
                Now
              </text>
            </>
          )}
        </svg>
      </div>
      <div className="tlf">
        {loading ? (
          <Skel w={240} h={12} />
        ) : range ? (
          <>
            <span>
              Showing <b>{rangeLabel(tz, range)}</b> · {inView} event{inView === 1 ? '' : 's'}
            </span>
            <span className="sp" />
            {!drag && (
              <button type="button" className="btn sm ghost" onClick={() => onRange(null)}>
                Clear range
              </button>
            )}
          </>
        ) : (
          <>
            <span>
              <b>{inView}</b> events in view · busiest hour <b>{busiest}</b>
            </span>
            <span className="sp" />
            <span className="tzn">Times in {tz === 'UTC' ? 'UTC' : 'India (IST)'}</span>
          </>
        )}
      </div>
      {tip && (
        <KitLayer>
          <div className="pg-audit-layer">
            <div ref={tipRef} className="tip on" role="tooltip">
              <b>
                {hourLabel(tz, tip.i)}{'\u2013'}{hm(tz, START + (tip.i + 1) * H)}
              </b>
              {tot[tip.i] ? (
                <div className="k">
                  {TYPES.filter((x) => c[tip.i]![x.id] && F.types.has(x.id)).map((x) => (
                    <TipRow key={x.id} id={x.id} n={c[tip.i]![x.id]} />
                  ))}
                </div>
              ) : (
                <span style={{ color: 'var(--faint)' }}>No events</span>
              )}
              <div className="tot">
                <span>{tot[tip.i] ? 'Click or drag to filter' : 'Quiet hour'}</span>
                <span>{tot[tip.i]}</span>
              </div>
            </div>
          </div>
        </KitLayer>
      )}
    </section>
  )
}

function TipRow({ id, n }: { id: TypeId; n: number }) {
  return (
    <>
      <i style={{ background: T[id].c }} />
      <span>{T[id].n}</span>
      <span>{n}</span>
    </>
  )
}
