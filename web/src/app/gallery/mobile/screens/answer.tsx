// 4 · Answering an agent: the task paused and saved itself, the question
// comes up as a sheet with its answers (or your own words), and sending it
// resumes the task from the same checkpoint.
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { reducedMotion } from '@/app/ui-kit/cx'
import { ANSWER_OPTIONS } from '../mobile.data'
import { AgentTag, c, Del, Mic, Nav, Screen, Shield, Team, Tool, Turn, Add } from '../parts'
import s from '../mobile.module.css'

export interface AnswerHandle {
  option: (i: number) => HTMLElement | null
  pick: (i: number) => void
  sendButton: () => HTMLElement | null
  send: () => void
}

export function AnswerScreen({ ref, onSend }: { ref?: Ref<AnswerHandle>; onSend?: (answer: string) => void }) {
  const [pick, setPick] = useState<number | null>(null)
  const [own, setOwn] = useState('')
  const [sent, setSent] = useState<string | null>(null)
  const [dimGone, setDimGone] = useState(false)
  const [resumed, setResumed] = useState(false)
  const opts = useRef<(HTMLButtonElement | null)[]>([])
  const sendBtn = useRef<HTMLButtonElement>(null)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  useEffect(() => () => timers.current.forEach(clearTimeout), [])

  const value = own.trim() || (pick != null ? ANSWER_OPTIONS[pick]!.v : '')
  const send = () => {
    if (!value || sent) return
    setSent(value)
    onSend?.(value)
    timers.current.push(setTimeout(() => setDimGone(true), 350), setTimeout(() => setResumed(true), reducedMotion() ? 50 : 700))
  }
  const choose = (i: number) => {
    setPick(i)
    setOwn('')
  }
  useImperativeHandle(ref, () => ({ option: (i) => opts.current[i] ?? null, pick: choose, sendButton: () => sendBtn.current, send }))

  return (
    <Screen time="8:46">
      <Nav
        title="Upgrade to React 19"
        sub={resumed ? <>dukaan-web · <span style={{ color: 'var(--soft)' }}>working again</span></> : 'dukaan-web · paused · needs you'}
        team={<Team busy={resumed ? ['c'] : []} />}
      />
      <div className={s.body}>
        <div className={s.thread}>
          <Turn a="c">
            <Tool icon="edit" end="18m">
              Upgraded <b>31 files</b> <Add>+640</Add> <Del>−512</Del>
            </Tool>
          </Turn>
          <Turn a="t">
            <div className={s.fail}>
              <svg className={s.x} width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M4 4l8 8M12 4l-8 8" />
              </svg>
              <span style={{ flex: 1 }}>
                Ran <b style={{ fontWeight: 500 }}>pnpm test</b>, twice
              </span>
              <Del>3 failed</Del>
            </div>
          </Turn>
          <Turn a="c">
            <p>The failures come from the test library, not our code. I stopped instead of guessing.</p>
          </Turn>
          {sent && <div className={c('ub', 'in35')}>{sent}</div>}
          {resumed && (
            <Turn a="c" className="in35">
              <p>Got it. Resuming from checkpoint 3, so the 31 upgraded files stay as they are.</p>
              <Tool spin style={{ marginTop: 8 }}>
                Installing <b>@testing-library/react@16</b>
              </Tool>
            </Turn>
          )}
        </div>
      </div>
      <div className={c('dim', dimGone && 'hidden')} style={sent ? { opacity: 0 } : undefined} />
      <div className={c('sheet', sent && 'away')}>
        <div className={s.grab} />
        <div className={s.who}>
          <AgentTag a="c" />
          The Coder is waiting on you
        </div>
        <h3>Move dukaan-web to test library 16?</h3>
        <p className={s.qq}>Version 13 calls an API that React 19 removed, so 3 tests in CartDrawer fail. Version 16 supports React 19.</p>
        <div role="radiogroup" aria-label="Answer">
          {ANSWER_OPTIONS.map((o, i) => (
            <button
              key={o.v}
              type="button"
              ref={(el) => {
                opts.current[i] = el
              }}
              className={s.opt}
              role="radio"
              aria-checked={pick === i}
              onClick={() => choose(i)}
            >
              <span className={s.rd} />
              <span>
                <b>
                  {o.label}
                  {o.rec && <span className={s.rec}>recommended</span>}
                </b>
                <small>{o.note}</small>
              </span>
            </button>
          ))}
        </div>
        <label className={s.own}>
          <input
            placeholder="Or answer in your own words"
            value={own}
            onChange={(e) => {
              setOwn(e.target.value)
              if (e.target.value.trim()) setPick(null)
            }}
            onKeyDown={(e) => e.key === 'Enter' && send()}
          />
          <span className={s.round} aria-hidden="true">
            <Mic />
          </span>
        </label>
        <button type="button" ref={sendBtn} className={s.wide} disabled={!value} onClick={send}>
          Send answer
        </button>
        <div className={s.saved}>
          <Shield size={13} />
          Paused and saved at checkpoint 3 of 4
        </div>
      </div>
    </Screen>
  )
}
