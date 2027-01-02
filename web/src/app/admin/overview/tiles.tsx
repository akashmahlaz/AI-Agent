// The four tiles at the top: seats, credits, active tasks and spend.
import { Link } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { cx } from '@/app/ui-kit/cx'
import { BUDGET, CREDITS_USED, fmt, MEMBERS, money, POOL, PRICE } from '@/app/org/data'
import { credits, shortDay, type Credits } from '@/lib/usage'
import { route } from '@/app/org/routes'
import { DESIGN_TOOLS } from '@/app/ui-kit/preview'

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
/** The live workspace's credits, and what its seats cost a month (0 when nothing is charged for them). */
export interface TileMoney {
  credits: Credits
  seatsMonth: number
}

export function Tiles({ empty, sk, counts, seats, bill }: { empty: boolean; sk: boolean; counts: TileCounts; seats?: { members: number; invites: number }; bill?: TileMoney }) {
  // Live numbers come from the server; the design's sample only in the
  // development preview states. While the live page loads, nothing is invented.
  const sample = DESIGN_TOOLS && !seats
  const n = seats ? seats.members : empty ? 1 : sample ? MEMBERS.length : 0
  const inv = seats ? seats.invites : empty || !sample ? 0 : 3
  const c = bill?.credits
  const limit = c ? c.limit + c.carried : n * POOL
  const left = c ? c.left : sample ? limit - CREDITS_USED : empty ? limit : 0
  const used = c ? c.percent : limit ? (1 - left / limit) * 100 : 0
  const spend = bill ? bill.seatsMonth : n * PRICE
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
        <span className={k()}>{[n === 1 && !inv ? 'Just you' : `${inv} invited`, spend ? `${money(spend)} a month` : ''].filter(Boolean).join(', ')}</span>
      </Link>
      <Link className="tile" to={route('/admin/billing')}>
        <small>Credits left</small>
        <b className={k()}>
          {credits(left)} <em>of {credits(limit)}</em>
        </b>
        <div className="meter" role="img" aria-label={`${Math.round(used)} percent of the credits used`}>
          <i style={{ width: pct(used) }} />
        </div>
        <span className={k()}>{c?.runsOut ? `They end around ${shortDay(c.runsOut)} at this pace.` : c?.resets ? `New ones come on ${shortDay(c.resets)}.` : empty ? `Each member brings ${credits(POOL)} a month.` : sample ? 'New ones come on Jan 1.' : ''}</span>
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
          <span className={k()}>{counts.ready}</span> ready for review · {counts.merged ?? (sample ? 142 : 0)} merged this month
        </span>
      </Link>
      <Link className="tile" to={route('/admin/billing')}>
        <small>Spend this month</small>
        <b className={k()}>{money(spend)}</b>
        {!bill && (
          <div className="meter" role="img" aria-label="Spend at 64 percent of the 3,000 dollar budget">
            <i style={{ width: pct(sample ? (spend / BUDGET) * 100 : 0), background: 'var(--add)' }} />
            <span className={k('cap')} style={{ left: '100%' }} />
          </div>
        )}
        <span className={k()}>{bill ? (bill.seatsMonth ? 'Seats, paid ahead. Nothing is added later.' : 'Nothing is charged now.') : empty ? 'No budget set yet' : sample ? `${Math.round((spend / BUDGET) * 100)}% of the $${fmt(BUDGET)} budget` : ''}</span>
      </Link>
    </div>
  )
}
