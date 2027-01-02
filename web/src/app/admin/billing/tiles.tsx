// The four summary tiles: credits left, seats, credits used and the plan.
import { Link } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { money } from '@/app/org/data'
import { route } from '@/app/org/routes'
import { cx } from '@/app/ui-kit/cx'
import { credits, shortDay, type Credits } from '@/lib/usage'
import { DAYS, LEFT, MON, PLAN, TODAY } from './billing.data'

export function Tiles({ n, used, loading, invited, live, onPlan }: { n: number; used: number; invited: number; loading: boolean; onPlan: () => void; /** The workspace's own figures. */ live?: { credits: Credits; seatsMonth: number; yearly: boolean } }) {
  const c = live?.credits
  const left = c ? c.left : LEFT
  const usedP = c ? c.percent : Math.min(100, (1 - LEFT / PLAN) * 100)
  const pace = (used / TODAY) * DAYS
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
      <div className="tile">
        <small>Credits left</small>
        <b className={cx(sk)}>{credits(left)}</b>
        <div className="meter" role="img" aria-label={`${Math.round(usedP)} percent of the credits used`}>
          <i style={{ width: grown ? usedP + '%' : 0 }} />
        </div>
        <span className={cx('ln', sk)}>{c?.runsOut ? `They end around ${shortDay(c.runsOut)} at this pace.` : c?.resets ? `${credits(c.limit)} new ones on ${shortDay(c.resets)}.` : c ? 'For the whole trial.' : `${credits(PLAN)} new ones on Jan 1.`}</span>
      </div>
      <Link className="tile" to={route('/admin/members')}>
        <small>Seats</small>
        <b className={cx(sk)}>
          {n} <em>{n === 1 ? 'member' : 'members'}</em>
        </b>
        <div className="seatdots" aria-hidden>
          {Array.from({ length: Math.min(n, 60) }, (_, i) => (
            <i key={i} />
          ))}
          {Array.from({ length: invited }, (_, i) => (
            <i key={'v' + i} className="inv" />
          ))}
        </div>
        <span className={cx('ln', sk)}>{invited ? `${invited} invited, billed only when they join.` : 'Invite more from Members.'}</span>
      </Link>
      <div className="tile">
        <small>Used in {MON[1]}</small>
        <b className={cx(sk)}>
          {credits(used)} <em>credits</em>
        </b>
        <span className={cx('ln', sk)} style={{ marginTop: 10 }}>
          About {credits(pace)} by {MON[0]} {DAYS} at this pace.
        </span>
      </div>
      <div className="tile">
        <small>Plan</small>
        <b className={cx(sk)}>
          {c?.planName ?? 'Team'} <em>{live ? (live.seatsMonth ? (live.yearly ? 'yearly' : 'monthly') : '') : 'monthly'}</em>
        </b>
        <span className={cx('ln', sk)} style={{ marginTop: 10 }}>
          {live && !live.seatsMonth ? (
            <>
              Nothing is charged now.{' '}
              <button type="button" onClick={onPlan}>
                See the plan
              </button>
            </>
          ) : (
            `${money(live ? live.seatsMonth : 1920)} a month${live?.yearly ? ', paid by the year' : ''}.`
          )}
        </span>
      </div>
    </div>
  )
}
