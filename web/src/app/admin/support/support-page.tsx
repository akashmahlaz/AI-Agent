import '@/app/ui-kit/kit.css'
import './support.css'
// Support (design: support.html): open a ticket that brings its own case
// file (the task's timeline, sandbox and last output, secrets sealed), see
// who will reply by when, and keep the conversation with your support
// engineer next to it.
// Four preview states: Filled, Loading, No tickets and Error (the last
// three change only the tickets card, as in the design). Sample data until
// the server has support tickets; nothing is sent anywhere.
import { Link } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { route } from '@/app/org/routes'
import { reducedMotion } from '@/app/ui-kit/cx'
import { PreviewBar, usePreview } from '@/app/ui-kit/preview'
import { useToast } from '@/app/ui-kit/toast'
import { AdminTop, useAdminScroller } from '../shell'
import { Aside } from './aside'
import { Composer, type Sent } from './composer'
import { freshTickets, PROMISES, type Msg, type Sev, type Ticket } from './support.data'
import { Tickets, type Tab } from './tickets'

const STATES = [
  ['filled', 'Filled'],
  ['loading', 'Loading'],
  ['empty', 'No tickets'],
  ['error', 'Error'],
] as const
type View = (typeof STATES)[number][0]

const sysMsg = (text: string): Msg => ({ who: 'sys', at: 'now', text })

export function SupportPage() {
  const [state, setState] = usePreview(STATES)
  // What is drawn. The first time Filled opens it shows Loading for a moment.
  const [view, setView] = useState<View>(state === 'filled' ? 'loading' : state)
  const loaded = useRef(false)
  const [sev, setSev] = useState<Sev>('2')
  const [tickets, setTickets] = useState<Ticket[]>(freshTickets)
  const [tab, setTab] = useState<Tab>('open')
  const [cur, setCur] = useState<string | null>('T-2041')
  const [toastNode, toast] = useToast()
  const scroller = useAdminScroller()
  const card = useRef<HTMLDivElement>(null)
  const thread = useRef<HTMLDivElement>(null)
  const retryTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(retryTimer.current), [])

  // Draw a state, as the design's setState does.
  const show = useCallback((v: View) => {
    setView(v)
    setTab('open')
    if (v === 'filled') {
      setTickets(freshTickets())
      setCur('T-2041')
    }
    if (v === 'empty') {
      setTickets([])
      setCur(null)
    }
  }, [])

  useEffect(() => {
    if (state === 'filled' && !loaded.current) {
      loaded.current = true
      show('loading')
      const t = setTimeout(() => show('filled'), 600)
      return () => clearTimeout(t)
    }
    show(state)
  }, [state, show])

  const change = (id: string, f: (t: Ticket) => Ticket) => setTickets((ts) => ts.map((t) => (t.id === id ? f(t) : t)))

  const pickTab = (t: Tab) => {
    setTab(t)
    setCur(tickets.find((x) => (t === 'open' ? x.open : !x.open))?.id ?? null)
  }
  const pick = (id: string) => {
    setCur(id)
    if ((scroller?.clientWidth ?? 9999) < 900) requestAnimationFrame(() => thread.current?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' }))
  }
  const solve = (id: string) => {
    change(id, (t) => ({ ...t, open: false, st: 'Solved', msgs: [...t.msgs, sysMsg('Marked solved by Akashdeep')] }))
    setTab('closed')
    toast(`${id} marked solved. Reopen it any time in the next 30 days.`)
  }
  const reopen = (id: string) => {
    change(id, (t) => ({ ...t, open: true, st: 'Waiting on us', msgs: [...t.msgs, sysMsg('Reopened by Akashdeep')] }))
    setTab('open')
  }
  const reply = (id: string, text: string) =>
    change(id, (t) => ({ ...t, st: 'Waiting on us', msgs: [...t.msgs, { who: 'Akashdeep', at: 'now', body: [text.split('\n').flatMap((l, i) => (i ? [{ br: true } as const, l] : [l]))] }] }))

  const send = (s: Sent) => {
    const p = PROMISES[s.sev]
    const id = 'T-2042'
    const t: Ticket = {
      id,
      sev: s.sev,
      t: s.subject,
      by: 'Akashdeep',
      when: 'just now',
      st: 'Waiting on us',
      open: true,
      repo: s.repo,
      msgs: [
        { who: 'Akashdeep', at: 'now', body: [[s.body || s.subject]], att: s.items ? `case-file · ${s.items} items` : '' },
        sysMsg(`Sev ${s.sev} · ${p.t.replace('will reply', 'replies')}`),
      ],
    }
    setTickets((ts) => [t, ...ts])
    setTab('open')
    setCur(id)
    setView('filled')
    requestAnimationFrame(() => card.current?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' }))
    toast(`${id} sent. ${p.t.split(' will')[0]} has it, with the case file.`)
  }

  return (
    <div className="wrap pg-support">
      <AdminTop>
        <Link className="btn" to={route('/status')}>
          <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--add)' }} />
          <span className="lw">All systems normal</span>
          <span className="ls">Status</span>
        </Link>
      </AdminTop>
      <div className="phead">
        <div className="tx">
          <h1>A person, with the whole story</h1>
          <p>Point at the task or repository that went wrong and it comes with your ticket: the timeline, the sandbox, the last lines of output, with secrets sealed. Nobody asks you to explain it twice.</p>
        </div>
      </div>

      <div className="sgrid">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 22, minWidth: 0 }}>
          <Composer sev={sev} onSev={setSev} onSend={send} />
          <Tickets
            view={view === 'empty' ? 'filled' : view}
            tickets={tickets}
            tab={tab}
            cur={cur}
            cardRef={card}
            threadRef={thread}
            onTab={pickTab}
            onPick={pick}
            onSolve={solve}
            onReopen={reopen}
            onReply={reply}
            onRetry={() => {
              retryTimer.current = setTimeout(() => setState('filled'), 800)
            }}
          />
        </div>
        <Aside sev={sev} />
      </div>

      <PreviewBar states={STATES} value={state} onChange={setState} />
      {toastNode}
    </div>
  )
}
