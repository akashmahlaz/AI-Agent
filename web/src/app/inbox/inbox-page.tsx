import '@/app/board/team-base'
import './inbox.css'
// The inbox (design: inbox.html): everything waiting on you in the team
// workspace, agents' questions first. The open item shows its context and
// answers; an answer turns the item into a "done" row with Undo, the agent
// goes back to work and the next item opens. Keyboard: J K, 1 2, R, S, O, Z, ?.
// Preview states (the ⋯ menu): Waiting items, Loading, All caught up,
// Answer fails to send, Inbox can't load. Sample data until the server has
// an inbox; nothing is sent anywhere.
import { Link, useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { route } from '@/app/org/routes'
import { reducedMotion } from '@/app/ui-kit/cx'
import { usePreview } from '@/app/ui-kit/preview'
import { AG, PEOPLE, type AgentKey } from '@/app/board/board.data'
import { CloseIc, MenuButton, StateMenu, isTyping, useRichToast } from '@/app/board/team-base'
import { ITEMS, KINDS, SECTION, SHORTCUTS, SNOOZED, type Item, type Tab } from './inbox.data'
import { InboxItem, Mark, OkIc, type Form } from './item'

const STATES = [
  ['live', 'Waiting items'],
  ['loading', 'Loading'],
  ['empty', 'All caught up'],
  ['senderr', 'Answer fails to send'],
  ['error', 'Inbox can’t load'],
] as const
type Mode = 'live' | 'loading' | 'empty' | 'error'

const ALL = ITEMS.map((i) => i.id)
const byId = (id: string) => ITEMS.find((i) => i.id === id)!
const WS = 'Kirana Labs'

/** An answered item: what was said, and when. */
type Done = { id: string; said: string; at: string }
/** The row an answered item leaves in the list for a few seconds. */
type Flash = { said: string; back?: AgentKey; gone?: boolean }

const InboxIc = () => (
  <svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
    <path d="M2 9.5l1.8-5.2c.2-.5.6-.8 1.1-.8h6.2c.5 0 .9.3 1.1.8L14 9.5v3a1 1 0 01-1 1H3a1 1 0 01-1-1z" />
    <path d="M2 9.5h3.5l1 1.5h3l1-1.5H14" />
  </svg>
)

export function InboxPage() {
  const [state, setState] = usePreview(STATES)
  const [pick, setPick] = useState(0)
  const [mode, setMode] = useState<Mode>('loading')
  const [open, setOpen] = useState<string[]>(ALL)
  const [done, setDone] = useState<Done[]>([])
  const [tab, setTab] = useState<Tab>('all')
  const [cur, setCur] = useState<string | undefined>('upi')
  const [flash, setFlash] = useState<Record<string, Flash>>({})
  const [forms, setForms] = useState<Record<string, Form | undefined>>({})
  const [failed, setFailed] = useState<Record<string, boolean>>({})
  const [retrying, setRetrying] = useState(false)
  const failNext = useRef(false)
  const t0 = useRef(Date.now())
  const [toastNode, toast] = useRichToast()
  const navigate = useNavigate()
  const keysRef = useRef<HTMLDialogElement>(null)
  const itemEls = useRef(new Map<string, HTMLElement>())
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  const later = useCallback((fn: () => void, ms: number) => void timers.current.push(setTimeout(fn, ms)), [])
  useEffect(() => () => timers.current.forEach(clearTimeout), [])

  // The queue of faces lags the list by a moment, so an answered face can
  // float away before the strip redraws.
  const [qOpen, setQOpen] = useState<string[]>(ALL)
  useEffect(() => {
    const t = setTimeout(() => setQOpen(open), reducedMotion() ? 0 : 320)
    return () => clearTimeout(t)
  }, [open])

  // Focus (and scroll to) an item after it renders.
  const focusReq = useRef<{ id: string; scroll: boolean } | null>(null)
  const [focusTick, setFocusTick] = useState(0)
  const focusItem = useCallback((id: string | undefined, scroll = true) => {
    if (!id) return
    setCur(id)
    focusReq.current = { id, scroll }
    setFocusTick((n) => n + 1)
  }, [])
  useEffect(() => {
    const f = focusReq.current
    if (!f) return
    focusReq.current = null
    const el = itemEls.current.get(f.id)
    if (!el) return
    el.focus({ preventScroll: true })
    if (f.scroll) el.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' })
  }, [focusTick])

  /** Redraw from scratch, as the design's render() does: answered rows, open boxes and errors go. */
  const fresh = useCallback(() => {
    setFlash({})
    setForms({})
    setFailed({})
  }, [])

  // A state picked from the ⋯ menu (or the first visit).
  useEffect(() => {
    timers.current.forEach(clearTimeout)
    timers.current = []
    failNext.current = false
    setTab('all')
    setOpen(ALL)
    setQOpen(ALL)
    setDone([])
    setCur('upi')
    setRetrying(false)
    fresh()
    t0.current = Date.now()
    // The first visit shows the skeleton for a moment, as does "Loading".
    if (state === 'loading' || (state === 'live' && pick === 0)) {
      setMode('loading')
      later(() => {
        setMode('live')
        focusItem('upi', false)
      }, 1600)
      return
    }
    if (state === 'empty') {
      setOpen([])
      setQOpen([])
      return setMode('empty')
    }
    if (state === 'error') {
      setOpen([])
      setQOpen([])
      return setMode('error')
    }
    setMode('live')
    if (state === 'senderr') {
      failNext.current = true
      toast('Pick an answer on the first item to see a failed send')
      return
    }
    focusItem('upi', false)
  }, [state, pick, fresh, later, focusItem, toast])

  const visible = (o = open, t = tab) => o.filter((id) => t === 'all' || byId(id).kind === t)

  const resolve = (id: string, said: string) => {
    const i = byId(id)
    if (!open.includes(id)) return
    if (failNext.current) {
      failNext.current = false
      setFailed((f) => ({ ...f, [id]: true }))
      return
    }
    const ids = visible()
    const k = ids.indexOf(id)
    const next = ids[k + 1] ?? ids[k - 1]
    setFlash((f) => ({ ...f, [id]: { said, back: i.kind === 'agent' ? i.a : undefined } }))
    setForms((f) => ({ ...f, [id]: undefined }))
    const left = open.filter((x) => x !== id)
    setOpen(left)
    setDone((d) => [...d, { id, said, at: new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) }])
    setCur(next)
    if (next) focusItem(next)
    later(
      () => {
        setFlash((f) => (f[id] ? { ...f, [id]: { ...f[id], gone: true } } : f))
        later(() => {
          setFlash((f) => {
            const { [id]: _, ...rest } = f
            return rest
          })
        }, 460)
      },
      reducedMotion() ? 2500 : 5200,
    )
  }

  const undo = (id: string) => {
    if (!done.some((d) => d.id === id)) return
    setDone((d) => d.filter((x) => x.id !== id))
    setOpen((o) => ALL.filter((x) => o.includes(x) || x === id))
    fresh()
    focusItem(id)
    toast('Brought back. Nothing was sent.')
  }

  const doAct = (id: string, n: number) => {
    const i = byId(id)
    const a = i.acts[n]
    if (!a) return
    if (a.to) return void navigate({ to: route(a.to) })
    if (a.ask === 'reason') return setForms((f) => ({ ...f, [id]: { kind: 'reply', n, value: '', bad: false } }))
    if (a.ask === 'pass') return setForms((f) => ({ ...f, [id]: { kind: 'pass', who: 'chen' } }))
    resolve(id, i.kind === 'agent' ? `You answered: ${a.say}` : a.say!)
  }
  const openReply = (id: string) => setForms((f) => ({ ...f, [id]: { kind: 'reply', value: '', bad: false } }))
  const send = (id: string) => {
    const f = forms[id]
    if (f?.kind !== 'reply') return
    const v = f.value.trim()
    if (f.n != null) return resolve(id, byId(id).acts[f.n]!.say + (v ? '' : ' (no reason given)'))
    if (!v) return setForms((x) => ({ ...x, [id]: { ...f, bad: true, value: '' } }))
    resolve(id, `You replied: “${v}”`)
  }
  const passOn = (id: string) => {
    const f = forms[id]
    if (f?.kind !== 'pass') return
    resolve(id, `Passed to ${PEOPLE[f.who]!.name}. It’s in their inbox now`)
  }

  const showTab = (t: Tab) => {
    setTab(t)
    fresh()
    const ids = visible(open, t)
    const c = cur && ids.includes(cur) ? cur : ids[0]
    if (c) focusItem(c, false)
  }

  // Keyboard shortcuts.
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {})
  keyRef.current = (e: KeyboardEvent) => {
    if (isTyping(e) || e.metaKey || e.ctrlKey || e.altKey || keysRef.current?.open || mode !== 'live') return
    const k = e.key.toLowerCase()
    const ids = visible()
    const move = (d: number) => focusItem(ids[Math.max(0, Math.min(ids.length - 1, ids.indexOf(cur!) + d))])
    if (k === 'j' || e.key === 'ArrowDown') {
      e.preventDefault()
      move(1)
    } else if (k === 'k' || e.key === 'ArrowUp') {
      e.preventDefault()
      move(-1)
    } else if ((k === '1' || k === '2') && cur && open.includes(cur)) {
      e.preventDefault()
      doAct(cur, +k - 1)
    } else if (k === 'r' && cur && open.includes(cur) && byId(cur).reply) {
      e.preventDefault()
      openReply(cur)
    } else if (k === 's' && cur && open.includes(cur) && itemEls.current.has(cur)) resolve(cur, SNOOZED)
    else if (k === 'o' && cur) void navigate({ to: route(byId(cur).open.to) })
    else if (k === 'z' && done.length) undo(done[done.length - 1]!.id)
    else if (e.key === '?') keysRef.current?.showModal()
  }
  useEffect(() => {
    const h = (e: KeyboardEvent) => keyRef.current(e)
    document.addEventListener('keydown', h)
    return () => document.removeEventListener('keydown', h)
  }, [])

  const retry = () => {
    setRetrying(true)
    later(() => {
      setRetrying(false)
      setOpen(ALL)
      setQOpen(ALL)
      setMode('live')
      focusItem('upi', false)
    }, 900)
  }

  // What the list shows.
  const live = mode === 'live' || mode === 'empty'
  const flashing = Object.keys(flash)
  const rows = ITEMS.filter((i) => (open.includes(i.id) || flash[i.id]) && (tab === 'all' || i.kind === tab))
  const sub =
    mode === 'loading' || mode === 'error' ? `Everything waiting on you in ${WS}` : open.length ? `${open.length} waiting on you · ${WS}` : `All caught up · ${WS}`

  let body: ReactNode
  if (mode === 'loading') {
    body = (
      <div className="list" role="list">
        {Array.from({ length: 5 }, (_, k) => (
          <div key={k} className="skel skrow" style={{ borderRadius: 14 }} />
        ))}
      </div>
    )
  } else if (mode === 'error') {
    body = (
      <StateBox
        h="Your inbox didn’t load"
        p={`We couldn’t reach ${WS} just now. Agents keep working, and nothing waiting on you is lost.`}
        red
        acts={
          <button type="button" className="btn pri" onClick={retry}>
            {retrying ? 'Trying…' : 'Try again'}
          </button>
        }
      />
    )
  } else if (tab === 'done') {
    body = done.length ? (
      <div className="list" role="list">
        <div className="sec">
          Answered today<span>{done.length}</span>
        </div>
        {done
          .slice()
          .reverse()
          .map((d) => (
            <div key={d.id} className="done" style={{ borderStyle: 'solid', background: 'var(--card)' }}>
              <OkIc />
              <span>
                <b style={{ fontWeight: 500 }}>{d.said}</b>
                <br />
                <small style={{ color: 'var(--faint)' }}>
                  {byId(d.id).task} · {d.at}
                </small>
              </span>
              <button type="button" className="undo" onClick={() => undo(d.id)}>
                Undo
              </button>
            </div>
          ))}
      </div>
    ) : (
      <StateBox h="Nothing answered yet" p="What you answer here shows up in this list, with the choice you made. You can undo from here." />
    )
  } else if (!open.length && !flashing.length) {
    body = <CaughtUp sample={mode === 'empty'} done={done} t0={t0.current} />
  } else if (!rows.length) {
    body = (
      <StateBox
        h="Nothing here"
        p={`No ${KINDS.find((k) => k[0] === tab)![1].toLowerCase()} waiting on you right now.`}
        acts={
          <button type="button" className="btn" onClick={() => showTab('all')}>
            Show everything
          </button>
        }
      />
    )
  } else {
    let last = ''
    body = (
      <div className="list" role="list">
        {rows.map((i) => {
          const head =
            tab === 'all' && i.kind !== last ? (
              <div className={'sec' + (open.some((id) => byId(id).kind === i.kind) ? '' : ' hidden')}>
                {SECTION[i.kind]}
                <span>{open.filter((id) => byId(id).kind === i.kind).length}</span>
              </div>
            ) : null
          last = i.kind
          const f = flash[i.id]
          return (
            <Row key={i.id} head={head}>
              {f ? (
                <div className={'done' + (f.gone ? ' gone' : '')} role="status">
                  <OkIc />
                  <span>{f.said}</span>
                  {f.back && (
                    <span className="back">
                      <span className={'ag ' + AG[f.back].tone}>{f.back}</span>
                      {AG[f.back].name} is back at work
                    </span>
                  )}
                  <button type="button" className="undo" onClick={() => undo(i.id)}>
                    Undo
                  </button>
                </div>
              ) : (
                <InboxItem
                  ref={(el) => {
                    if (el) itemEls.current.set(i.id, el)
                    else itemEls.current.delete(i.id)
                  }}
                  i={i}
                  on={cur === i.id}
                  form={forms[i.id]}
                  failed={!!failed[i.id]}
                  onFocusMe={() => focusItem(i.id, false)}
                  onAct={(n) => doAct(i.id, n)}
                  onReply={() => openReply(i.id)}
                  onSnooze={() => resolve(i.id, SNOOZED)}
                  onForm={(v) => setForms((x) => ({ ...x, [i.id]: v }))}
                  onSend={() => send(i.id)}
                  onPass={() => passOn(i.id)}
                />
              )}
            </Row>
          )
        })}
      </div>
    )
  }

  return (
    <div className="kit kpage tbase pg-inbox">
      <div className="top">
        <MenuButton />
        <div className="title">
          <b>Inbox</b>
          <small>{sub}</small>
        </div>
        <button type="button" className="btn ghost sm keysbtn" aria-haspopup="dialog" onClick={() => keysRef.current?.showModal()}>
          <span className="kbd">?</span>
          <span className="kl">Shortcuts</span>
        </button>
        <StateMenu
          states={STATES}
          onPick={(k) => {
            setState(k)
            setPick((n) => n + 1)
          }}
        />
      </div>
      <div className="ibar">
        <div className="tabs" role="tablist" aria-label="Show">
          {mode !== 'loading' &&
            KINDS.map(([k, l]) => {
              const n = k === 'all' ? open.length : k === 'done' ? done.length : open.filter((id) => byId(id).kind === k).length
              return (
                <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => showTab(k)}>
                  {l}
                  <span className="n">{n || ''}</span>
                </button>
              )
            })}
        </div>
      </div>
      <div className="scroll">
        <div className="iwrap">
          <Waiting mode={mode} ids={qOpen} gone={qOpen.filter((id) => !open.includes(id))} live={live} />
          {body}
        </div>
      </div>
      <dialog className="keys" ref={keysRef} aria-labelledby="inbox-keys-t">
        <div className="dlg">
          <div className="kdh">
            <h3 id="inbox-keys-t">Keyboard shortcuts</h3>
            <button type="button" className="iconbtn" aria-label="Close" onClick={() => keysRef.current?.close()}>
              <CloseIc />
            </button>
          </div>
          <dl className="keylist">
            {SHORTCUTS.map(([keys, what]) => (
              <div key={what}>
                <dt>
                  {keys.map((k) => (
                    <span key={k} className="kbd">
                      {k}
                    </span>
                  ))}
                </dt>
                <dd>{what}</dd>
              </div>
            ))}
          </dl>
        </div>
      </dialog>
      {toastNode}
    </div>
  )
}

