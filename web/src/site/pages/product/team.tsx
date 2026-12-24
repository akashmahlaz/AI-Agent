import { useRef, useState } from 'react'
import { WhoTag } from './bits'
import { AGENTS, type AgentKey } from './product.data'
import { Ticks } from './ticks'

/** The four agent roles: pick one to see what it does and how it talks. */
export function Team() {
  const [pick, setPick] = useState<AgentKey>('plan')
  const tabs = useRef<(HTMLButtonElement | null)[]>([])
  const a = AGENTS.find((x) => x.key === pick) ?? AGENTS[0]!

  const onKey = (e: React.KeyboardEvent, i: number) => {
    const d = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0
    if (!d) return
    e.preventDefault()
    const n = (i + d + AGENTS.length) % AGENTS.length
    tabs.current[n]?.focus()
    setPick(AGENTS[n]!.key)
  }

  return (
    <section className="sec wrap" id="team">
      <div className="sec-head reveal">
        <span className="eyebrow">The agent team</span>
        <h2 className="h2">Four roles, each with one job</h2>
        <p className="lead">
          A single agent that plans, writes and grades its own work tends to agree with itself. Splitting the roles gives every change a second and third pair
          of eyes, the way a good team works.
        </p>
      </div>
      <div className="team reveal">
        <div className="roster" role="tablist" aria-label="Agents">
          {AGENTS.map((x, i) => (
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
              <span className={`agent a-${x.key}`}>{x.letter}</span>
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
              {a.letter}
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
              <WhoTag k={a.role} l={a.letter} />
              {a.name} · in the task thread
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
