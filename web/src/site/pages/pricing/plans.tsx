import { Link } from '@tanstack/react-router'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { PLANS, type Plan } from './pricing.data'

const AGENT_CLASS = { P: 'a-plan', C: 'a-code', T: 'a-test', R: 'a-review' } as const

/** A number that counts to its new value when it changes. */
function CountTo({ value }: { value: number }) {
  const [shown, setShown] = useState(value)
  const from = useRef(value)
  useEffect(() => {
    const start = from.current
    if (start === value || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      from.current = value
      setShown(value)
      return
    }
    const t0 = performance.now()
    let raf = 0
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / 450)
      const v = Math.round(start + (value - start) * (1 - Math.pow(1 - k, 3)))
      from.current = v
      setShown(v)
      if (k < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [value])
  return <span className="amt">{shown}</span>
}

/** Monthly or yearly, with a sliding knob under the chosen option. */
export function BillingToggle({ yearly, onChange }: { yearly: boolean; onChange: (yearly: boolean) => void }) {
  const knob = useRef<HTMLSpanElement>(null)
  const monthly = useRef<HTMLButtonElement>(null)
  const year = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const place = () => {
      const b = yearly ? year.current : monthly.current
      if (!b || !knob.current) return
      knob.current.style.width = `${b.offsetWidth}px`
      knob.current.style.transform = `translateX(${b.offsetLeft - 4}px)`
    }
    place()
    addEventListener('resize', place)
    void document.fonts?.ready.then(place)
    return () => removeEventListener('resize', place)
  }, [yearly])
  return (
    <div className="bill" role="group" aria-label="Billing period">
      <span className="knob" aria-hidden="true" ref={knob} />
      <button ref={monthly} aria-pressed={!yearly} onClick={() => onChange(false)}>
        Monthly
      </button>
      <button ref={year} aria-pressed={yearly} onClick={() => onChange(true)}>
        Yearly <span className="save">Save up to 20%</span>
      </button>
    </div>
  )
}

const Check = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="#178a4c" strokeWidth="2" aria-hidden="true">
    <path d="M3.5 8.5l3 3 6-7" />
  </svg>
)

function PlanCard({ plan, yearly }: { plan: Plan; yearly: boolean }) {
  return (
    <article className={plan.hot ? 'plan hot' : 'plan'}>
      <div className="nm">
        <b>{plan.name}</b>
        {plan.hot && (
          <span className="tag" style={{ background: '#0b0b10', color: '#fff' }}>
            Most popular
          </span>
        )}
      </div>
      <p className="for">{plan.for}</p>
      <div className="price">
        {plan.price ? (
          <>
            <span className="cur">$</span>
            <CountTo value={yearly ? plan.price.y : plan.price.m} />
            <span className="per">
              {plan.per?.map((line, i) => (
                <span key={line}>
                  {i > 0 && <br />}
                  {line}
                </span>
              ))}
            </span>
          </>
        ) : (
          <span className="custom">Custom</span>
        )}
      </div>
      <div className="billed">{yearly ? plan.billed.y : plan.billed.m}</div>
      {plan.cta.trial ? (
        <Link className={plan.cta.ghost ? 'btn ghost' : 'btn'} to="/workspace/new" search={{ plan: 'trial' }}>
          {plan.cta.label}
        </Link>
      ) : plan.cta.paid ? (
        // A paid plan goes through sign-up and on to checkout, never straight in.
        <Link className={plan.cta.ghost ? 'btn ghost' : 'btn'} to="/signup" search={{ plan: plan.cta.paid, period: yearly ? 'yearly' : 'monthly' }}>
          {plan.cta.label}
        </Link>
      ) : (
        <Link className={plan.cta.ghost ? 'btn ghost' : 'btn'} to={plan.cta.to}>
          {plan.cta.label}
        </Link>
      )}
      <div className="team-row" aria-label={plan.teamLabel}>
        {(['P', 'C', 'T', 'R'] as const).map((l) => (
          <span key={l} className={plan.team.includes(l) ? `agent ${AGENT_CLASS[l]}` : 'agent off'}>
            {l}
          </span>
        ))}
      </div>
      <ul>
        {plan.leadIn && <li className="lead-in">{plan.leadIn}</li>}
        {plan.features.map((f) => (
          <li key={f}>
            <Check />
            {f}
          </li>
        ))}
      </ul>
    </article>
  )
}

export function Plans({ yearly }: { yearly: boolean }) {
  return (
    <>
      <div className="plans">
        <div className="strip">
          {PLANS.map((p) => (
            <PlanCard key={p.name} plan={p} yearly={yearly} />
          ))}
        </div>
      </div>
      <div className="keys">
        <p>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <circle cx="5.5" cy="10.5" r="3" />
            <path d="M7.7 8.3L14 2M11.5 4.5l1.5 1.5" />
          </svg>
          Every plan includes some use of our own models. Bring your own keys too: your provider bills you, and we never add a markup.
        </p>
      </div>
    </>
  )
}
