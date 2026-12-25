// 6 · The inbox: approvals, review requests and budget alerts, each settled
// in one tap, until nothing needs you.
import { useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from 'react'
import { INBOX, type InboxItem } from '../mobile.data'
import { Add, c, Check, Del, PrIcon, Screen, Shield, Tabs, type TabId } from '../parts'
import s from '../mobile.module.css'

export interface InboxHandle {
  yesButton: (i: number) => HTMLElement | null
  count: () => number
}

const ICONS: Record<InboxItem['icon'], ReactNode> = {
  pol: <Shield />,
  rev: <PrIcon size={16} back={false} />,
  bud: (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6">
      <circle cx="8" cy="8" r="5.5" />
      <path d="M8 8V2.5M8 8l3.8 3.8" />
    </svg>
  ),
}

const TEXT: Record<string, ReactNode> = {
  deploy: (
    <>
      ride-share-server · The Deploy policy asks an Owner to approve tasks that touch <span style={{ fontFamily: 'var(--mono)', fontSize: 12.5 }}>deploy/</span>.
    </>
  ),
  review: (
    <>
      Hindi language menu · kirana-app · <Add>+186</Add> <Del>−12</Del>
    </>
  ),
  budget: 'At this pace it runs out around 27 December. Nothing stops yet.',
}

export function InboxScreen({ ref, onCount, onTab }: { ref?: Ref<InboxHandle>; onCount?: (n: number) => void; onTab?: (t: TabId) => void }) {
  const [gone, setGone] = useState<Set<string>>(() => new Set())
  const [all, setAll] = useState(false)
  const [toast, setToast] = useState<{ text: string; on: boolean }>({ text: '', on: false })
  const [clear, setClear] = useState(false)
  const yes = useRef<(HTMLButtonElement | null)[]>([])
  const toastT = useRef<ReturnType<typeof setTimeout>>(undefined)
  const left = INBOX.length - gone.size

  useEffect(() => {
    onCount?.(left)
    if (left) return
    const t = setTimeout(() => setClear(true), 380)
    return () => clearTimeout(t)
  }, [left, onCount])
  useEffect(() => () => clearTimeout(toastT.current), [])
  useImperativeHandle(ref, () => ({ yesButton: (i) => yes.current[i] ?? null, count: () => left }), [left])

  const act = (id: string, msg: string) => {
    setGone((g) => new Set(g).add(id))
    setToast({ text: msg, on: true })
    clearTimeout(toastT.current)
    toastT.current = setTimeout(() => setToast((t) => ({ ...t, on: false })), 1800)
  }

  return (
    <Screen time="8:58">
      <div className={s.h1} style={{ paddingTop: 8 }}>
        Inbox
      </div>
      <div className={s.seg}>
        <button type="button" aria-pressed={!all} onClick={() => setAll(false)}>
          Needs you · <span>{left}</span>
        </button>
        <button type="button" aria-pressed={all} onClick={() => setAll(true)}>
          Everything
        </button>
      </div>
      <div className={s.body}>
        {INBOX.map((m, i) => (
          <div key={m.id} className={c('ib', gone.has(m.id) && 'gone')}>
            <div className={s.t}>
              <span className={c('ico', m.icon)}>{ICONS[m.icon]}</span>
              <div>
                <b>{m.title}</b>
                <p>{TEXT[m.id]}</p>
              </div>
              <span className={s.tm}>{m.time}</span>
            </div>
            <div className={s.acts}>
              <button
                type="button"
                ref={(el) => {
                  yes.current[i] = el
                }}
                className={s.y}
                onClick={() => act(m.id, m.yes[1])}
              >
                {m.yes[0]}
              </button>
              <button type="button" onClick={() => act(m.id, m.no[1])}>
                {m.no[0]}
              </button>
            </div>
          </div>
        ))}
        {clear && (
          <div className={s.clear}>
            <span className={s.ok}>
              <Check size={24} />
            </span>
            <b>Nothing needs you.</b>
            <p>Six tasks are still running. We&apos;ll only tap you on the shoulder if one of them gets stuck.</p>
          </div>
        )}
      </div>
      <div className={c('ptoast', toast.on && 'on')} role="status">
        <Check />
        <span>{toast.text}</span>
      </div>
      <Tabs on="inbox" badge={left} onTab={onTab} />
    </Screen>
  )
}