const Row = ({ head, children }: { head: ReactNode; children: ReactNode }) => (
  <>
    {head}
    {children}
  </>
)

/** The "who is waiting on you" strip: the faces of what waits, and how long the agents have been paused. */
function Waiting({ mode, ids, gone, live }: { mode: Mode; ids: string[]; gone: string[]; live: boolean }) {
  if (mode === 'loading')
    return (
      <section className="waiting" aria-live="polite">
        <div className="skel" style={{ width: 90, height: 30, borderRadius: 15 }} />
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div className="skel" style={{ width: '40%', height: 14 }} />
          <div className="skel" style={{ width: '75%', height: 12 }} />
        </div>
      </section>
    )
  if (!live || !ids.length) return <section className="waiting hidden" aria-live="polite" />
  const items = ids.map(byId)
  const agents = items.filter((i) => i.kind === 'agent')
  const longest = Math.max(0, ...agents.map((i) => i.wait ?? 0))
  const line = agents.length
    ? `${agents.length === 1 ? '1 agent is' : agents.length + ' agents are'} paused until you answer. The longest has waited ${longest} minutes. Everything else keeps running.`
    : 'No agent is waiting on you. What’s left are reviews, approvals and alerts.'
  return (
    <section className="waiting" aria-live="polite">
      <div className="queue" aria-hidden="true">
        {items.slice(0, 6).map((i: Item) => (
          <Mark key={i.id} i={i} cls="q" go={gone.includes(i.id)} />
        ))}
        {ids.length > 6 && <span className="q more">+{ids.length - 6}</span>}
      </div>
      <div className="txt">
        <b>
          {ids.length} {ids.length === 1 ? 'thing is' : 'things are'} waiting on you
        </b>
        <small>{line}</small>
      </div>
    </section>
  )
}

