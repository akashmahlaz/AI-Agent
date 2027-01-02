// The plan the workspace has and what it brings. It is bought, changed and
// cancelled under it, in Payment.
import { useQuery } from '@tanstack/react-query'
import { PLANS, type PlanFacts } from '@/lib/plans'
import { credits, creditsQuery, shortDay } from '@/lib/usage'
import { Check } from '../icons'
import s from '../settings.module.css'
import { money, plural, useStore } from '../store'

export function PlanCard() {
  const { plan, billed, current } = useStore()
  const { data: c } = useQuery(creditsQuery)
  const P: PlanFacts = PLANS[plan]
  // A trial, a gift or an agreement has the plan without its price.
  const priced = plan !== 'free' && current?.plan === plan
  return (
    <div className={s.plan}>
      <div className={s.nm}>Current plan</div>
      <div className={s.price}>
        {c?.planName ?? P.name} <small>{plan === 'free' ? 'no charge, no card needed' : priced && `${money(P.m)} ${P.perMember ? 'a member ' : ''}a month`}</small>
      </div>
      <ul>
        {[
          c?.on && `${credits(c.limit)} credits ${c.resets ? 'a month' : 'for the trial'}${P.perMember ? ', shared by everyone' : ''}`,
          P.perMember ? `${P.tasks} tasks at once for each of ${plural(billed, 'member')}` : `${plural(P.tasks, 'task')} at once`,
          c?.on && c.resets && `New credits on ${shortDay(c.resets)}`,
        ]
          .filter((t) => typeof t === 'string')
          .map((t) => (
            <li key={t}>
              <Check />
              <span>{t}</span>
            </li>
          ))}
      </ul>
    </div>
  )
}
