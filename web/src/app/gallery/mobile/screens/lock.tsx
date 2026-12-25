// 1 · The lock screen: an agent's question arrives as a notification with
// its answers. A tap (or a long press) opens the answers; choosing one sends
// it from the lock screen, "Open the task" opens the task.
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { NAME } from '@/lib/brand'
import { LOCK_QUESTION } from '../mobile.data'
import { c, Screen } from '../parts'
import s from '../mobile.module.css'

export interface LockHandle {
  notif: () => HTMLElement | null
  openAction: () => HTMLElement | null
  expand: () => void
}

export function LockScreen({ ref, onOpenTask, onAnswer }: { ref?: Ref<LockHandle>; onOpenTask?: () => void; onAnswer?: (v: string) => void }) {
  const [open, setOpen] = useState(false)
  const [sent, setSent] = useState<string | null>(null)
  const notif = useRef<HTMLButtonElement>(null)
  const openAct = useRef<HTMLSpanElement>(null)
  const press = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(press.current), [])

  useImperativeHandle(ref, () => ({ notif: () => notif.current, openAction: () => openAct.current, expand: () => setOpen(true) }), [])

  const answer = (v: string) => {
    setOpen(false)
    setSent(v)
    onAnswer?.(v)
  }
  const unpress = () => clearTimeout(press.current)

  return (
    <Screen time="8:41" className="s-lock">
      <div className={s.lk}>
        <svg className={s.lock} width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6">
          <rect x="3.5" y="7" width="9" height="6.5" rx="1.6" />
          <path d="M5.5 7V5.2a2.5 2.5 0 015 0V7" />
        </svg>
        <div className={s.date}>Friday, 25 December</div>
        <div className={s.time}>8:41</div>
      </div>
      <div className={s.notifs}>
        <button
          type="button"
          ref={notif}
          className={c('nt', open && 'open', sent && 'sent')}
          aria-expanded={open}
          onClick={() => !sent && setOpen((o) => !o)}
          onPointerDown={() => {
            press.current = setTimeout(() => setOpen(true), 450)
          }}
          onPointerUp={unpress}
          onPointerLeave={unpress}
        >
          <span className={s.ap}>
            <span className={s.mark} />
          </span>
          <span>
            <span className={s.h}>
              <span>{NAME} · Kirana Labs</span>
              <span>now</span>
            </span>
            <b>{sent ? 'Sent: ' + sent : LOCK_QUESTION.title}</b>
            <p>{sent ? LOCK_QUESTION.sent : LOCK_QUESTION.text}</p>
          </span>
          <span className={s.acts}>
            {LOCK_QUESTION.answers.map((a) => (
              <span
                key={a.v}
                onClick={(e) => {
                  e.stopPropagation()
                  answer(a.v)
                }}
              >
                {a.label}
                {a.rec && <small>recommended</small>}
              </span>
            ))}
            <span
              ref={openAct}
              onClick={(e) => {
                e.stopPropagation()
                onOpenTask?.()
              }}
            >
              Open the task
            </span>
          </span>
        </button>
        <div className={c('nt', 'stack')}>
          <span className={s.ap}>
            <span className={s.mark} />
          </span>
          <span>
            <span className={s.h}>
              <span>{NAME}</span>
              <span>12m ago</span>
            </span>
            <b>Ready for review · Add refund webhooks</b>
            <p>billing-api · +312 −48 · 46 tests pass</p>
          </span>
        </div>
      </div>
      <div className={s.lkbtns} aria-hidden="true">
        <span>
          <svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
            <path d="M5.5 1.5h5v3l-1 2v8h-3v-8l-1-2z" />
            <path d="M8 8.5v2" />
          </svg>
        </span>
        <span>
          <svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
            <path d="M2 5.5h2.5L6 3.5h4l1.5 2H14v7.5H2z" />
            <circle cx="8" cy="9" r="2.3" />
          </svg>
        </span>
      </div>
    </Screen>
  )
}
