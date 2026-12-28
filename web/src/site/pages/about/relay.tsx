import { Logo } from '@/components/logo'
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { STEPS, type Rich } from './about.data'

const LAST = STEPS.length - 1
const pos = (i: number) => ({ x: (i / LAST) * 100, y: STEPS[i]!.lane === 'h' ? 0 : 100 })
const place = (i: number) => {
  const p = pos(i)
  return { left: `${p.x}%`, top: `calc(22px + (100% - 44px) * ${p.y / 100})` }
}
/** The path between the steps, in the svg's 600 × 100 box. */
const SEGMENTS = STEPS.slice(1).map((_, i) => [pos(i).x * 6, pos(i).y, pos(i + 1).x * 6, pos(i + 1).y] as const)

function RichText({ text }: { text: Rich }) {
  return <>{text.map((t, i) => (typeof t === 'string' ? t : <code key={i}>{t.code}</code>))}</>
}

/** "Who holds the pen": one task passed between you and the team, step by step. */
export function Relay() {
  const [cur, setCur] = useState(0)
  const [playing, setPlaying] = useState(false)
  const trackRef = useRef<HTMLDivElement>(null)
  const nodeRefs = useRef<(HTMLButtonElement | null)[]>([])
  const step = STEPS[cur]!
  // The gradient is referenced inline: a url(#id) in a bundled stylesheet resolves against the stylesheet, not the page.
  const gradient = `relay-${useId().replace(/:/g, '')}`

  const go = useCallback((i: number) => setCur((i + STEPS.length) % STEPS.length), [])
  const stopAndGo = (i: number) => {
    setPlaying(false)
    go(i)
  }

  useEffect(() => {
    if (!playing) return
    const t = window.setInterval(() => setCur((c) => (c + 1) % STEPS.length), 4200)
    return () => window.clearInterval(t)
  }, [playing])

  // Start playing once the relay is on screen, unless motion is reduced.
  useEffect(() => {
    const el = trackRef.current
    if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window)) return
    const io = new IntersectionObserver((es) => {
      if (es[0]?.isIntersecting) {
        setPlaying(true)
        io.disconnect()
      }
    })
    io.observe(el)
    return () => io.disconnect()
  }, [])

  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
    e.preventDefault()
    const next = (cur + (e.key === 'ArrowRight' ? 1 : -1) + STEPS.length) % STEPS.length
    stopAndGo(next)
    nodeRefs.current[next]?.focus()
  }

  return (
    <div className="paint p3 stage">
      <div className="lanes">
        <div className="dash a" />
        <div className="dash b" />
        <span className="lab you">
          <i />
          You
        </span>
        <span className="lab team">
          <i />
          The team
        </span>
        <div className="track" ref={trackRef}>
          <svg viewBox="0 0 600 100" preserveAspectRatio="none" aria-hidden="true">
            <defs>
              <linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="600" y2="0">
                <stop offset="0" stop-color="#ff7a4d" />
                <stop offset=".5" stop-color="#ff5c8a" />
                <stop offset="1" stop-color="#6f7fff" />
              </linearGradient>
            </defs>
            <polyline className="base" vector-effect="non-scaling-stroke" points={STEPS.map((_, i) => `${pos(i).x * 6},${pos(i).y}`).join(' ')} />
            <g>
              {SEGMENTS.map(([x1, y1, x2, y2], k) => (
                <line
                  key={k}
                  className={k < cur ? 'seg on' : 'seg'}
                  vector-effect="non-scaling-stroke"
                  style={{ stroke: `url(#${gradient})` }}
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                />
              ))}
            </g>
          </svg>
          <div role="tablist" aria-label="Steps of a task" onKeyDown={onKey}>
            {STEPS.map((s, i) => (
              <button
                key={i}
                ref={(el) => {
                  nodeRefs.current[i] = el
                }}
                className={'node ' + (s.lane === 'h' ? 'h' : s.cls)}
                role="tab"
                aria-label={`Step ${i + 1}: ${s.title}`}
                aria-selected={i === cur}
                tabIndex={i === cur ? 0 : -1}
                style={place(i)}
                onClick={() => stopAndGo(i)}
              >
                {s.lane === 'h' ? 'Y' : i}
                <span className="cap">{s.label}</span>
              </button>
            ))}
          </div>
          <span className="baton" aria-hidden="true" style={place(cur)} />
        </div>
      </div>

      <div className="detail">
        <div className="glass" role="tabpanel" aria-live="polite">
          <span className="step">
            Step {cur + 1} of {STEPS.length} · {step.who}
          </span>
          <h3 className="h3">{step.title}</h3>
          <p>{step.body}</p>
          <p className="why">{step.why}</p>
        </div>
        <div className="peek">
          <div className="ph">
            <span>Task thread</span>
            <span>{step.label}</span>
          </div>
          {step.peek.map((r, i) => (
            <div className="row" key={i}>
              {r.who === 'you' ? <span className="you">Y</span> : <Logo size={22} />}
              <div>
                <RichText text={r.text} />
              </div>
            </div>
          ))}
          <div className="ft">
            <span>{step.ft[0]}</span>
            <span>{step.ft[1]}</span>
          </div>
        </div>
      </div>
      <div className="ctrl">
        <button aria-label="Previous step" onClick={() => stopAndGo(cur - 1)}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8">
            <path d="M10 3.5L5.5 8l4.5 4.5" />
          </svg>
          Back
        </button>
        <button onClick={() => stopAndGo(cur + 1)}>
          Next step
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8">
            <path d="M6 3.5L10.5 8 6 12.5" />
          </svg>
        </button>
        <button aria-pressed={playing} onClick={() => setPlaying((p) => !p)}>
          {playing ? 'Pause' : 'Play'}
        </button>
        <small>Tip: use the arrow keys on the steps</small>
      </div>
    </div>
  )
}
