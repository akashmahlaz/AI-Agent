import { useEffect, useRef, useState } from 'react'
import { STATUS, STEP_MINUTES, TASK1_STEPS, TASK2_STEPS } from './download.data'

/**
 * A laptop and a phone. Close the laptop and the phone shows the team still
 * working; fourteen minutes later (a few seconds here) the first task is ready.
 */
export function DeskScene() {
  const [closed, setClosed] = useState(false)
  const [step, setStep] = useState<number | null>(null)
  const [welcome, setWelcome] = useState(false)
  const [notif, setNotif] = useState(false)
  const [status, setStatus] = useState(STATUS.start)
  const timers = useRef<number[]>([])
  const clear = () => {
    timers.current.forEach(clearTimeout)
    timers.current = []
  }
  const later = (f: () => void, ms: number) => timers.current.push(window.setTimeout(f, ms))
  useEffect(() => clear, [])

  const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches

  const goTo = (k: number) => {
    setStep(k)
    if (k === 4) {
      setNotif(true)
      setStatus(STATUS.ready)
    }
  }

  const close = () => {
    // Start over from two running tasks.
    setStep(null)
    setNotif(false)
    setClosed(true)
    setWelcome(false)
    setStatus(STATUS.closed)
    const gap = reduce() ? 0 : 1300
    for (let k = 0; k < 5; k++) later(() => goTo(k), 800 + k * gap)
  }

  const open = () => {
    clear()
    setClosed(false)
    setStep(4)
    setNotif(true)
    later(() => setWelcome(true), reduce() ? 0 : 900)
    later(() => setNotif(false), 2500)
    setStatus(STATUS.back)
  }

  const ready = step === 4
  const [t1w, t1s] = TASK1_STEPS[step ?? 0]!
  const [t2w, t2s] = TASK2_STEPS[step ?? 0]!
  const away = closed && step !== null ? (step === 0 ? 'Laptop closed' : `Laptop closed · ${STEP_MINUTES[step]} min`) : 'At your desk'

  return (
    <div className="scene">
      <div className="desk">
        <div className={closed ? 'laptop closed' : 'laptop'} aria-hidden="true">
          <div className="lid">
            <div className="face">
              <div className="mini-app">
                <div className="mini-side">
                  <div className="nt">＋ New task</div>
                  <div className="t on">
                    <span className="spin" />
                    Add UPI payments
                  </div>
                  <div className="t">
                    <span className="spin" style={{ animationDelay: '-.4s' }} />
                    Upgrade to React 19
                  </div>
                  <div className="t">
                    <span className="dot" />
                    Hindi language menu
                  </div>
                  <div className="t">
                    <span className="dot" />
                    Invoice GST rounding
                  </div>
                </div>
                <div className="mini-main">
                  <div className="u">Add UPI as a payment option at checkout. Show it first in India.</div>
                  <div className="who">
                    <b className="a-plan">P</b>Planner · split into 4 parts
                  </div>
                  <div className="who">
                    <b className="a-code">C</b>Coders · editing 9 files
                  </div>
                  <div className="card">
                    <span>Edited 9 files</span>
                    <span className="a">+412 −88</span>
                  </div>
                  <div className="who">
                    <b className="a-test">T</b>Tester · running 212 tests
                  </div>
                  <div className="wb">Ask for a change, @mention an agent…</div>
                </div>
              </div>
              <div className={welcome ? 'welcome show' : 'welcome'}>
                <div>
                  <b>Welcome back</b>1 task is ready for your review.
                </div>
              </div>
            </div>
            <div className="back">
              <i />
            </div>
          </div>
          <div className="base">
            <span className="led" />
          </div>
          <span className="sleep">
            <i />
            Laptop asleep · the team is still working
          </span>
        </div>
        <div className="phone" aria-hidden="true">
          <div className="screen">
            <div className={notif ? 'notif show' : 'notif'}>
              <i />
              <div>
                <b>Add UPI payments</b>
                <br />
                Ready for your review
              </div>
            </div>
            <div className="sbar">
              <span>9:41</span>
              <span>●●●</span>
            </div>
            <div className="ph-h">
              <b>Tasks</b>
              <small>{ready ? '1 running · 1 ready' : '2 running'}</small>
            </div>
            <div className="ph-list">
              <div className="ph-task">
                <div className="top">
                  {ready ? <span className="dot" /> : <span className="spin" />}
                  Add UPI payments
                </div>
                <div className="step">{t1s}</div>
                <div className="pb">
                  <i style={{ width: `${t1w}%` }} />
                </div>
              </div>
              <div className="ph-task">
                <div className="top">
                  <span className="spin" style={{ animationDelay: '-.4s' }} />
                  Upgrade to React 19
                </div>
                <div className="step">{t2s}</div>
                <div className="pb">
                  <i style={{ width: `${t2w}%` }} />
                </div>
              </div>
              <div className="ph-task">
                <div className="top">
                  <span className="dot" />
                  Hindi language menu
                </div>
                <div className="step">Ready for review · +186 −12</div>
              </div>
            </div>
            <div className="away">{away}</div>
          </div>
        </div>
      </div>
      <div className="control">
        <button className="lidbtn" aria-pressed={closed} onClick={() => (closed ? open() : close())}>
          <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <rect x="2.5" y="3" width="11" height="7.5" rx="1.2" />
            <path d="M1 12.5h14" />
          </svg>
          <span>{closed ? 'Open the laptop' : 'Close the laptop'}</span>
        </button>
        <p className="status" aria-live="polite">
          {status}
        </p>
      </div>
    </div>
  )
}
