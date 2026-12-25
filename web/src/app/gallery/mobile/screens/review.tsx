// 5 · Reviewing a change on the phone: the files, the diff with the
// Reviewer's note, and a slider that opens the pull request only when your
// thumb reaches the end.
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { reducedMotion } from '@/app/ui-kit/cx'
import { DIFFS } from '../mobile.data'
import { Add, c, Check, Del, Nav, PrIcon, Screen, wait } from '../parts'
import s from '../mobile.module.css'

export interface ReviewHandle {
  knob: () => HTMLElement | null
  /** Slides the knob to the end by itself, as the story does. */
  auto: () => Promise<void>
}

function Diff({ i }: { i: number }) {
  const f = DIFFS[i]!
  return (
    <div className={s.diff}>
      <div className={s.fn}>{f.path}</div>
      {f.lines.map(([n, k, t], j) => (
        <div key={j} className={c('ln', k === '+' && 'add', k === '-' && 'del')}>
          <i>{n || ''}</i>
          <b>{k}</b>
          <span>{t}</span>
        </div>
      ))}
      {f.note && (
        <div className={s.rnote}>
          <span className={c('tag', 'p4')}>R</span>
          <span>{f.note}</span>
        </div>
      )}
    </div>
  )
}

/** "Slide to open pull request": drag the knob (or arrow keys, Enter) to the end. */
function Slide({ onDone, ref }: { onDone: () => void; ref?: Ref<ReviewHandle> }) {
  const [p, setPState] = useState(0)
  const [drag, setDrag] = useState(false)
  const [snap, setSnap] = useState(false)
  const pRef = useRef(0)
  const x0 = useRef(0)
  const sl = useRef<HTMLDivElement>(null)
  const knob = useRef<HTMLDivElement>(null)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  useEffect(() => () => timers.current.forEach(clearTimeout), [])

  const set = (v: number) => setPState((pRef.current = Math.max(0, Math.min(1, v))))
  const range = () => {
    const el = sl.current!
    return el.getBoundingClientRect().width * (1 - 60 / el.offsetWidth)
  }
  const finish = useCallback(() => {
    setSnap(true)
    if (pRef.current > 0.86) {
      setPState((pRef.current = 1))
      timers.current.push(setTimeout(onDone, 260))
    } else setPState((pRef.current = 0))
    timers.current.push(setTimeout(() => setSnap(false), 360))
  }, [onDone])
  useImperativeHandle(
    ref,
    () => ({
      knob: () => knob.current,
      auto: async () => {
        const reduce = reducedMotion()
        setSnap(true)
        for (let i = 1; i <= 4; i++) {
          setPState((pRef.current = i / 4))
          await wait(160, reduce)
        }
        setSnap(false)
        finish()
      },
    }),
    [finish],
  )

  return (
    <div
      ref={sl}
      className={c('slide', drag && 'drag', snap && 'snap')}
      role="slider"
      aria-label="Slide to open the pull request"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(p * 100)}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight' || e.key === 'Enter') {
          e.preventDefault()
          set(pRef.current + (e.key === 'Enter' ? 1 : 0.25))
          if (pRef.current >= 1) finish()
        }
        if (e.key === 'ArrowLeft') set(pRef.current - 0.25)
      }}
    >
      <div className={s.fillx} style={{ width: `calc(60px + (100% - 60px) * ${p})` }} />
      <div className={s.lbl}>
        <span>Slide to open pull request</span>
      </div>
      <div
        ref={knob}
        className={s.knob}
        style={{ left: `calc(4px + (100% - 60px) * ${p})` }}
        onPointerDown={(e) => {
          setDrag(true)
          x0.current = e.clientX - pRef.current * range()
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => drag && set((e.clientX - x0.current) / range())}
        onPointerUp={() => {
          if (!drag) return
          setDrag(false)
          finish()
        }}
        onPointerCancel={() => {
          if (!drag) return
          setDrag(false)
          finish()
        }}
      >
        <PrIcon />
      </div>
    </div>
  )
}

export function ReviewScreen({ ref, onOpened }: { ref?: Ref<ReviewHandle>; onOpened?: () => void }) {
  const [file, setFile] = useState(0)
  const [opened, setOpened] = useState(false)
  const slide = useRef<ReviewHandle>(null)
  const done = useCallback(() => {
    setOpened(true)
    onOpened?.()
  }, [onOpened])
  useImperativeHandle(ref, () => ({ knob: () => slide.current?.knob() ?? null, auto: () => slide.current?.auto() ?? Promise.resolve() }), [])

  return (
    <Screen time="8:52">
      <Nav title="Add refund webhooks" sub="billing-api · lc/refund-webhooks" />
      <div className={s.sum}>
        <span className={s.chipx}>
          <Add>+312</Add> <Del>−48</Del>
        </span>
        <span className={s.chipx}>
          <b>14</b> files
        </span>
        <span className={s.chipx} style={{ color: 'var(--add)' }}>
          <Check size={13} />
          46 tests
        </span>
      </div>
      <div className={s.files}>
        {DIFFS.map((d, i) => (
          <button key={d.tab} type="button" className={i === file ? s.on : undefined} onClick={() => setFile(i)}>
            {d.tab}
          </button>
        ))}
      </div>
      <div className={s.body}>
        <Diff i={file} />
      </div>
      <div className={s.foot}>
        {opened ? (
          <div className={s.done}>
            <span className={s.pi}>
              <PrIcon />
            </span>
            <span style={{ flex: 1 }}>
              <b>Pull request #482 is open</b>
              <small>billing-api · CI is running · Meera was asked to review</small>
            </span>
            <span style={{ color: 'var(--add)' }}>
              <Check />
            </span>
          </div>
        ) : (
          <>
            <div className={s.checks}>
              <Check className={s.ok} />
              Reviewed · tests pass · nothing on GitHub yet
            </div>
            <Slide onDone={done} ref={slide} />
          </>
        )}
      </div>
    </Screen>
  )
}
