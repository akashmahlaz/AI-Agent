// Extra hours (spend by month against the monthly cap) and the payment method.
import { Link } from '@tanstack/react-router'
import { useLayoutEffect, useRef, useState } from 'react'
import { fmt, money } from '@/app/org/data'
import { route } from '@/app/org/routes'
import { cx } from '@/app/ui-kit/cx'
import { EXTRA, XH0, XH_NEW } from './billing.data'

const HT = 120
const TOP = 18
const BOT = 20

export function ExtraHours({ capUsd, fresh, onCap, onCapDone }: { capUsd: number; fresh: boolean; onCap: (v: number) => void; onCapDone: () => void }) {
  const svg = useRef<SVGSVGElement>(null)
  const [W, setW] = useState(420)
  const [raw, setRaw] = useState(String(capUsd))
  const [bad, setBad] = useState(false)
  useLayoutEffect(() => {
    const el = svg.current
    if (!el) return
    const ro = new ResizeObserver(() => setW(el.clientWidth || 420))
    ro.observe(el)
    setW(el.clientWidth || 420)
    return () => ro.disconnect()
  }, [])
  const XH = fresh ? XH_NEW : XH0
  const ph = HT - TOP - BOT
  const mx = Math.max(capUsd, 200)
  const cw = W / XH.length
  const bw = Math.min(56, cw - 24)
  const cy = TOP + ph - (capUsd / mx) * ph
  const y0 = TOP + ph
  const v = +raw
  return (
    <section className="card" aria-labelledby="bil-xT">
      <div className="xh">
        <h3 id="bil-xT" style={{ font: '500 15px var(--sans)' }}>
          Extra hours
        </h3>
        <p>When the whole workspace uses up its pool, work keeps going at $0.25 an hour, up to your monthly cap. Past the cap, new tasks wait until the 1st.</p>
        <svg ref={svg} className="xcsvg" role="img" aria-label="Extra-hour spend by month: September $0, October $0, November $153, December $0 so far" viewBox={`0 0 ${W} ${HT}`}>
          <line x1="0" x2={W} y1={y0 + 0.5} y2={y0 + 0.5} stroke="var(--grid)" />
          <line x1="0" x2={W} y1={cy} y2={cy} stroke="var(--faint)" strokeDasharray="3 3" />
          <text x={W - 2} y={cy - 5} style={{ textAnchor: 'end' }}>
            Cap {money(capUsd)}
          </text>
          {XH.map(([m, val, t], i) => {
            const x = i * cw + (cw - bw) / 2
            const hh = Math.max(val ? 4 : 2, (val / mx) * ph)
            return (
              <g key={m}>
                <path d={`M${x},${y0} V${y0 - hh + (val ? 4 : 0)} ${val ? `q0,-4 4,-4 H${x + bw - 4} q4,0 4,4` : `H${x + bw}`} V${y0} Z`} fill={val ? 'var(--warn)' : 'var(--line2)'}>
                  <title>
                    {t}: {money(val)}
                  </title>
                </path>
                <text x={x + bw / 2} y={HT - 4} style={{ textAnchor: 'middle' }}>
                  {m}
                </text>
                <text className="v" x={x + bw / 2} y={y0 - hh - 5} style={{ textAnchor: 'middle' }}>
                  {money(val)}
                </text>
              </g>
            )
          })}
        </svg>
      </div>
      <div className="row">
        <div className="rl">
          <b>Monthly cap on extra hours</b>
          <small>{bad ? 'Enter a dollar amount, or 0 to never pay for extra hours.' : v === 0 ? 'No extra hours. Once the pool is used, new tasks wait until the 1st.' : `Up to ${fmt(Math.round(capUsd / EXTRA))} extra hours. We email owners at 50% and 100%.`}</small>
        </div>
        <div className="rc">
          <span style={{ color: 'var(--faint)' }}>$</span>
          <input
            className={cx('inp mono', bad && 'bad')}
            type="number"
            min="0"
            step="50"
            style={{ width: 96 }}
            aria-label="Monthly cap in dollars"
            value={raw}
            onChange={(e) => {
              setRaw(e.target.value)
              const n = +e.target.value
              if (!Number.isFinite(n) || n < 0) {
                setBad(true)
                return
              }
              setBad(false)
              onCap(n)
            }}
            onBlur={() => !bad && onCapDone()}
            onKeyDown={(e) => e.key === 'Enter' && !bad && onCapDone()}
          />
        </div>
      </div>
    </section>
  )
}

export function PaymentMethod({ declined, onUpdate, none }: { declined: boolean; onUpdate: () => void; /** No card on file: payments aren't connected yet. */ none?: boolean }) {
  return (
    <section className="card" aria-labelledby="bil-pmT">
      <div className="xh">
        <h3 id="bil-pmT" style={{ font: '500 15px var(--sans)' }}>
          Payment method
        </h3>
        <p>Charged on the 1st of each month for seats and the month before’s extra hours.</p>
      </div>
      <div className="row">
        <div className="pm">
          <span className="cardart">{none ? '—' : 'VISA'}</span>
          <span className="rl">
            <b>{none ? 'No card on file' : 'Visa ending in 4242'}</b>
            <small>{none ? 'Payments aren’t connected yet, so nothing is charged. Invoices are kept as records.' : declined ? <span style={{ color: 'var(--del)' }}>Declined on Dec 1 · insufficient funds</span> : 'Expires 08/2028 · billed to Kirana Labs Private Limited'}</small>
          </span>
        </div>
        <div className="rc">
          <button type="button" className="btn sm" onClick={onUpdate}>
            Update
          </button>
        </div>
      </div>
      <div className="row">
        <div className="rl">
          <b>Pay by bank transfer instead</b>
          <small>On a yearly plan we can send an invoice with 30 days to pay.</small>
        </div>
        <div className="rc">
          <Link className="btn sm ghost" to={route('/contact')}>
            Talk to us
          </Link>
        </div>
      </div>
    </section>
  )
}
