import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { type AgentTask, DAY_END, DAY_START, TEAMS } from './customers.data'

const pos = (h: number) => ((h - DAY_START) / (DAY_END - DAY_START)) * 100
const hhmm = (h: number) => {
  const m = Math.round((h % 1) * 60)
  return String(Math.floor(h)).padStart(2, '0') + ':' + String(m).padStart(2, '0')
}
const total = (t: AgentTask) => t[1].reduce((a, b) => a + b, 0)
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches
const HOURS = Array.from({ length: 10 }, (_, i) => `${String(DAY_START + i).padStart(2, '0')}:00`)

const Check = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <path d="M3.5 8.5l3 3 6-7" />
  </svg>
)

function Detail({ task }: { task: AgentTask }) {
  const [st, mins, title, out] = task
  return (
    <div className="detail" aria-live="polite">
      <span className="t">{hhmm(st)}</span>
      <div>
        <b>{title}</b>
        <small>
          Plan {mins[0]}m · Code {mins[1]}m · Test {mins[2]}m · Review {mins[3]}m · {total(task)} min in all
        </small>
      </div>
      <span className="out">
        <Check />
        {out}
      </span>
    </div>
  )
}

/**
 * One example Tuesday in two lanes: what the people did and what they handed
 * to the agents. A playhead runs through the day; select a task for its outcome.
 */
