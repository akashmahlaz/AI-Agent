// Your tickets: open and closed tabs, the list, and the thread with the
// support engineer (mark solved, reopen, reply). Loading, empty and error
// states as the design draws them.
import { Link } from '@tanstack/react-router'
import { useRef, useState, type RefObject } from 'react'
import { route } from '@/app/org/routes'
import { Avatar } from '@/app/ui-kit/avatar'
import { cx, reducedMotion } from '@/app/ui-kit/cx'
import { Folder } from './composer'
import { SUPPORT, type Msg, type Para, type Ticket } from './support.data'

/** Who a reply goes to: the last support person in the thread. */
const replyTo = (t: Ticket) => {
  const m = [...t.msgs].reverse().find((x) => x.who !== 'sys' && x.who !== t.by && 'body' in x)
  if (t.msgs.some((x) => x.who === 'Tunde Adeyemi')) return 'Tunde'
  return m ? m.who.split(' ')[0]! : t.key ? 'support' : 'Lena'
}

export type Tab = 'open' | 'closed'

function Body({ body }: { body: Para[] }) {
  return (
    <>
      {body.map((para, i) => (
        <p key={i}>{para.map((s, j) => (typeof s === 'string' ? s : 'br' in s ? <br key={j} /> : <code key={j}>{s.code}</code>))}</p>
      ))}
    </>
  )
}

export function Message({ m }: { m: Msg }) {
  if ('text' in m)
    return (
      <div className="msg sys">
        <span className="dotx">
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
            <circle cx="8" cy="8" r="5" />
          </svg>
        </span>
        <span className="ln">
          {m.text} · {m.at}
        </span>
      </div>
    )
  const sup = SUPPORT[m.who]
  return (
    <div className={cx('msg', sup && 'sup')}>
      {sup ? (
        <span className="av sup" style={sup.bg ? { background: sup.bg } : undefined}>
          {sup.ini}
        </span>
      ) : (
        <Avatar name={m.who} />
      )}
      <div>
        <div className="mh">
          <b>{m.who}</b>
          {sup && (
            <span className="tag" style={{ height: 18, fontSize: 11 }}>
              Support
            </span>
          )}
          <small>{m.at}</small>
        </div>
        <div className="bd">
          <Body body={m.body} />
          {m.att && (
            <span className="att">
              <Folder size={12} />
              {m.att}
            </span>
          )}
        </div>
      </div>
    </div>
  )
}