function StateBox({ h, p, acts, red }: { h: string; p: string; acts?: ReactNode; red?: boolean }) {
  return (
    <div className="statebox glow">
      <span className="ic" style={red ? { color: 'var(--del)' } : undefined}>
        <InboxIc />
      </span>
      <h2>{h}</h2>
      <p>{p}</p>
      {acts && (
        <div className="acts" style={{ display: 'flex' }}>
          {acts}
        </div>
      )}
    </div>
  )
}

/** All caught up: a sunrise, and what answering took. */
function CaughtUp({ sample, done, t0 }: { sample: boolean; done: Done[]; t0: number }) {
  const secs = Math.max(1, Math.round((Date.now() - t0) / 1000))
  const dur = secs > 59 ? `${Math.floor(secs / 60)}m ${secs % 60}s` : `${secs}s`
  const resumed = done.filter((d) => byId(d.id).kind === 'agent').length
  return (
    <div className="statebox glow caught">
      <div className="sun" aria-hidden="true" />
      <h2>All caught up</h2>
      <p>
        {sample
          ? 'Nothing is waiting on you. When an agent has a question, a teammate asks for a review or someone needs an approval, it lands here.'
          : 'Nothing else is waiting on you. The agents will bring the next thing here.'}
      </p>
      <div className="stats">
        <div className="stat">
          <b>{sample ? 6 : done.length}</b>
          <small>{sample ? 'answered today' : 'answered just now'}</small>
        </div>
        <div className="stat">
          <b>{sample ? 3 : resumed}</b>
          <small>agents back at work</small>
        </div>
        <div className="stat">
          <b>{sample ? '4m 10s' : dur}</b>
          <small>of your time</small>
        </div>
      </div>
      <div className="acts" style={{ display: 'flex' }}>
        <Link className="btn" to={route('/board')}>
          Open the board
        </Link>
        <Link className="btn pri" to={route('/chat')}>
          Start a task
        </Link>
      </div>
    </div>
  )
}
