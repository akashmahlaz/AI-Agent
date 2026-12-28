import { NAME } from '@/lib/brand'
import { useRef, useState } from 'react'
import { WhoTag } from './bits'
import { STEPS, type StepKey } from './product.data'
import { Ticks } from './ticks'

/** How it works, in four steps: pick one to see what happens in it. */
export function HowItWorks() {
  const [pick, setPick] = useState<StepKey>('plan')
  const tabs = useRef<(HTMLButtonElement | null)[]>([])
  const a = STEPS.find((x) => x.key === pick) ?? STEPS[0]!

  const onKey = (e: React.KeyboardEvent, i: number) => {
    const d = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0
    if (!d) return
    e.preventDefault()
    const n = (i + d + STEPS.length) % STEPS.length
    tabs.current[n]?.focus()
    setPick(STEPS[n]!.key)
  }

  return (
    <section className="sec wrap" id="team">
      <div className="sec-head reveal">
        <span className="eyebrow">One agent, start to finish</span>
        <h2 className="h2">Four habits it never skips</h2>
        <p className="lead">
          One agent holds the whole task, so nothing is lost between hand-offs. You see every thought, command and edit in one thread. Want a second reader for
          payments or accessibility? Add an agent of your own and it joins when you say.
        </p>
      </div>
      <div className="team reveal">
        <div className="roster" role="tablist" aria-label="Steps">
          {STEPS.map((x, i) => (
            <button
              key={x.key}
              ref={(el) => {
                tabs.current[i] = el
              }}
              role="tab"
              aria-selected={x.key === pick}
              aria-controls="profile"
              tabIndex={x.key === pick ? 0 : -1}
              onClick={() => setPick(x.key)}
              onKeyDown={(e) => onKey(e, i)}
            >
              <span className={`agent a-${x.key}`}>{i + 1}</span>
              <span>
                <b>{x.name}</b>
                <small>{x.short}</small>
              </span>
            </button>
          ))}
        </div>
        <div className={`paint profile ${a.paint}`} id="profile" role="tabpanel">
          <div className="job fadein" key={`job-${a.key}`}>
            <span className={`agent a-${a.key}`} style={{ width: 44, height: 44, borderRadius: 13, fontSize: 16 }}>
              {STEPS.indexOf(a) + 1}
            </span>
            <h3 className="h3">{a.name}</h3>
            <p>{a.job}</p>
            <dl>
              <div>
                <dt>Does</dt>
                <dd>{a.does}</dd>
              </div>
              <div>
                <dt>Never</dt>
                <dd>{a.never}</dd>
              </div>
            </dl>
          </div>
          <div className="glass fadein" key={`say-${a.key}`}>
            <div className="who">
              <WhoTag />
              {NAME} · in the task thread
            </div>
            <p>
              <Ticks text={a.say} />
            </p>
          </div>
        </div>
      </div>
    </section>
  )
}
