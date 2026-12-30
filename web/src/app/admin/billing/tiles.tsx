// The four summary tiles: next invoice, seats, pooled hours and plan.
import { Link } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { fmt, money } from '@/app/org/data'
import { route } from '@/app/org/routes'
import { cx } from '@/app/ui-kit/cx'
import { DAYS, MON, POOL, PRICE, TODAY } from './billing.data'

export function Tiles({ n, used, inv, loading, yearly, onYearly, onMonthly, invited = 3, extra = 0, live }: { n: number; used: number; inv: number; invited?: number; extra?: number; loading: boolean; yearly: boolean; onYearly: () => void; onMonthly: () => void; /** The workspace's own figures: the invoice's day, the month and how seats are paid. */ live?: { date: string; month: string; seatsMonth: number; yearly: boolean } }) {
  const pool = n * POOL
  const pace = Math.round((used / TODAY) * DAYS)
  const usedP = Math.min(100, (used / pool) * 100)
  // The meter grows in, as in the design.
  const [grown, setGrown] = useState(false)
  useEffect(() => {
    setGrown(false)
    const t = setTimeout(() => setGrown(true), 60)
    return () => clearTimeout(t)
  }, [n, used])
  const sk = loading && 'sk'
  return (
    <div className="tiles">
      <div className="tile inv">
        <small>Next invoice · {live?.date ?? 'January 1'}</small>
        <b className={cx(sk)}>{money(inv)}</b>
        <div className={cx('split', sk)}>
          {live ? (
            <>
              <span>Seats</span>
              <span>{live.seatsMonth ? 'With PayPal' : 'Not charged'}</span>
            </>
          ) : (
            <>
              <span>
                {n} seat{n > 1 ? 's' : ''} × $40
              </span>
              <span>{money(n * PRICE)}</span>
            </>
          )}
          <span>Extra hours so far</span>
          <span>{money(extra)}</span>
        </div>
      </div>
      <Link className="tile" to={route('/admin/members')}>
        <small>Seats</small>
        <b className={cx(sk)}>
          {n} <em>{n === 1 ? 'member' : 'members'}</em>
        </b>
        <div className="seatdots" aria-hidden>
          {Array.from({ length: n }, (_, i) => (
            <i key={i} />
          ))}
          {Array.from({ length: n > 1 ? invited : 0 }, (_, i) => (
            <i key={'v' + i} className="inv" />
          ))}
        </div>
        <span className={cx('ln', sk)}>{n > 1 && invited ? `+${invited} invited · billed only when they join` : n > 1 ? 'Invite more from Members.' : 'Just you. Invite your team from Members.'}</span>
      </Link>
      <div className="tile">
        <small>Workspace hours · {live?.month ?? 'December'}</small>
        <b className={cx(sk)}>
          {fmt(used)} <em>of {fmt(pool)}</em>
        </b>
        <div className="meter" role="img" aria-label={`${Math.round((used / pool) * 100)} percent of pooled hours used, on pace for ${fmt(pace)}`}>
          <i style={{ width: grown ? usedP + '%' : 0 }} />
          <i className="proj" style={{ left: grown ? usedP + '%' : 0, width: grown ? Math.max(0, Math.min(100, (pace / pool) * 100) - usedP) + '%' : 0 }} />
        </div>
        <span className={cx('ln', sk)}>
          On pace for {fmt(pace)} by {MON[0]} {DAYS}{pace > pool ? ', past the pool' : ''}
        </span>
      </div>
      <div className="tile">
        <small>Plan</small>
        <b className={cx(sk)}>
          Team <em>{live ? (live.seatsMonth ? (live.yearly ? 'yearly' : 'monthly') : '') : yearly ? 'yearly from Jan 1' : 'monthly'}</em>
        </b>
        <span className={cx('ln', sk)} style={{ marginTop: 10 }}>
          {live ? (
            live.seatsMonth ? (
              `${money(live.seatsMonth)} a month${live.yearly ? ', paid by the year' : ''}.`
            ) : (
              <>
                Nothing is charged now.{' '}
                <button type="button" onClick={onYearly}>
                  Choose a plan
                </button>
              </>
            )
          ) : yearly ? (
            <>
              $32 a member a month, billed $18,432 on January 1.{' '}
              <button type="button" onClick={onMonthly}>
                Keep monthly
              </button>
            </>
          ) : (
            <>
              $40 a member a month.{' '}
              <button type="button" onClick={onYearly}>
                Switch to yearly
              </button>{' '}
              and pay $32.
            </>
          )}
        </span>
      </div>
    </div>
  )
}
