// The four tiles at the top: seats, pooled hours, active tasks and spend.
import { Link } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { cx } from '@/app/ui-kit/cx'
import { BUDGET, fmt, HOURS_USED, MEMBERS, money, POOL, PRICE } from '@/app/org/data'
import { route } from '@/app/org/routes'

export interface TileCounts {
  run: number
  ready: number
  /** Live: pull requests merged this month. */
  merged?: number
  /** Width of the running share bar, in percent. */
  bar: number
}

/**
 * `empty` is a brand-new workspace (just the owner); `sk` shows the loading
 * skeleton over the numbers, as the design does (its units stay visible).
 */
/** The live workspace's pooled hours this month, from the billing summary. */
export interface TileHours {
  used: number
  pool: number
  pace: number
  extraHours: number
  month: string
  /** Short month and last day, for "by Dec 31". */
  end: string
}

export function Tiles({ empty, sk, counts, seats, hours }: { empty: boolean; sk: boolean; counts: TileCounts; seats?: { members: number; invites: number }; hours?: TileHours }) {
  const n = seats ? seats.members : empty ? 1 : MEMBERS.length
  const inv = seats ? seats.invites : empty ? 0 : 3
  const used = hours ? Math.round(hours.used) : empty ? 6 : HOURS_USED
  const pool = hours ? hours.pool : n * POOL
  const pace = hours ? hours.pace : Math.round((used / 25) * 31)
  const end = hours ? hours.end : 'Dec 31'
  const extraNote = hours && hours.extraHours > 0 ? `${fmt(hours.extraHours)} extra hours so far.` : 'No extra hours.'
  const spend = n * PRICE
  // The bars grow in from zero a moment after the page opens.
  const [grown, setGrown] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setGrown(true), 60)
    return () => clearTimeout(t)
  }, [])
  const pct = (v: number) => (grown ? v + '%' : 0)
  const k = (c?: string) => cx(c, sk && 'sk') || undefined
  return (
    <div className="tiles">
      <Link className="tile" to={route('/admin/members')}>
        <small>Seats</small>
        <b className={k()}>
          {n} <em>{n === 1 ? 'member' : 'members'}</em>
        </b>
        <div className="seatdots" aria-hidden>
          {Array.from({ length: n }, (_, i) => (
            <i key={i} />
          ))}
          {Array.from({ length: inv }, (_, i) => (
            <i key={'i' + i} className="inv" />
          ))}
        </div>
        <span className={k()}>{n === 1 && !inv ? `Just you · ${money(PRICE)} a month` : `+${inv} invited · ${money(n * PRICE)} a month`}</span>
      </Link>
      <Link className="tile" to={route('/admin/billing')}>
        <small>Workspace hours · {hours ? hours.month : 'December'}</small>
        <b className={k()}>
          {fmt(used)} <em>of {fmt(pool)}</em>
        </b>
        <div className="meter" role="img" aria-label={`${Math.round((used / Math.max(1, pool)) * 100)} percent of pooled hours used, on pace for ${fmt(pace)} by ${end}`}>
          <i style={{ width: pct(Math.min(100, (used / Math.max(1, pool)) * 100)) }} />
          <i className="proj" style={{ left: pct(Math.min(100, (used / Math.max(1, pool)) * 100)), width: pct(Math.max(0, Math.min(100, (pace / Math.max(1, pool)) * 100) - Math.min(100, (used / Math.max(1, pool)) * 100))) }} />
        </div>
        <span className={k()}>{empty && !hours ? '250 hours a month come with each member.' : `On pace for ${fmt(pace)} by ${end}. ${extraNote}`}</span>
      </Link>
      <Link className="tile" to={route('/board')}>
        <small>Active tasks</small>
        <b className={k()}>
          <span className={k()}>{counts.run}</span> <em>running</em>
        </b>
        <div className="meter" aria-hidden>
          <i style={{ width: counts.bar + '%', background: 'linear-gradient(90deg,#ff8a5c,#7a8cff)' }} />
        </div>
        <span className={k()}>
          <span className={k()}>{counts.ready}</span> ready for review · {counts.merged ?? 142} merged this month
        </span>
      </Link>
      <Link className="tile" to={route('/admin/billing')}>
        <small>Spend this month</small>
        <b className={k()}>{money(spend)}</b>
        <div className="meter" role="img" aria-label="Spend at 64 percent of the 3,000 dollar budget">
          <i style={{ width: pct((spend / BUDGET) * 100), background: 'var(--add)' }} />
          <span className={k('cap')} style={{ left: '100%' }} />
        </div>
        <span className={k()}>{empty ? 'No budget set yet' : `${Math.round((spend / BUDGET) * 100)}% of the $${fmt(BUDGET)} budget · invoice Jan 1`}</span>
      </Link>
    </div>
  )
}
