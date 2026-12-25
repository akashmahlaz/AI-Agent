// 3 · A task's live thread: the team reports in the same thread as on the
// desktop, and new steps keep streaming in (then the story starts over).
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { reducedMotion } from '@/app/ui-kit/cx'
import { THREAD_FEED, THREAD_LIVE, type FeedStep } from '../mobile.data'
import { Add, c, Check, Del, Nav, Screen, Team, Tool, Turn, Up } from '../parts'
import s from '../mobile.module.css'

export interface ThreadHandle {
  /** Stops the stream; `step` then adds the next step by hand. */
  pause: () => void
  step: () => boolean
  resume: () => void
}

function Step({ f }: { f: FeedStep }) {
  switch (f.kind) {
    case 'review-read':
      return (
        <>
          <Tool icon="read" end="41s">
            Read <b>the diff</b> · 6 files
          </Tool>
          <p style={{ marginTop: 8 }}>One note: the VPA check allows spaces. Asking the Coder to trim input first.</p>
        </>
      )
    case 'edit':
      return (
        <Tool icon="edit" end="9s">
          Edited <b>UpiField.tsx</b> <Add>+3</Add> <Del>−1</Del>
        </Tool>
      )
    case 'test':
      return (
        <Tool icon="run" end="214 passed" endStyle={{ color: 'var(--add)' }}>
          Ran <b>pnpm test checkout</b>
        </Tool>
      )
    case 'done':
      return (
        <p>
          Looks right. Ready for review: <b style={{ fontWeight: 500 }}>+217 −32</b> across 6 files.
        </p>
      )
  }
}

export function ThreadScreen({ ref }: { ref?: Ref<ThreadHandle> }) {
  const [n, setN] = useState(0)
  const count = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const body = useRef<HTMLDivElement>(null)

  const step = useCallback(() => {
    if (count.current >= THREAD_FEED.length) return false
    setN(++count.current)
    return true
  }, [])
  const loop = useCallback(() => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      if (step()) loop()
      else
        timer.current = setTimeout(() => {
          count.current = 0
          setN(0)
          loop()
        }, 6000)
    }, 3200)
  }, [step])
  useEffect(() => {
    loop()
    return () => clearTimeout(timer.current)
  }, [loop])
  useImperativeHandle(ref, () => ({ pause: () => clearTimeout(timer.current), step, resume: loop }), [step, loop])

  // Follow the newest step.
  useEffect(() => {
    const b = body.current
    if (n && b) b.scrollTo({ top: b.scrollHeight, behavior: reducedMotion() ? 'auto' : 'smooth' })
  }, [n])

  const shown = THREAD_FEED.slice(0, n)
  const last = shown[shown.length - 1]
  const done = !!last && 'end' in last
  return (
    <Screen time="8:44">
      <Nav
        title="Add UPI payments at checkout"
        sub={<>kirana-app · {done ? <span style={{ color: 'var(--add)' }}>Ready for review</span> : 'Working 14m'}</>}
        team={<Team busy={last?.a === 'r' ? ['c', 't', 'r'] : ['c', 't']} />}
      />
      <div className={s.body} ref={body}>
        <div className={s.thread}>
          <div className={s.ub}>Add UPI at checkout. Show it first for customers in India, keep cards first everywhere else.</div>
          <Turn a="p">
            <p>The country is already on the session from the shipping step, so ordering can use that instead of the IP.</p>
            <ul className={s.plan}>
              {['Order methods by shipping country', 'UPI field with VPA validation', 'Accept UPI in the order API'].map((x) => (
                <li key={x}>
                  <Check size={15} className={s.ok} />
                  {x}
                </li>
              ))}
            </ul>
          </Turn>
          <Turn a="c">
            <Tool icon="edit" end="3m">
              Edited <b>6 files</b> <Add>+214</Add> <Del>−31</Del>
            </Tool>
          </Turn>
          <Turn a="t">
            <Tool icon="run" end="212 passed" endStyle={{ color: 'var(--add)' }}>
              Ran <b>pnpm test checkout</b>
            </Tool>
          </Turn>
          {shown.map((f, i) => (
            <Turn key={i} a={f.a} className="new in4">
              <Step f={f} />
            </Turn>
          ))}
          {!done && (
            <Turn a="r">
              <span className={s.shimmer} style={{ fontSize: 14.5 }}>
                {THREAD_LIVE[n]}
              </span>
            </Turn>
          )}
        </div>
      </div>
      <div className={s.composer}>
        <input placeholder="Ask for a change, or @mention an agent" aria-label="Message" />
        <button type="button" className={c('round', 'ink')} aria-label="Send">
          <Up />
        </button>
      </div>
      <div style={{ height: 24, flex: 'none' }} />
    </Screen>
  )
}
