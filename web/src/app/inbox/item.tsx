// One thing waiting on you: who asks, the question, and when it is the
// open item, its context, its answers and the reply or pass-to box.
import { Link } from '@tanstack/react-router'
import { forwardRef, useEffect, useRef, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { route } from '@/app/org/routes'
import { Ag } from '@/app/board/bits'
import { agentOfKey } from '@/app/team'
import { PEOPLE } from '@/app/board/board.data'
import { WarnIc } from '@/app/board/team-base'
import { PASS, type Act, type Ctx, type Fact, type GrantValue, type Item } from './inbox.data'

export const OkIc = () => (
  <svg className="ok" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <path d="M3.5 8.5l3 3 6-7" />
  </svg>
)
const LEAD_IC: Record<NonNullable<Item['lead']>['tone'], ReactNode> = {
  pr: (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <circle cx="4" cy="3.5" r="1.6" />
      <circle cx="4" cy="12.5" r="1.6" />
      <circle cx="12" cy="12.5" r="1.6" />
      <path d="M4 5v6M12 11V7.5c0-2-1-3-3-3H7" />
      <path d="M8.5 3L7 4.5 8.5 6" />
    </svg>
  ),
  net: (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <circle cx="8" cy="8" r="6" />
      <path d="M2 8h12M8 2c2 2 2.6 4 2.6 6S10 12 8 14C6 12 5.4 10 5.4 8S6 4 8 2z" />
    </svg>
  ),
  budget: (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <circle cx="8" cy="8" r="6" />
      <path d="M8 4.5V8l2.5 1.5" />
    </svg>
  ),
}

/** Who is asking, in words: "lovecode asked", "Meera Iyer asked you to review"… */
export const whoOf = (i: Item) => (i.kind === 'agent' ? `${agentOfKey(i.a).name} asked` : i.who!)

/** The item's mark: the agent, the person, or a system icon. `cls` is "lead" or "q". */
export function Mark({ i, cls, go }: { i: Item; cls: 'lead' | 'q'; go?: boolean }) {
  const g = go ? ' go' : ''
  if (i.kind === 'agent')
    return (
      <span className={`${cls} mk${cls === 'q' ? ' wait' : ''}${g}`} title={cls === 'q' ? `${agentOfKey(i.a).name} is paused` : undefined}>
        <Ag k={i.a ?? 'main'} size={cls === 'q' ? 24 : 32} />
      </span>
    )
  if (i.p) {
    const p = PEOPLE[i.p]!
    return <span className={`${cls} av ${p.tone}${g}`} title={cls === 'q' ? p.name : undefined}>{p.initial}</span>
  }
  return <span className={`${cls} ${cls === 'q' ? 'sys' : i.lead!.cls}${g}`}>{LEAD_IC[i.lead!.tone]}</span>
}

function FactView({ f }: { f: Fact }) {
  if ('ok' in f)
    return (
      <span>
        <OkIc />
        {f.ok}
      </span>
    )
  if ('text' in f) return <span>{f.text}</span>
  const diff = (
    <>
      <span className="a">+{f.diff[0]}</span> <span className="d">−{f.diff[1]}</span>
    </>
  )
  if (f.mono === 'all')
    return (
      <span className="mono">
        {diff}
        {f.post}
      </span>
    )
  return (
    <span>
      {f.pre}
      <span className="mono">{diff}</span>
      {f.post}
    </span>
  )
}

function GrantValueView({ v }: { v: GrantValue }) {
  if (typeof v === 'string') return <dd>{v}</dd>
  if ('mono' in v) return <dd className="mono">{v.mono}</dd>
  return (
    <dd>
      <select className="sel mini-sel" aria-label={v.label}>
        {v.select.map((o) => (
          <option key={o}>{o}</option>
        ))}
      </select>
    </dd>
  )
}

function CtxView({ c }: { c: Ctx }) {
  if ('code' in c)
    return (
      <div className="code">
        {c.code.map((line, li) => (
          <span key={li}>
            {li > 0 && '\n'}
            {line.map((r, ri) =>
              typeof r === 'string' ? (
                r
              ) : 'faint' in r ? (
                <span key={ri} style={{ color: 'var(--faint)' }}>{r.faint}</span>
              ) : 'del' in r ? (
                <span key={ri} style={{ color: 'var(--del)' }}>{r.del}</span>
              ) : (
                <span key={ri} className="hl">{r.hl}</span>
              ),
            )}
          </span>
        ))}
      </div>
    )
  if ('facts' in c)
    return (
      <div className="facts">
        {c.facts.map((f, k) => (
          <FactView key={k} f={f} />
        ))}
      </div>
    )
  if ('grant' in c)
    return (
      <dl className="grant">
        {c.grant.map(([k, v]) => (
          <GrantRow key={k} k={k} v={v} />
        ))}
      </dl>
    )
  const m = c.meter
  return (
    <div className="meter">
      <div className="bar">
        <s style={{ width: '100%' }} />
        <i style={{ width: m.used + '%' }} />
        <u style={{ left: m.pace + '%' }} title="Where an even pace would be today" />
      </div>
      <div className="mrow">
        <span>{m.left}</span>
        <span>{m.right}</span>
      </div>
    </div>
  )
}
const GrantRow = ({ k, v }: { k: string; v: GrantValue }) => (
  <>
    <dt>{k}</dt>
    <GrantValueView v={v} />
  </>
)

/** The reply box (own words, or a reason for a decline) or the pass-to picker. */
export type Form = { kind: 'reply'; n?: number; value: string; bad: boolean } | { kind: 'pass'; who: string }

type Props = {
  i: Item
  on: boolean
  form?: Form
  failed: boolean
  onFocusMe: () => void
  onAct: (n: number) => void
  onReply: () => void
  onSnooze: () => void
  onForm: (f: Form | undefined) => void
  onSend: () => void
  onPass: () => void
}

const isControl = (t: EventTarget) => !!(t as HTMLElement).closest('a,button,select,input')

export const InboxItem = forwardRef<HTMLElement, Props>(function InboxItem({ i, on, form, failed, onFocusMe, onAct, onReply, onSnooze, onForm, onSend, onPass }, ref) {
  const pri = i.pri ?? 0
  const peek =
    i.kind === 'agent' ? (
      <span className="tag warn">
        <i />
        Paused {i.wait}m
      </span>
    ) : i.kind === 'approval' ? (
      <span className="tag">Owners and admins</span>
    ) : i.kind === 'alert' ? (
      <span className="tag warn">82%</span>
    ) : (
      <span className="tag ok">Tests passed</span>
    )
  const cancel = (e?: { currentTarget: Element }) => {
    onForm(undefined)
    ;(e?.currentTarget.closest('.item') as HTMLElement | null)?.focus()
  }
  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    const t = e.target as HTMLElement
    if (e.key === 'Enter' && t.matches('.reply input')) {
      e.preventDefault()
      onSend()
    }
    if (e.key === 'Escape' && t.matches('input,select')) cancel({ currentTarget: t })
  }
  const act = (a: Act, n: number) => {
    const cls = 'btn sm' + (pri === n ? ' pri' : '')
    const inner = (
      <>
        {a.label}
        <kbd>{n + 1}</kbd>
      </>
    )
    return a.to ? (
      <Link key={n} className={cls} to={route(a.to)}>
        {inner}
      </Link>
    ) : (
      <button key={n} type="button" className={cls} onClick={() => onAct(n)}>
        {inner}
      </button>
    )
  }
  const reply = form?.kind === 'reply' ? form : undefined
  const pass = form?.kind === 'pass' ? form : undefined
  // The box takes focus when it opens.
  const inRef = useRef<HTMLInputElement>(null)
  const selRef = useRef<HTMLSelectElement>(null)
  useEffect(() => {
    if (form?.kind === 'reply') inRef.current?.focus()
    if (form?.kind === 'pass') selRef.current?.focus()
  }, [form?.kind])
  return (
    <article
      ref={ref}
      className={'item' + (on ? ' on' : '')}
      role="listitem"
      tabIndex={0}
      aria-label={`${whoOf(i)}: ${i.task}`}
      onClick={(e: MouseEvent) => !on && !isControl(e.target) && onFocusMe()}
      onKeyDown={onKey}
    >
      <Mark i={i} cls="lead" />
      <div className="ib">
        <div className="kick">
          {i.unread && <span className="unread" aria-label="New" />}
          <b>{whoOf(i)}</b>
          <span>·</span>
          <span className="tt">{i.task}</span>
          <span className="tt rep">· {i.repo}</span>
          <span className="when">{i.when}</span>
        </div>
        <p className="q-text">{i.text}</p>
        <div className="peek">{peek}</div>
        <div className="more-ctx">
          {i.ctx.map((c, k) => (
            <CtxView key={k} c={c} />
          ))}
        </div>
        <div className={'reply' + (reply ? ' on' : '')}>
          <input
            className={'inp' + (reply?.bad ? ' bad' : '')}
            placeholder={reply?.bad ? 'Write a short answer first' : i.reply || 'Add a reason (optional)'}
            aria-label={i.reply || 'Reason'}
            value={reply?.value ?? ''}
            onChange={(e) => reply && onForm({ ...reply, value: e.target.value })}
            ref={inRef}
          />
          <button type="button" className="btn sm pri" onClick={onSend}>
            {i.reply ? 'Send' : 'Decline'}
          </button>
          <button type="button" className="btn sm ghost" onClick={cancel}>
            Cancel
          </button>
        </div>
        <div className={'pass' + (pass ? '' : ' hidden')} style={pass ? { display: 'flex', gap: 8 } : undefined}>
          <select
            className="sel mini-sel"
            aria-label="Pass to"
            value={pass?.who ?? PASS[0]}
            onChange={(e) => pass && onForm({ ...pass, who: e.target.value })}
            ref={selRef}
          >
            {PASS.map((k) => (
              <option key={k} value={k}>
                {PEOPLE[k]!.name}
              </option>
            ))}
          </select>
          <button type="button" className="btn sm pri" onClick={onPass}>
            Pass
          </button>
          <button type="button" className="btn sm ghost" onClick={cancel}>
            Cancel
          </button>
        </div>
        {failed && (
          <div className="ierr">
            <WarnIc s={15} />
            <span>Couldn’t send. The task’s sandbox is restarting. Your answer is kept. Try again in a moment.</span>
          </div>
        )}
        <div className={'acts' + (form ? ' hidden' : '')}>
          {i.acts.map(act)}
          {i.reply && (
            <button type="button" className="btn sm ghost" onClick={onReply}>
              Reply<kbd>R</kbd>
            </button>
          )}
          <span className="sp" />
          <button type="button" className="btn sm ghost" onClick={onSnooze}>
            Snooze<kbd>S</kbd>
          </button>
          <Link className="btn sm ghost" to={route(i.open.to)}>
            {i.open.label}
            <kbd>O</kbd>
          </Link>
        </div>
      </div>
    </article>
  )
})
