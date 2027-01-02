// Credits used this month, by group, person or repository, as stacked daily
// bars (the rest of the month projected) or as a table.
import { useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { credits, roundStep } from '@/lib/usage'
import { KitLayer } from '@/app/ui-kit/layer'
import { Seg } from '@/app/ui-kit/controls'
import { cx } from '@/app/ui-kit/cx'
import { DAYS, MON, TODAY, USED, series, type Budgets, type Dim } from './billing.data'
import { Skel } from './bits'

const HT = 240
const TOP = 14
const BOT = 22
const LEFT = 40

export function Usage({ B, mode }: { B: Budgets; mode: 'filled' | 'loading' | 'empty' }) {
  const [dim, setDim] = useState<Dim>('group')
  const [view, setView] = useState<'chart' | 'table'>('chart')
  const S = useMemo(() => series(dim, B), [dim, B])
  const svg = useRef<SVGSVGElement>(null)
  const [size, setSize] = useState({ w: 900, h: HT })
  const [hov, setHov] = useState(-1)
  const [tip, setTip] = useState<{ i: number; x: number; top: number } | null>(null)
  const fresh = mode === 'empty'
  const loading = mode === 'loading'

  useLayoutEffect(() => {
    const el = svg.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth || 900, h: el.clientHeight || HT }))
    ro.observe(el)
    setSize({ w: el.clientWidth || 900, h: el.clientHeight || HT })
    return () => ro.disconnect()
  }, [view, fresh])

  const W = size.w
  const Ht = size.h
  const ph = Ht - TOP - BOT
  const pw = W - LEFT - 4
  const tot = Array.from({ length: DAYS }, (_, i) => (i < TODAY ? S.reduce((a, s) => a + s.d[i]!, 0) : S.reduce((a, s) => a + s.v / TODAY, 0)))
  const step = roundStep(Math.max(4, ...tot))
  const mx = Math.ceil(Math.max(4, ...tot) / step) * step
  const cw = pw / DAYS
  const bw = Math.min(22, cw - 4)
  const y = (v: number) => TOP + ph - (v / mx) * ph

  const move = (e: PointerEvent<SVGSVGElement>) => {
    const r = svg.current!.getBoundingClientRect()
    const sx = ((e.clientX - r.left) / r.width) * W
    const i = Math.floor((sx - LEFT) / cw)
    if (i < 0 || i >= DAYS) return leave()
    setHov(i)
    setTip({ i, x: r.left + ((LEFT + (i + 0.5) * cw) / W) * r.width, top: r.top })
  }
  const leave = () => {
    setHov(-1)
    setTip(null)
  }

  const all = S.reduce((a, s) => a + s.v, 0)
  const mxv = Math.max(...S.map((s) => s.v))
  return (
    <section className="card mt" aria-labelledby="bil-uT">
      <div className="uh">
        <h3 id="bil-uT">
          Credits used in {MON[1]}<small>{fresh ? `${MON[1]} 2026` : `${credits(USED)} so far, one bar a day${TODAY < DAYS ? `, ${MON[0]} ${TODAY + 1 < DAYS ? `${TODAY + 1} to ${DAYS}` : DAYS} at today’s pace` : ''}`}</small>
        </h3>
        {!fresh && (
          <>
            <Seg
              label="Break down by"
              options={[
                ['group', 'Group'],
                ['person', 'Person'],
                ['repo', 'Repository'],
              ]}
              value={dim}
              onChange={setDim}
            />
            <Seg
              label="View"
              options={[
                ['chart', 'Chart'],
                ['table', 'Table'],
              ]}
              value={view}
              onChange={setView}
            />
          </>
        )}
      </div>
      {fresh ? (
        <div className="newbox">
          <div className="ghost" aria-hidden>
            <i />
            <i style={{ width: 60 }} />
            <i style={{ width: 90 }} />
          </div>
          <b>Nothing used yet</b>
          <small>Credits show up here day by day as your team hands work to the agents, split by group, person or repository.</small>
        </div>
      ) : view === 'chart' ? (
        <div>
          <div className="ulegend">
            {loading ? (
              <Skel w={360} h={12} />
            ) : (
              <>
                {S.map((s) => (
                  <span key={s.n}>
                    <i style={{ background: s.col }} />
                    {s.mono ? (
                      <span className="mono" style={{ fontSize: 12 }}>
                        {s.n}
                      </span>
                    ) : (
                      s.n
                    )}
                  </span>
                ))}
                <span className="p">
                  <i />
                  Projected
                </span>
              </>
            )}
          </div>
          <div className="cw">
            <svg ref={svg} className="ucsvg" role="img" aria-label={`Credits used per day in ${MON[1]}, stacked`} viewBox={`0 0 ${W} ${Ht}`} onPointerMove={loading ? undefined : move} onPointerLeave={leave}>
              {!loading && (
                <>
                  {Array.from({ length: Math.round(mx / step) + 1 }, (_, k) => {
                    const v = step * k
                    return (
                      <g key={k}>
                        <line className="gl" x1={LEFT} x2={W} y1={y(v) + 0.5} y2={y(v) + 0.5} />
                        <text x={LEFT - 8} y={y(v) + 4} style={{ textAnchor: 'end' }}>
                          {credits(v)}
                        </text>
                      </g>
                    )
                  })}
                  {hov >= 0 && <rect className="hov" x={LEFT + hov * cw} y={TOP - 4} width={cw} height={ph + 4} rx="4" />}
                  {Array.from({ length: DAYS }, (_, i) => {
                    const x = LEFT + i * cw + (cw - bw) / 2
                    const proj = i >= TODAY
                    let acc = 0
                    const label = ((i + 1) % 5 === 1 && !(cw < 16 && i === TODAY)) || i === TODAY - 1 || i === DAYS - 1
                    return (
                      <g key={i}>
                        {S.map((s, k) => {
                          const v = proj ? s.v / TODAY : s.d[i]!
                          const y1 = y(acc + v)
                          const y0 = y(acc)
                          const last = k === S.length - 1
                          const hh = Math.max(0.5, y0 - y1 - (last ? 0 : 2))
                          acc += v
                          return last ? (
                            <path key={k} d={`M${x},${y0} V${y0 - hh + 3} q0,-3 3,-3 H${x + bw - 3} q3,0 3,3 V${y0} Z`} fill={s.col} opacity={proj ? 0.32 : undefined} />
                          ) : (
                            <rect key={k} x={x} y={y0 - hh} width={bw} height={hh} fill={s.col} opacity={proj ? 0.32 : undefined} />
                          )
                        })}
                        {label && (
                          <text x={x + bw / 2} y={Ht - 6} style={i === TODAY - 1 ? { textAnchor: 'middle', fill: 'var(--ink)', fontWeight: 500 } : { textAnchor: 'middle' }}>
                            {i === TODAY - 1 ? 'Today' : i + 1}
                          </text>
                        )}
                      </g>
                    )
                  })}
                  <line className="tdy" x1={LEFT + TODAY * cw - 1} x2={LEFT + TODAY * cw - 1} y1={TOP - 4} y2={TOP + ph} />
                </>
              )}
            </svg>
          </div>
        </div>
      ) : (
        <div>
          <table className="tbl utable">
            <thead>
              <tr>
                <th>{dim === 'group' ? 'Group' : dim === 'person' ? 'Person' : 'Repository'}</th>
                <th className="hide-s">{dim === 'repo' ? 'Used by' : dim === 'person' ? 'Group' : 'Lead'}</th>
                <th style={{ width: '30%' }} className="hide-s" />
                <th className="num">Credits</th>
                <th className="num">Share</th>
                <th className="num hide-s">{dim === 'group' ? 'Budget' : 'Tasks'}</th>
              </tr>
            </thead>
            <tbody>
              {S.map((s) => (
                <tr key={s.n}>
                  <td>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <i className="gdot" style={{ background: s.col }} />
                      {s.mono ? <span className="mono">{s.n}</span> : s.n}
                    </span>
                  </td>
                  <td className="hide-s" style={{ color: 'var(--soft)' }}>
                    {s.sub}
                  </td>
                  <td className="hide-s">
                    <span className="bar" style={{ width: (s.v / mxv) * 100 + '%', background: s.col }} />
                  </td>
                  <td className="num">{credits(s.v)}</td>
                  <td className="num">{Math.round((s.v / Math.max(all, 1e-9)) * 100)}%</td>
                  <td className="num hide-s">{s.extra}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {tip && (
        <KitLayer>
          <div className="pg-billing-layer">
            <div className={cx('tip on')} role="tooltip" style={{ left: Math.min(innerWidth - 232, Math.max(12, tip.x + 14)), top: Math.max(12, tip.top + 10) }}>
              <b>
                {MON[1]} {tip.i + 1}
                {tip.i >= TODAY ? ' · projected' : ''}
              </b>
              <div className="k">
                {S.map((s) => (
                  <TipRow key={s.n} col={s.col} n={s.n} v={tip.i >= TODAY ? s.v / TODAY : s.d[tip.i]!} />
                ))}
              </div>
              <div className="tot">
                <span>Credits that day</span>
                <span>{credits(tot[tip.i]!)}</span>
              </div>
            </div>
          </div>
        </KitLayer>
      )}
    </section>
  )
}

function TipRow({ col, n, v }: { col: string; n: string; v: number }) {
  return (
    <>
      <i style={{ background: col }} />
      <span>{n}</span>
      <span>{credits(v)}</span>
    </>
  )
}
