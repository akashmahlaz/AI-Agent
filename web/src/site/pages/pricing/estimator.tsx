import { useState } from 'react'
import { estimate } from './pricing.data'

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']
const fmt = (n: number) => '$' + Math.round(n).toLocaleString('en-US')

function Slider(props: { id: string; label: string; hint: string; value: number; shown: string; min: number; max: number; step?: number; onChange: (v: number) => void }) {
  return (
    <div className="ctl">
      <label htmlFor={props.id}>
        {props.label} <output>{props.shown}</output>
      </label>
      <small>{props.hint}</small>
      <input id={props.id} type="range" min={props.min} max={props.max} step={props.step} value={props.value} onChange={(e) => props.onChange(Number(e.target.value))} />
    </div>
  )
}

/** Sliders for a team's week, the week drawn as squares, and the plan it suggests. */
export function Estimator({ yearly }: { yearly: boolean }) {
  const [people, setPeople] = useState(6)
  const [tasks, setTasks] = useState(10)
  const [perTask, setPerTask] = useState(15)
  const e = estimate(people, tasks, perTask, yearly)

  const tasksWeek = people * tasks
  const dayCap = typeof window !== 'undefined' && window.innerWidth < 680 ? 24 : 30
  const per = Math.max(1, Math.ceil(tasksWeek / 5 / dayCap))
  const units = Math.ceil(tasksWeek / per)
  const pct = Math.min(100, e.incl ? (e.used / e.incl) * 100 : 0)

  return (
    <section className="sec wrap" id="estimate" style={{ paddingTop: 110 }}>
      <div className="sec-head reveal">
        <span className="eyebrow">Estimate</span>
        <h2 className="h2">Picture a week of your team</h2>
        <p className="lead">Move the sliders to match how you work. Each square is one task handed to the agents. We'll suggest a plan and what it would cost.</p>
      </div>
      <div className="est reveal">
        <div className="panel controls">
          <Slider id="ppl" label="People handing off work" hint="Everyone who starts tasks." value={people} shown={String(people)} min={1} max={60} onChange={setPeople} />
          <Slider id="tpw" label="Tasks per person, per week" hint="Bugs, tests, upgrades, small features." value={tasks} shown={String(tasks)} min={1} max={30} onChange={setTasks} />
          <Slider
            id="len"
            label="Credits for a typical task"
            hint="In our own runs: 2 to 5 on a fast model, 40 to 100 on the largest."
            value={perTask}
            shown={String(perTask)}
            min={1}
            max={100}
            onChange={setPerTask}
          />
          <p className="note">Tasks on your own model keys take no credits.</p>
        </div>
        <div className="paint p1 result" aria-live="polite">
          <div className="wk-cap">
            <b style={{ fontWeight: 500 }}>Your team's week</b>
            <span>
              {tasksWeek.toLocaleString('en-US')} tasks a week{per > 1 ? ` · each square is ${per} tasks` : ''}
            </span>
          </div>
          <div className="week" aria-hidden="true">
            {DAYS.map((day, d) => {
              const want = Math.floor(units / 5) + (d < units % 5 ? 1 : 0)
              return (
                <div key={day} className="day">
                  <span>{day}</span>
                  <div className="dots">
                    {Array.from({ length: want }, (_, k) => (
                      <i key={k} className={`c${(k + d) % 4}`} />
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
          <div className="rec">
            <div>
              <div className="lbl">Suggested plan</div>
              <div className="pl">{e.plan}</div>
            </div>
            <div className="cost">
              <div className="lbl">{e.cost === null ? 'annual agreement' : yearly && e.cost > 0 ? 'per month, billed yearly' : 'per month'}</div>
              <b>{e.cost === null ? 'Custom' : fmt(e.cost)}</b>
            </div>
            <div className="meter">
              <div className="bar">
                <i className={e.used > e.incl ? 'over' : undefined} style={{ width: `${e.plan === 'Enterprise' ? 60 : Math.max(2, pct)}%` }} />
              </div>
              <div className="lg">
                <span>{e.used.toLocaleString('en-US')} credits used</span>
                <span>{e.plan === 'Enterprise' ? 'sized to your agreement' : `${e.incl.toLocaleString('en-US')} included`}</span>
              </div>
            </div>
            <p className="why">{e.why}</p>
          </div>
        </div>
      </div>
    </section>
  )
}
