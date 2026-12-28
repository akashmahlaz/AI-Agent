// The replay: the idea of the page. A play button, a track with one tick
// per step that can be dragged or stepped with the arrow keys, and the step
// on screen below it. Playing speeds through the gaps between steps and
// rests 1.7 seconds on each one, as the design does.
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { Logo } from '@/components/logo'
import { reducedMotion } from '@/app/ui-kit/cx'
import { ACTOR, END, STEPS, VIEW, clock, stepAt, type Actor } from './share.data'
import { Runs, Term } from './runs'

const PlayIc = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
    <path d="M5 3.2v9.6c0 .5.5.8.9.5l7.3-4.8a.6.6 0 000-1L5.9 2.7c-.4-.3-.9 0-.9.5z" />
  </svg>
)
const PauseIc = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
    <rect x="3.5" y="3" width="3" height="10" rx="1" />
    <rect x="9.5" y="3" width="3" height="10" rx="1" />
  </svg>
)

/** An actor's mark: the logo, an own agent's letter, or the person's avatar. */
export function ActorMark({ a, big }: { a: Actor; big?: boolean }) {
  if (a === 'U') return <span className="av" style={big ? { width: 28, height: 28, fontSize: 11 } : undefined}>{VIEW.initial}</span>
  if (a === 'G') return <Logo size={big ? 24 : 20} />
  return <span className={'ag ' + ACTOR[a].cls}>{ACTOR[a].name[0]}</span>
}

/**
 * `autoplay` starts the replay 0.9 s after the page shows (not with reduced
 * motion). `run` changes whenever the page is shown afresh, which starts the
 * replay over from the request.
 */
export function Replay({ autoplay, run }: { autoplay: boolean; run: number }) {
  const [pos, setPosState] = useState(0)
  const [active, setActive] = useState(false)
  const posRef = useRef(0)
  const raf = useRef(0)
  const dwell = useRef<ReturnType<typeof setTimeout>>(undefined)
  const trackRef = useRef<HTMLDivElement>(null)

  const setPos = (p: number) => {
    posRef.current = p
    setPosState(p)
  }
  const pause = useCallback(() => {
    cancelAnimationFrame(raf.current)
    clearTimeout(dwell.current)
    setActive(false)
  }, [])
  const play = useCallback(() => {
    if (posRef.current >= END) setPos(0)
    setActive(true)
    let last = performance.now()
    const f = (now: number) => {
      // dwell on each step: speed through the gaps, slow near a step
      const p = posRef.current
      const k = stepAt(p)
      const next = STEPS[k + 1]
      const dist = next ? next.t - p : 0
      const speed = next ? Math.max(40, Math.min(320, dist * 4)) : 0
      const np = Math.min(END, p + (speed * Math.max(0, now - last)) / 1000)
      last = Math.max(last, now)
      if (next && np >= next.t - 0.5) {
        setPos(next.t)
        dwell.current = setTimeout(play, 1700)
        return
      }
      setPos(np)
      if (np >= END) return pause()
      raf.current = requestAnimationFrame(f)
    }
    raf.current = requestAnimationFrame(f)
  }, [pause])
  const seek = (i: number) => {
    pause()
    setPos(STEPS[i]!.t)
  }

  // A fresh showing: back to the request, and play on its own if asked.
  useEffect(() => {
    pause()
    setPos(0)
    if (!autoplay || reducedMotion()) return
    const t = setTimeout(() => posRef.current === 0 && play(), 900)
    return () => clearTimeout(t)
  }, [run, autoplay, play, pause])
  useEffect(() => pause, [pause])

  const k = stepAt(pos)
  const s = STEPS[k]!
  const pct = (pos / END) * 100

  const at = (e: PointerEvent) => {
    const r = trackRef.current!.getBoundingClientRect()
    setPos(Math.max(0, Math.min(END, ((e.clientX - r.left) / r.width) * END)))
  }
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    pause()
    e.currentTarget.setPointerCapture(e.pointerId)
    at(e)
    const t = (e.target as HTMLElement).closest<HTMLElement>('.tick')
    if (t) seek(+t.dataset.i!)
  }
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) at(e)
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault()
      seek(Math.min(STEPS.length - 1, k + 1))
    }
    if (e.key === 'ArrowLeft') {
      e.preventDefault()
      seek(Math.max(0, pos > s.t ? k : k - 1))
    }
    if (e.key === ' ') {
      e.preventDefault()
      toggle()
    }
  }
  const toggle = () => (active ? pause() : play())

  return (
    <div className="replay">
      <div className="rtop">
        <button type="button" className="play" aria-label={active ? 'Pause' : 'Play'} onClick={toggle}>
          {active ? <PauseIc /> : <PlayIc />}
        </button>
        <div
          ref={trackRef}
          className="track"
          role="slider"
          tabIndex={0}
          aria-label="Replay position"
          aria-valuemin={0}
          aria-valuemax={END}
          aria-valuenow={Math.round(pos)}
          aria-valuetext={`${s.ch}, ${ACTOR[s.a].name} ${s.h}`}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onKeyDown={onKey}
        >
          <div className="rail" />
          <div className="fill" style={{ width: pct + '%' }} />
          {STEPS.map((st, i) => (
            <span
              key={i}
              className={'tick ' + (st.a === 'U' ? 'av' : ACTOR[st.a].cls) + (i <= k ? ' on' : '') + (i === k ? ' cur' : '')}
              data-i={i}
              style={{ left: (st.t / END) * 100 + '%' }}
            >
              {st.a === 'U' ? 'A' : ''}
            </span>
          ))}
          <span className="knob" style={{ left: pct + '%' }} />
        </div>
        <span className="rtime">
          {clock(s.t)} · {Math.floor(pos / 60)}m {String(Math.floor(pos % 60)).padStart(2, '0')}s
        </span>
      </div>
      <div className="rbody" aria-live="polite">
        <div className="step" key={k}>
          <ActorMark a={s.a} big />
          <div className="sx">
            <div className="sh2">
              <b>{ACTOR[s.a].name}</b>
              {s.h} · {clock(s.t)}
            </div>
            <p>
              <Runs runs={s.p} />
            </p>
            {s.term && <Term lines={s.term} />}
          </div>
        </div>
      </div>
      <div className="rfoot">
        {STEPS.map((st, i) => (
          <button key={i} type="button" aria-current={i === k} onClick={() => seek(i)}>
            {st.ch}
          </button>
        ))}
      </div>
    </div>
  )
}
