// Usage: the credits left and how long they last, and what this month's and
// last month's went on: by day, task, repository and agent.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { api } from '@/lib/api'
import { NAME } from '@/lib/brand'
import { credits, creditsOf, creditsQuery, currentMonth, roundStep, shortDay, usageQuery } from '@/lib/usage'
import s from '../settings.module.css'
import { cx, n0, Sec, useActive, useStore } from '../store'

const named = (month: string, o: Intl.DateTimeFormatOptions, day = 1) => new Date(`${month}-${String(day).padStart(2, '0')}T00:00:00Z`).toLocaleDateString('en-US', { ...o, timeZone: 'UTC' })
const compact = (n: number) => n.toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 1 })

export function Usage() {
  const store = useStore()
  const [back, setBack] = useState(0)
  const [table, setTable] = useState(false)
  const month = currentMonth(back)
  const { data: c } = useQuery(creditsQuery)
  const q = useQuery(usageQuery(month))
  const u = q.data
  const used = u?.days.reduce((a, b) => a + b, 0) ?? 0
  const top = Math.max(0, ...(u?.days ?? []))
  const day = (d: number) => named(month, { weekday: 'short', month: 'short', day: 'numeric' }, d)

  return (
    <Sec id="usage" desc={`A credit is one cent of what a model’s provider charges for the work, so a task uses what it really cost and nothing on top. Your own model keys, and models that are free, use no credits.`}>
      {c?.on && (
        <div className={cx(s.card, s.credits)}>
          <div className={s.rl}>
            <b>{creditsOf(c.left)} left</b>
            <small>
              {c.left <= 0
                ? c.free
                  ? `${c.free} takes no credits, so you can go on with it. Tasks on other models wait for credits.`
                  : 'Running tasks wait for credits and go on by themselves.'
                : c.runsOut
                  ? `At ${credits(c.perDay)} a day they last until about ${shortDay(c.runsOut)}.`
                  : c.perDay > 0
                    ? `At ${credits(c.perDay)} a day they last until new ones come.`
                    : `Nothing used in the last week.`}{' '}
              {c.resets && `${credits(c.limit)} new ones on ${shortDay(c.resets)}.`}
            </small>
          </div>
          {store.current?.role === 'owner' && (
            <Link className={cx(s.btn, c.percent >= 80 && s.pri)} to="/settings" search={{ section: 'billing' }}>
              {c.plan === 'free' ? 'Get more credits' : 'Add credits'}
            </Link>
          )}
          <div className={s.meter} role="img" aria-label={`${c.percent}% used`}>
            <b className={c.percent >= 80 ? s.low : undefined} style={{ width: `${c.percent}%` }} />
          </div>
          <dl>
            <Part label={`${c.planName} plan`} value={c.limit} />
            {c.carried > 0 && <Part label="From last month" value={c.carried} />}
            {c.packs > 0 && <Part label={`Added credits left${c.packEnds ? `, until ${shortDay(c.packEnds)}` : ''}`} value={c.packs} />}
            <Part label={c.resets ? 'Used this month' : 'Used'} value={c.used} />
          </dl>
        </div>
      )}
      <div className={s.seg} role="group" aria-label="Month">
        {[0, 1].map((b) => (
          <button key={b} type="button" aria-pressed={back === b} onClick={() => setBack(b)}>
            {named(currentMonth(b), { month: 'long' })}
          </button>
        ))}
      </div>
      {q.isError && !u ? (
        <div className={cx(s.card, s.cfoot)}>
          <small role="alert">Your usage didn’t load.</small>
          <button type="button" className={s.btn} onClick={() => void q.refetch()}>
            Try again
          </button>
        </div>
      ) : (
        <>
          <div className={s.tiles}>
            <Tile label="Credits used" value={credits(used)} sub={top ? `Most in a day: ${credits(top)}` : ' '} />
            <Tile label="Tasks" value={n0(u?.tasks ?? 0)} sub={u?.tasks ? `${creditsOf(used / u.tasks)} each` : ' '} />
            <Tile label="Pull requests" value={n0(u?.prs ?? 0)} sub="opened by tasks" />
            <Tile label="Agent time" value={`${credits(u?.hours ?? 0)} h`} sub={`${compact(u?.tokens ?? 0)} tokens`} />
          </div>
          <div className={cx(s.card, s.chartcard)}>
            <div className={s.chhead}>
              <b>Credits per day</b>
              <span className={s.sp} />
              <button type="button" className={cx(s.btn, s.sm)} aria-expanded={table} onClick={() => setTable((t) => !t)}>
                {table ? 'Hide table' : 'Show as table'}
              </button>
            </div>
            <Chart data={u?.days ?? []} days={u?.daysInMonth ?? 30} day={day} today={!back} short={named(month, { month: 'short' })} />
            {table && (
              <div style={{ maxHeight: 260, overflow: 'auto', marginTop: 8 }}>
                <table className={s.tbl}>
                  <thead>
                    <tr>
                      <th>Day</th>
                      <th className={s.num}>Credits</th>
                    </tr>
                  </thead>
                  <tbody>
                    {u?.days.map((v, i) => (
                      <tr key={i}>
                        <td>{day(i + 1)}</td>
                        <td className={s.num}>{credits(v)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          {u && !!u.byTask.length && (
            <div className={s.card}>
              <table className={s.tbl}>
                <thead>
                  <tr>
                    <th>Tasks that used the most</th>
                    <th className={s.num}>Credits</th>
                  </tr>
                </thead>
                <tbody>
                  {u.byTask.map((t) => (
                    <tr key={t.id}>
                      <td>
                        <Link to="/chat/$id" params={{ id: t.id }}>
                          {t.title}
                        </Link>
                      </td>
                      <td className={s.num}>{credits(t.credits)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {u && used > 0 && (
            <div className={u.byAgent.length > 1 ? s.two : s.one}>
              {/* Only worth showing once the workspace's own agents did some of the work. */}
              {u.byAgent.length > 1 && <Bars title="By agent" rows={u.byAgent.map(([k, n]) => [k === 'lovecode' ? NAME : k, n])} />}
              <Bars title="By repository" rows={u.byRepo} mono />
            </div>
          )}
        </>
      )}
      {(store.lead || store.current?.role === 'owner') && <Alerts />}
    </Sec>
  )
}

/** The emails before the credits end. */
function Alerts() {
  const store = useStore()
  const qc = useQueryClient()
  const key = ['billing-summary', store.wsId]
  const q = useQuery({ queryKey: key, queryFn: () => api<{ poolAlerts: boolean }>(`/workspaces/${store.wsId}/billing`), enabled: !!store.wsId, retry: 0, staleTime: 60_000 })
  const save = async (on: boolean) => {
    try {
      await api(`/workspaces/${store.wsId}/billing/alerts`, { method: 'PUT', body: JSON.stringify({ on }) })
      await qc.invalidateQueries({ queryKey: key })
      store.toast(on ? 'Emails on at 80% and 100%' : 'Emails off')
    } catch (e) {
      store.toast(e instanceof Error ? e.message : 'Could not save that')
    }
  }
  return (
    <div className={s.card}>
      <div className={s.row}>
        <div className={s.rl}>
          <b>Email me when 80% and 100% of the credits are used</b>
          <small>{store.team ? 'Goes to every owner and admin.' : `Goes to ${store.email || 'you'}.`}</small>
        </div>
        <div className={s.rc}>
          <input type="checkbox" className={s.sw} disabled={!q.data} checked={q.data?.poolAlerts ?? true} aria-label="Email at 80 and 100 percent" onChange={(e) => void save(e.target.checked)} />
        </div>
      </div>
    </div>
  )
}

const Part = ({ label, value }: { label: string; value: number }) => (
  <div>
    <dt>{label}</dt>
    <dd>{credits(value)}</dd>
  </div>
)

const Tile = ({ label, value, sub }: { label: string; value: string; sub: string }) => (
  <div className={s.tile}>
    <small>{label}</small>
    <b>{value}</b>
    <span>{sub}</span>
  </div>
)

function Bars({ title, rows, mono }: { title: string; rows: [string, number][]; mono?: boolean }) {
  const max = Math.max(1e-9, ...rows.map((r) => r[1]))
  return (
    <div className={s.card}>
      <h3>{title}</h3>
      <div className={s.hbars}>
        {rows.map(([n, v]) => (
          <div key={n} className={s.hb}>
            <span className={cx(s.lbl, mono && 'mono')} style={mono ? { fontSize: 12.5 } : undefined}>
              {n}
            </span>
            <span className={s.track}>
              <i style={{ width: `${(v / max) * 100}%` }} />
            </span>
            <span className={s.val}>{credits(v)}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

const H = 220
const L = 38
const R = 8
const T = 14
const B = 26

/** A bar for each day; hover or focus one for its number. */
function Chart({ data, days, day, today, short }: { data: number[]; days: number; day: (d: number) => string; today: boolean; short: string }) {
  const active = useActive()
  const ref = useRef<SVGSVGElement>(null)
  const [W, setW] = useState(0)
  const [hov, setHov] = useState<number | null>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setW(el.getBoundingClientRect().width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [active])

  const step = roundStep(Math.max(4, ...data))
  const max = Math.ceil(Math.max(4, ...data) / step) * step
  const y = (v: number) => T + (H - T - B) * (1 - v / max)
  const slot = (W - L - R) / days
  const bw = Math.min(24, slot * 0.62)
  const mid = (d: number) => L + slot * (d + 0.5)
  const ticks = Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step)
  const shown = Array.from({ length: days }, (_, i) => i + 1).filter((d) => d === days || (d % 7 === 1 && days - d >= 4))
  const v = hov === null ? undefined : data[hov]

  return (
    <>
      <svg ref={ref} className={cx(s.chart, hov !== null && s.hov)} style={{ height: H }} role="img" aria-label="Credits per day" viewBox={W ? `0 0 ${W} ${H}` : undefined} onMouseLeave={() => setHov(null)}>
        {W > 0 && (
          <>
            {ticks.map((t) => (
              <g key={t}>
                <line className={s.gl} x1={L} x2={W - R} y1={y(t)} y2={y(t)} />
                <text className={s.ax} x={L - 8} y={y(t) + 4} style={{ textAnchor: 'end' }}>
                  {compact(t)}
                </text>
              </g>
            ))}
            {shown.map((d) => (
              <text key={d} className={s.ax} x={mid(d - 1)} y={H - 6} style={{ textAnchor: 'middle' }}>
                {short} {d}
              </text>
            ))}
            {Array.from({ length: days }, (_, d) => {
              const x = mid(d) - bw / 2
              const val = data[d]
              if (!val) return <rect key={d} className={s.fut} x={x} y={y(0) - 2} width={bw} height={2} rx={1} />
              const top = Math.min(y(val), y(0) - 2)
              const r = Math.min(4, bw / 2, y(0) - top)
              return <path key={d} className={cx(s.bar, hov === d && s.on)} d={`M${x} ${y(0)}V${top + r}Q${x} ${top} ${x + r} ${top}H${x + bw - r}Q${x + bw} ${top} ${x + bw} ${top + r}V${y(0)}Z`} />
            })}
            {data.map((val, d) => (
              <rect key={d} className={s.hit} x={L + slot * d} y={T} width={slot} height={H - T - B} tabIndex={0} aria-label={`${day(d + 1)}: ${creditsOf(val)}`} onMouseMove={() => setHov(d)} onFocus={() => setHov(d)} onBlur={() => setHov(null)} />
            ))}
          </>
        )}
      </svg>
      <div className={cx(s.tip, v !== undefined && s.on)} style={{ left: Math.min(Math.max(mid(hov ?? 0) + 18, 84), W - 48), top: 44, transform: 'translateX(-50%)' }}>
        {v !== undefined && (
          <>
            <b>
              {day(hov! + 1)}
              {today && hov === data.length - 1 ? ', so far' : ''}
            </b>
            <span>{creditsOf(v)}</span>
          </>
        )}
      </div>
    </>
  )
}
