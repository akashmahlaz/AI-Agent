import { useEffect, useRef, useState } from 'react'
import { WhoTag } from './bits'
import { PHONE_STEPS } from './product.data'

type Bubble = { key: string; kind: 'coder' | 'tester' | 'me' | 'reply'; text: string }

const START: Bubble[] = [
  { key: 'c', kind: 'coder', text: 'Checkout now sorts payment methods by shipping country.' },
  { key: 't', kind: 'tester', text: 'Customers without a shipping country yet see cards first and no UPI. Should UPI show for them too?' },
]

const ANSWERS = [
  { label: 'Show it last', answer: 'Show UPI last for them', reply: 'On it. UPI will show last when there’s no country yet.', primary: true },
  { label: 'Leave it hidden', answer: 'Leave it hidden', reply: 'Understood. Leaving it as it is and noting it in the summary.' },
]

/** A phone with the Tester's question: answer it with a tap and the Coder replies. */
function PhoneScreen() {
  const [bubbles, setBubbles] = useState(START)
  const [answered, setAnswered] = useState(false)
  const timer = useRef(0)
  useEffect(() => () => clearTimeout(timer.current), [])

  const answer = (a: (typeof ANSWERS)[number]) => {
    setAnswered(true)
    setBubbles((cur): Bubble[] => [...cur, { key: 'me', kind: 'me', text: a.answer }])
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
    timer.current = window.setTimeout(() => setBubbles((cur): Bubble[] => [...cur, { key: 'reply' as const, kind: 'reply' as const, text: a.reply }].slice(-3)), reduce ? 0 : 900)
  }

  return (
    <div className="phone">
      <div className="screen">
        <div className="sbar" aria-hidden="true">
          <span>9:41</span>
          <span>●●●</span>
        </div>
        <div className="shead">
          <b>Add UPI payments</b>
          <small>kirana-app · Tester is asking</small>
        </div>
        <div className="sfeed">
          {bubbles.map((b) =>
            b.kind === 'me' ? (
              <div key={b.key} className="bub me">
                {b.text}
              </div>
            ) : (
              <div key={b.key} className="bub">
                <div className="who">
                  <WhoTag k={b.kind === 'tester' ? 'test' : 'code'} l={b.kind === 'tester' ? 'T' : 'C'} />
                  {b.kind === 'tester' ? 'Tester' : 'Coder'}
                </div>
                {b.text}
                {b.kind === 'tester' && (
                  <div className="qbtns">
                    {ANSWERS.map((a) => (
                      <button key={a.label} className={a.primary ? 'pri' : undefined} disabled={answered} onClick={() => answer(a)}>
                        {a.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ),
          )}
        </div>
        <div className="sinput" aria-hidden="true">
          Reply to the team…<i>↑</i>
        </div>
      </div>
    </div>
  )
}

export function PhoneSection() {
  return (
    <section className="sec wrap" id="phone">
      <div className="phone-row">
        <div className="reveal">
          <span className="eyebrow">Your phone</span>
          <h2 className="h2" style={{ marginTop: 14 }}>
            Steer from wherever you are
          </h2>
          <p className="lead" style={{ marginTop: 18 }}>
            The team asks when it's genuinely unsure, not every five minutes. You get a short question with the context attached, and you answer with a tap or a
            sentence.
          </p>
          <div className="steps3">
            {PHONE_STEPS.map(([b, p], i) => (
              <div key={b}>
                <span>{i + 1}</span>
                <div>
                  <b>{b}</b>
                  <p>{p}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="paint p3 phone-stage reveal">
          <PhoneScreen />
        </div>
      </div>
    </section>
  )
}