function Thread({ t, onSolve, onReopen, onReply }: { t: Ticket | undefined; onSolve: () => void; onReopen: () => void; onReply: (text: string) => void }) {
  const [rep, setRep] = useState('')
  const [bad, setBad] = useState(false)
  const repRef = useRef<HTMLTextAreaElement>(null)
  const msgs = useRef<HTMLDivElement>(null)
  if (!t)
    return (
      <div className="zero">
        <svg width="44" height="44" viewBox="0 0 44 44" fill="none" aria-hidden>
          <rect x="6" y="9" width="32" height="22" rx="8" stroke="var(--line2)" strokeWidth="1.5" />
          <path d="M14 31l-3 6 9-6" stroke="var(--line2)" strokeWidth="1.5" strokeLinejoin="round" />
          <circle cx="16" cy="20" r="1.6" fill="var(--faint)" />
          <circle cx="22" cy="20" r="1.6" fill="var(--faint)" />
          <circle cx="28" cy="20" r="1.6" fill="var(--faint)" />
        </svg>
        <b>No tickets, which is how it should be</b>
        <p>When you open one, the conversation with Lena or whoever is on call lives here, next to the case file you sent.</p>
      </div>
    )
  const reply = () => {
    const v = rep.trim()
    if (!v) {
      setBad(true)
      repRef.current?.focus()
      return
    }
    onReply(v)
    setRep('')
    requestAnimationFrame(() => msgs.current?.lastElementChild?.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' }))
  }
  return (
    <>
      <div className="th">
        <div className="tx">
          <h3>{t.t}</h3>
          <p>
            <span className={'sv s' + t.sev} style={{ font: '500 11px var(--mono)', padding: '1px 6px', borderRadius: 6 }}>
              Sev {t.sev}
            </span>
            <span className="mono">{t.id}</span>·
            <span>
              opened by {t.by} {t.when}
            </span>
            {t.repo && (
              <>
                ·
                <code className="mono" style={{ fontSize: 12 }}>
                  {t.repo}
                </code>
              </>
            )}
          </p>
        </div>
        {t.open ? (
          <button type="button" className="btn sm" onClick={onSolve}>
            Mark solved
          </button>
        ) : (
          <button type="button" className="btn sm" onClick={onReopen}>
            Reopen
          </button>
        )}
      </div>
      <div className="msgs" ref={msgs}>
        {t.msgs.map((m, i) => (
          <Message key={i} m={m} />
        ))}
      </div>
      {t.open && (
        <div className="reply">
          <textarea
            ref={repRef}
            className={cx('inp', bad && 'bad')}
            rows={2}
            placeholder={`Reply to ${replyTo(t)}`}
            aria-label="Reply"
            value={rep}
            onChange={(e) => setRep(e.target.value)}
          />
          <div className="rr">
            <small>Replies go to the thread and by email. Attach a task with the picker above.</small>
            <button type="button" className="btn sm pri" onClick={reply}>
              Reply
            </button>
          </div>
        </div>
      )}
    </>
  )
}

export function Tickets({
  view,
  tickets,
  tab,
  cur,
  cardRef,
  threadRef,
  onTab,
  onPick,
  onSolve,
  onReopen,
  onReply,
  onRetry,
}: {
  view: 'filled' | 'loading' | 'error'
  tickets: Ticket[]
  tab: Tab
  cur: string | null
  cardRef: RefObject<HTMLDivElement | null>
  threadRef: RefObject<HTMLDivElement | null>
  onTab: (t: Tab) => void
  onPick: (id: string) => void
  onSolve: (id: string) => void
  onReopen: (id: string) => void
  onReply: (id: string, text: string) => void
  onRetry: () => void
}) {
  const open = tickets.filter((t) => t.open).length
  const closed = tickets.length - open
  const list = tickets.filter((t) => (tab === 'open' ? t.open : !t.open))
  const t = tickets.find((x) => x.id === cur)
  const sum = view === 'loading' ? 'Loading…' : view === 'error' ? 'Couldn’t load' : `${open} open · ${closed} closed`
  return (
    <div className="blk">
      <h2>
        Your tickets <small>{sum}</small>
      </h2>
      <div className="card" ref={cardRef}>
        {view === 'filled' && (
          <div className={cx('tk', !tickets.length && 'none')}>
            <div className="tlist">
              <div className="tabs seg" role="tablist">
                <button type="button" aria-pressed={tab === 'open'} onClick={() => onTab('open')}>
                  Open <span className="mono">{open}</span>
                </button>
                <button type="button" aria-pressed={tab === 'closed'} onClick={() => onTab('closed')}>
                  Closed <span className="mono">{closed}</span>
                </button>
              </div>
              <div className="rows" role="listbox" aria-label="Tickets">
                {list.length ? (
                  list.map((x) => (
                    <button key={x.id} type="button" className="trow" role="option" aria-selected={x.id === cur} onClick={() => onPick(x.id)}>
                      <span className={'sv s' + x.sev}>S{x.sev}</span>
                      <b>{x.t}</b>
                      <small>
                        <span className="mono">{x.id}</span>·<span>{x.by.split(' ')[0]}</span>·<span className={cx('st', x.st === 'Waiting on you' && 'you')}>{x.st}</span>
                      </small>
                    </button>
                  ))
                ) : (
                  <div className="empty">{tab === 'open' ? 'Nothing open.' : 'No closed tickets yet.'}</div>
                )}
              </div>
            </div>
            <div className="thread" ref={threadRef}>
              <Thread key={t?.id ?? 'none'} t={t} onSolve={() => t && onSolve(t.id)} onReopen={() => t && onReopen(t.id)} onReply={(v) => t && onReply(t.id, v)} />
            </div>
          </div>
        )}
        {view === 'loading' && (
          <div className="tkload">
            <div style={{ padding: 14, display: 'grid', gap: 10, alignContent: 'start', borderRight: '1px solid var(--line)' }}>
              <div className="sk" style={{ height: 54 }} />
              <div className="sk" style={{ height: 54 }} />
              <div className="sk" style={{ height: 54 }} />
            </div>
            <div style={{ padding: 18, display: 'grid', gap: 14, alignContent: 'start' }}>
              <div className="sk" style={{ height: 22, width: '60%' }} />
              <div className="sk" style={{ height: 80 }} />
              <div className="sk" style={{ height: 120 }} />
            </div>
          </div>
        )}
        {view === 'error' && <TicketsError onRetry={onRetry} />}
      </div>
    </div>
  )
}

function TicketsError({ onRetry }: { onRetry: () => void }) {
  const [retrying, setRetrying] = useState(false)
  return (
    <div style={{ padding: 16 }}>
      <div className="errbox">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
          <path d="M8 2l6.5 11.5h-13z" />
          <path d="M8 6.5v3M8 11.6v.1" />
        </svg>
        <span>
          We couldn't load your tickets. Anything you send above still reaches support, and replies still come by email. For a Sev 1, the on-call line is on the{' '}
          <Link to={route('/status')} style={{ textDecoration: 'underline' }}>
            status page
          </Link>
          .
        </span>
        <span className="sp" />
        <button
          type="button"
          className="btn sm"
          onClick={() => {
            setRetrying(true)
            onRetry()
          }}
        >
          {retrying ? (
            <>
              <span className="spin" />
              Loading
            </>
          ) : (
            'Try again'
          )}
        </button>
      </div>
    </div>
  )
}