export function Tuesday() {
  const [cur, setCur] = useState(0)
  const [sel, setSel] = useState(0)
  const [laneW, setLaneW] = useState(1000)
  const [run, setRun] = useState(0)
  const [reduce] = useState(reduceMotion)
  const tabs = useRef<(HTMLButtonElement | null)[]>([])
  const people = useRef<HTMLDivElement>(null)
  const agents = useRef<HTMLDivElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const tl = useRef<HTMLDivElement>(null)
  const raf = useRef(0)
  const team = TEAMS[cur] ?? TEAMS[0]!
  const curRef = useRef(cur)
  curRef.current = cur

  /** Picks a team, measures the lane and starts the day again. */
  const draw = useCallback((i: number) => {
    setLaneW(agents.current?.clientWidth || 1000)
    setCur(i)
    setSel(0)
    setRun((n) => n + 1)
  }, [])

  // The playhead runs through the day each time the day is drawn.
  const play = useCallback(() => {
    cancelAnimationFrame(raf.current)
    const lane = people.current
    const h = head.current
    const sc = scroller.current
    if (!lane || !h || !sc) return
    const setHead = (hour: number) => {
      const r = lane.getBoundingClientRect()
      const g = lane.parentElement!.getBoundingClientRect()
      h.style.left = `${r.left - g.left + (r.width * pos(hour)) / 100}px`
      h.dataset.t = hhmm(hour)
    }
    if (reduce) return setHead(17.5)
    const t0 = performance.now()
    const follow = sc.scrollWidth > sc.clientWidth + 4
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / 6000)
      setHead(DAY_START + (DAY_END - DAY_START - 0.25) * k)
      if (follow) sc.scrollLeft = parseFloat(h.style.left) - sc.clientWidth / 2
      if (k < 1) raf.current = requestAnimationFrame(step)
    }
    raf.current = requestAnimationFrame(step)
  }, [reduce])

  useLayoutEffect(() => draw(0), [draw])
  useEffect(() => {
    if (run) play()
  }, [run, play])
  useEffect(() => () => cancelAnimationFrame(raf.current), [])

  // Play again when the timeline first scrolls into view, and redraw on resize.
  useEffect(() => {
    const io = new IntersectionObserver(
      (es) =>
        es.forEach((e) => {
          if (e.isIntersecting) {
            play()
            io.disconnect()
          }
        }),
      { threshold: 0.4 },
    )
    if (tl.current) io.observe(tl.current)
    let rz = 0
    const onResize = () => {
      clearTimeout(rz)
      rz = window.setTimeout(() => draw(curRef.current), 200)
    }
    addEventListener('resize', onResize)
    return () => {
      io.disconnect()
      clearTimeout(rz)
      removeEventListener('resize', onResize)
    }
  }, [play, draw])

  const onKey = (e: React.KeyboardEvent, i: number) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!d) return
    e.preventDefault()
    const n = (i + d + TEAMS.length) % TEAMS.length
    tabs.current[n]?.focus()
    draw(n)
  }

  return (
    <div className="paint p2 day reveal">
      <div className="tabs" role="tablist" aria-label="Example teams">
        {TEAMS.map((t, i) => (
          <button
            key={t.tab}
            ref={(el) => {
              tabs.current[i] = el
            }}
            role="tab"
            aria-selected={i === cur}
            tabIndex={i === cur ? 0 : -1}
            onClick={() => draw(i)}
            onKeyDown={(e) => onKey(e, i)}
          >
            {t.tab}
          </button>
        ))}
      </div>
      <div className="tl" role="tabpanel" ref={tl}>
        <div className="tl-h">
          <b>{team.title}</b>
          <span>{team.sub}</span>
        </div>
        <div className="tl-scroll" ref={scroller}>
          <div className="tl-inner">
            <div className="grid">
              <span className="lane-l">People</span>
              <div className="lane" ref={people}>
                {team.people.map(([a, b, label, kind], n) => (
                  <div
                    key={`${run}-${n}`}
                    className={`ev ${kind ?? ''}`}
                    style={{ left: `${pos(a)}%`, width: `${pos(b) - pos(a)}%`, animationDelay: `${reduce ? 0 : n * 60}ms` }}
                    title={label}
                  >
                    {label}
                  </div>
                ))}
              </div>
              <span className="lane-l">Agents</span>
              <div className="lane agents" ref={agents} style={{ height: team.tasks.length * 28 + 14 }}>
                {team.tasks.map((t, n) => {
                  const [st, mins, title] = t
                  const sum = total(t)
                  const wpx = Math.max(16, ((pos(st + sum / 60) - pos(st)) / 100) * laneW)
                  const late = pos(st) > 62
                  const place = late ? { right: `${100 - pos(st) - (wpx / laneW) * 100}%` } : { left: `${pos(st)}%` }
                  return (
                    <button
                      key={`${run}-${n}`}
                      className={`task${late ? ' rev' : ''}${n === sel ? ' on' : ''}`}
                      style={{ ...place, top: 8 + n * 28, animationDelay: `${reduce ? 0 : 200 + n * 90}ms` }}
                      aria-label={`${title}, at ${hhmm(st)}`}
                      onClick={() => setSel(n)}
                    >
                      <span className="bar" style={{ width: wpx }}>
                        {mins.map((m, k) => (
                          <i key={k} className={`s${k}`} style={{ width: `${(m / sum) * 100}%` }} />
                        ))}
                      </span>
                      <span className="tlabel">{title}</span>
                    </button>
                  )
                })}
              </div>
              <div className="hours">
                {HOURS.map((h) => (
                  <span key={h}>{h}</span>
                ))}
              </div>
              <div className="head" ref={head} data-t="09:00" aria-hidden="true" />
            </div>
          </div>
        </div>
        <p className="scroll-hint">The day scrolls sideways as it plays. Swipe to look around.</p>
        <div className="legend" aria-hidden="true">
          <span>
            <i style={{ background: '#ffbfa3' }} />
            Plan
          </span>
          <span>
            <i style={{ background: '#aebfff' }} />
            Code
          </span>
          <span>
            <i style={{ background: '#ffb0cb' }} />
            Test
          </span>
          <span>
            <i style={{ background: '#a9dcbb' }} />
            Review
          </span>
          <span>
            <i style={{ background: '#f0eeeb' }} />
            Meetings
          </span>
          <span>
            <i style={{ background: '#fff', border: '1px dashed #0b0b1033' }} />
            Focus time
          </span>
        </div>
        <Detail task={team.tasks[sel] ?? team.tasks[0]!} />
        <div className="summary">
          {team.sum.map(([b, s]) => (
            <div key={s}>
              <b>{b}</b>
              <span>{s}</span>
            </div>
          ))}
        </div>
        <p className="ex">Example figures for an illustrative team.</p>
      </div>
    </div>
  )
}
