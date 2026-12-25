// Usage: workspace hours this month and last, a bar chart per day with a
// tooltip and a table view, splits by agent and repository, and limits.
// Sample data, priced with the current plan.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AGENT_SHARES, PERIODS, PLANS, REPO_SHARES, sum, tasksOn, type PeriodId } from '../settings.data'
import s from '../settings.module.css'
import { cx, fmt, money, n0, Sec, useActive, useStore } from '../store'

const dayName = (month: number, d: number) => new Date(2026, month, d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })

export function Usage() {
  const store = useStore()
  const [period, setPeriod] = useState<PeriodId>('dec')
  const [table, setTable] = useState(false)
  const Pd = PERIODS[period]
  const used = sum(Pd.data)
  const incl = Pd.incl ?? store.includedHours
  const rate = Pd.incl ? (Pd.extra ?? null) : PLANS[store.plan].extra
  const proj = period === 'dec' ? (used / Pd.data.length) * Pd.days : used
  const over = Math.max(0, used - incl)
  const projTxt =
    proj <= incl
      ? 'Within your plan'
      : rate
        ? `About ${fmt(proj - incl)} extra hours, ${money(Math.round((proj - incl) * rate * 100) / 100)} at $${rate.toFixed(2)} each`
        : `About ${fmt(proj - incl)} hours over. New tasks wait until January 1`
  const extraRate = PLANS[store.plan].extra

  return (
    <Sec id="usage" desc="A workspace hour is the time a task's private workspace is running, counted by the minute. A task with four agents still counts once, and waiting for you costs nothing.">
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <div className={s.seg} role="group" aria-label="Billing period">
          {(['dec', 'nov'] as const).map((p) => (
            <button key={p} type="button" aria-pressed={period === p} onClick={() => setPeriod(p)}>
              {PERIODS[p].name}
            </button>
          ))}
        </div>
        <span style={{ color: 'var(--faint)', fontSize: 13 }}>{Pd.note}</span>
      </div>
      <div className={s.tiles}>
        <Tile label="Workspace hours used" value={fmt(used)} sub={`of ${n0(incl)} included`} bar={Math.min(100, (used / incl) * 100)} />
        <Tile
          label={period === 'dec' ? 'Projected by Dec 31' : 'Extra hours billed'}
          value={period === 'dec' ? fmt(proj) : fmt(over)}
          sub={period === 'dec' ? projTxt : over ? `${money(Math.round(over * (rate ?? 0) * 100) / 100)} on the Dec 1 invoice` : 'Stayed within the plan'}
        />
        <Tile label="Tasks run" value={n0(Pd.tasks)} sub={`${((used / Pd.tasks) * 60).toFixed(0)} workspace minutes each`} />
        <Tile label="Pull requests opened" value={n0(Pd.prs)} sub={`${Pd.tokens} tokens on your keys`} />
      </div>
      <div className={cx(s.card, s.chartcard)}>
        <div className={s.chhead}>
          <b>Workspace hours per day</b>
          <small>
            {Pd.name} · {fmt(used)} hours
          </small>
          <span className={s.sp} />
          <button type="button" className={cx(s.btn, s.sm)} aria-expanded={table} onClick={() => setTable((t) => !t)}>
            {table ? 'Hide table' : 'Show as table'}
          </button>
        </div>
        <Chart period={period} incl={incl} />
        {table && (
          <div style={{ maxHeight: 260, overflow: 'auto', marginTop: 8 }}>
            <table className={s.tbl}>
              <thead>
                <tr>
                  <th>Day</th>
                  <th className={s.num}>Workspace hours</th>
                </tr>
              </thead>
              <tbody>
                {Pd.data.map((v, i) => (
                  <tr key={i}>
                    <td>{dayName(Pd.month, i + 1)}</td>
                    <td className={s.num}>{fmt(v)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <div className={s.two}>
        <div className={s.card}>
          <h3>By agent</h3>
          <div className={s.hbars}>
            {AGENT_SHARES.map(([k, n, c, share]) => (
              <HBar
                key={k}
                label={
                  <>
                    <span className={cx(s.ag, s[c])}>{k}</span>
                    {n}
                  </>
                }
                width={(share / 0.54) * 100}
                value={`${fmt(used * share)} h`}
              />
            ))}
          </div>
        </div>
        <div className={s.card}>
          <h3>By repository</h3>
          <div className={s.hbars}>
            {REPO_SHARES.map(([n, share]) => (
              <HBar key={n} label={n} mono width={(share / 0.577) * 100} value={`${fmt(used * share)} h`} />
            ))}
          </div>
        </div>
      </div>
      <div className={s.blk}>
        <h2>Limits and alerts</h2>
        <div className={s.card}>
          <div className={s.row}>
            <div className={s.rl}>
              <b>Email me at 80% and 100% of included hours</b>
              <small>Sent to {store.email || 'you'} and every admin.</small>
            </div>
            <div className={s.rc}>
              <input type="checkbox" className={s.sw} defaultChecked aria-label="Alert at 80 and 100 percent" />
            </div>
          </div>
          <div className={s.row}>
            <div className={s.rl}>
              <b>When included hours run out</b>
              <small>Running tasks always finish their current step either way.</small>
            </div>
            <div className={s.rc}>
              <select key={extraRate ?? 'none'} className={s.sel} style={{ width: 290, maxWidth: '100%' }} aria-label="When included hours run out" defaultValue={extraRate ? 'go' : 'pause'}>
                <option value="go" disabled={!extraRate}>
                  {extraRate ? `Keep going at $${extraRate.toFixed(2)} per extra hour` : 'Extra hours are not available on Free'}
                </option>
                <option value="pause">Pause new tasks until next month</option>
              </select>
            </div>
          </div>
          <div className={s.row}>
            <div className={s.rl}>
              <b>Monthly spending cap for extra hours</b>
            </div>
            <div className={s.rc}>
              <div style={{ position: 'relative' }}>
                <span style={{ position: 'absolute', left: 12, top: 9, color: 'var(--faint)' }}>$</span>
                <input className={cx(s.inp, 'mono')} defaultValue="50" style={{ width: 110, paddingLeft: 24 }} aria-label="Spending cap in dollars" inputMode="numeric" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </Sec>
  )
}

function Tile({ label, value, sub, bar }: { label: string; value: string; sub: string; bar?: number }) {
  return (
    <div className={s.tile}>
      <small>{label}</small>
      <b>{value}</b>
      <span>{sub}</span>
      {bar !== undefined && (
        <div className={s.bar}>
          <i style={{ width: `${bar}%` }} />
        </div>
      )}
    </div>
  )
}

function HBar({ label, width, value, mono }: { label: ReactNode; width: number; value: string; mono?: boolean }) {
  return (
    <div className={s.hb}>
      <span className={cx(s.lbl, mono && 'mono')} style={mono ? { fontSize: 12.5 } : undefined}>
        {label}
      </span>
      <span className={s.track}>
        <i style={{ width: `${width}%` }} />
      </span>
      <span className={s.val}>{value}</span>
    </div>
  )
}

const H = 260
const L = 30
const R = 8
const T = 14
const B = 26

/** Bars per day with an even-pace line; hover or focus a day for its numbers. */
function Chart({ period, incl }: { period: PeriodId; incl: number }) {
  const Pd = PERIODS[period]
  const active = useActive()
  const ref = useRef<SVGSVGElement>(null)
  const tipRef = useRef<HTMLDivElement>(null)
  const [W, setW] = useState(0)
  const [hov, setHov] = useState<number | null>(null)
  const [tipX, setTipX] = useState(8)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setW(el.getBoundingClientRect().width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [active])

  const pace = incl / Pd.days
  const max = Math.max(50, Math.ceil(Math.max(pace, ...Pd.data) / 10) * 10)
  const step = max > 100 ? 25 : 10
  const y = (v: number) => T + (H - T - B) * (1 - v / max)
  const slot = (W - L - R) / Pd.days
  const bw = Math.min(24, slot * 0.62)

  useEffect(() => {
    if (hov === null || !tipRef.current || !ref.current) return
    const card = ref.current.parentElement!.getBoundingClientRect()
    const svgBox = ref.current.getBoundingClientRect()
    const tw = tipRef.current.offsetWidth
    const center = svgBox.left - card.left + L + slot * hov + slot / 2
    setTipX(Math.max(8, Math.min(card.width - tw - 8, center - tw / 2)))
  }, [hov, slot])

  const v = hov !== null ? Pd.data[hov] : undefined
  const tasks = v !== undefined ? tasksOn(v) : 0
  const ticks: number[] = []
  for (let t = 0; t <= max; t += step) ticks.push(t)
  const labels: number[] = []
  for (let d = 1; d <= Pd.days; d++) if (d === 1 || (d % 7 === 1 && Pd.days - d >= 4) || d === Pd.days) labels.push(d)

  return (
    <>
      <svg ref={ref} className={cx(s.chart, hov !== null && s.hov)} role="img" aria-label="Workspace hours per day" viewBox={W ? `0 0 ${W} ${H}` : undefined} onMouseLeave={() => setHov(null)}>
        {W > 0 && (
          <>
            {ticks.map((t) => (
              <g key={t}>
                <line className={s.gl} x1={L} x2={W - R} y1={y(t)} y2={y(t)} />
                <text className={s.ax} x={L - 8} y={y(t) + 4} style={{ textAnchor: 'end' }}>
                  {t}
                </text>
              </g>
            ))}
            {labels.map((d) => (
              <text key={d} className={s.ax} x={L + slot * (d - 0.5)} y={H - 6} style={{ textAnchor: 'middle' }}>
                {Pd.name.slice(0, 3)} {d}
              </text>
            ))}
            {Array.from({ length: Pd.days }, (_, d) => {
              const x = L + slot * d + (slot - bw) / 2
              const val = Pd.data[d]
              if (val === undefined) return <rect key={d} className={s.fut} x={x} y={y(0) - 2} width={bw} height={2} rx={1} />
              const top = y(val)
              const r = Math.min(4, bw / 2, y(0) - top)
              return <path key={d} className={cx(s.bar, hov === d && s.on)} d={`M${x} ${y(0)}V${top + r}Q${x} ${top} ${x + r} ${top}H${x + bw - r}Q${x + bw} ${top} ${x + bw} ${top + r}V${y(0)}Z`} />
            })}
            <line className={s.ref} x1={L} x2={W - R} y1={y(pace)} y2={y(pace)} />
            <text className={s.reft} x={W - R} y={y(pace) - 6} style={{ textAnchor: 'end' }}>
              Even pace {fmt(pace)} h a day
            </text>
            {Pd.data.map((val, d) => (
              <rect
                key={d}
                className={s.hit}
                x={L + slot * d}
                y={T}
                width={slot}
                height={H - T - B}
                tabIndex={0}
                aria-label={`${dayName(Pd.month, d + 1)}: ${fmt(val)} workspace hours`}
                onMouseMove={() => setHov(d)}
                onFocus={() => setHov(d)}
                onBlur={() => setHov(null)}
              />
            ))}
          </>
        )}
      </svg>
      <div ref={tipRef} className={cx(s.tip, hov !== null && s.on)} style={{ left: tipX, top: 44 }}>
        {hov !== null && v !== undefined && (
          <>
            <b>
              {dayName(Pd.month, hov + 1)}
              {period === 'dec' && hov === Pd.data.length - 1 ? ' · so far' : ''}
            </b>
            <span>
              {fmt(v)} workspace hours · {tasks} task{tasks === 1 ? '' : 's'}
            </span>
          </>
        )}
      </div>
    </>
  )
}
