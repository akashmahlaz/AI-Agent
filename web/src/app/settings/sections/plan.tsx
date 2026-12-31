// The plan: what it includes, and the others to compare it with. It is bought
// and cancelled under it, in Payment.
import { Link, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { Check } from '../icons'
import { PLAN_RANK, PLANS, type PlanName } from '../settings.data'
import { reducedMotion } from '@/app/ui-kit/cx'
import s from '../settings.module.css'
import { cx, money, n0, plural, useStore } from '../store'

/** "January 1, 2027": the first of next month, when the plan renews. */
const firstOfNext = () => {
  const d = new Date()
  return new Date(d.getFullYear(), d.getMonth() + 1, 1).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
}

export function PlanCard({ canChange }: { canChange: boolean }) {
  const store = useStore()
  const { plan, billed, members } = store
  const P = PLANS[plan]
  const navigate = useNavigate()
  const [picker, setPicker] = useState(false)
  const [pick, setPick] = useState<PlanName>(plan)

  const n = members.length
  const Q = PLANS[pick]
  const up = PLAN_RANK[pick] > PLAN_RANK[plan] ? ' It starts as soon as it is paid.' : ''
  const diff =
    pick === plan
      ? `You're on ${pick}${pick === 'Free' ? '.' : `, billed monthly. Yearly billing is $${Q.y} ${Q.perMember ? 'per member ' : ''}a month${pick === 'Team' ? ', 20% less' : ''}.`}`
      : pick === 'Team'
        ? `Team for ${plural(billed, 'member')} is ${money(Q.m * billed)} a month, with ${n0(Q.hrs * billed)} pooled hours.${up}`
        : n > 1
          ? `${pick} is for one person. Remove ${plural(n - 1, 'member')} first.`
          : pick === 'Free'
            ? 'Free keeps your tasks, with 20 workspace hours a month and 1 task at a time.'
            : `Pro is $${Q.m} a month, with 150 workspace hours and 3 tasks in parallel.${up}`
  const canApply = pick !== plan && (pick === 'Team' || n <= 1)

  const perks = [
    P.perMember ? `${plural(billed, 'member')} · ${money(store.monthlyCost)} a month` : `1 person · ${plan === 'Free' ? 'no charge' : money(P.m) + ' a month'}`,
    P.perMember ? `${n0(store.includedHours)} workspace hours, pooled (${P.hrs} per member)` : `${P.hrs} workspace hours a month`,
    P.perMember ? `${P.par} tasks in parallel per member, ${P.par * billed} in all` : P.par === 1 ? '1 task at a time' : `${P.par} tasks in parallel`,
    plan === 'Free' ? `Hours reset ${firstOfNext()}` : `Renews ${firstOfNext()}`,
  ]

  return (
    <>
      <div className={s.plan}>
        <div className={s.top2}>
          <div>
            <div className={s.nm}>Current plan</div>
            <div className={s.price}>
              {plan === 'Free' ? (
                <>
                  Free <small>· no charge, no card needed</small>
                </>
              ) : (
                <>
                  {plan}{' '}
                  <small>
                    · ${P.m} {P.perMember ? 'per member ' : ''}a month, billed monthly
                  </small>
                </>
              )}
            </div>
          </div>
          {canChange && (
            <div className={s.acts}>
              <button type="button" className={s.btn} onClick={() => (setPick(plan), setPicker((o) => !o))}>
                Change plan
              </button>
            </div>
          )}
        </div>
        <ul>
          {perks.map((t) => (
            <li key={t}>
              <Check />
              <span>{t}</span>
            </li>
          ))}
        </ul>
      </div>
      {picker && (
        <div className={s.card}>
          <div className={s.plans} role="radiogroup" aria-label="Plans">
            {(
              [
                ['Free', '1 person · 20 workspace hours a month · 1 task at a time', '$0', ''],
                ['Pro', '1 person · 150 workspace hours a month · 3 tasks in parallel · $0.30 per extra hour', '$24', '/ month'],
                ['Team', 'No member limit · 250 hours per member, pooled · 6 tasks in parallel per member · $0.25 per extra hour', '$40', '/ member'],
              ] as const
            ).map(([v, d, price, per]) => (
              <label key={v} className={s.planopt}>
                <input type="radio" name="plan" value={v} checked={pick === v} onChange={() => setPick(v)} />
                <span>
                  <b>{v}</b>
                  <small>{d}</small>
                </span>
                <span className={s.pr}>
                  {price} {per && <small>{per}</small>}
                </span>
              </label>
            ))}
            <Link className={s.planopt} to="/enterprise">
              <span />
              <span>
                <b>Enterprise</b>
                <small>Single sign-on and SCIM · data residency in the US, EU or India · annual agreement</small>
              </span>
              <span className={s.pr} style={{ fontSize: 13.5 }}>
                Talk to us →
              </span>
            </Link>
          </div>
          <div className={s.cfoot}>
            <small>{diff}</small>
            <button
              type="button"
              className={s.btn}
              onClick={() => {
                setPicker(false)
                setPick(plan)
              }}
            >
              Cancel
            </button>
            <button type="button" className={cx(s.btn, s.pri)} disabled={!canApply} onClick={() => {
                if (pick === 'Team') return void navigate({ to: '/workspace/new' })
                setPicker(false)
                ;(document.getElementById('choose-plan') ?? document.getElementById('payment'))?.scrollIntoView({ behavior: reducedMotion() ? 'instant' : 'smooth', block: 'center' })
              }}>
              {pick === 'Team' ? 'Create a team' : pick === 'Free' ? 'Cancel under Payment' : 'Continue'}
            </button>
          </div>
        </div>
      )}
    </>
  )
}
