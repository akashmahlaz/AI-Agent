import '@/app/ui-kit/kit.css'
import './support.css'
// Support (design: support.html): open a ticket that brings its own case
// file (the task's timeline, sandbox and last output, secrets sealed), see
// who will reply by when, and keep the conversation with your support
// engineer next to it.
// Four preview states: Filled, Loading, No tickets and Error (the last
// three change only the tickets card, as in the design). Filled is the live
// workspace: tickets go to support by email and their replies come back
// here; the other states draw the sample.
import { Link } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { route } from '@/app/org/routes'
import { reducedMotion } from '@/app/ui-kit/cx'
import { DESIGN_TOOLS, PreviewBar, usePreview } from '@/app/ui-kit/preview'
import { useToast } from '@/app/ui-kit/toast'
import { useWorkspaceId } from '@/app/org/workspace'
import { AdminTop, useAdminScroller } from '../shell'
import { applyLive, applySample, supportApi, toTicket, useLiveSupport, type ApiTicket } from './support.api'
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
  const [tickets, setTickets] = useState<Ticket[]>(DESIGN_TOOLS ? freshTickets : [])
  const [tab, setTab] = useState<Tab>('open')
  const [cur, setCur] = useState<string | null>('T-2041')
  const [toastNode, toast] = useToast()
  const scroller = useAdminScroller()
  const card = useRef<HTMLDivElement>(null)
  const thread = useRef<HTMLDivElement>(null)
  const retryTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(retryTimer.current), [])
  const wsId = useWorkspaceId()
  const isLive = state === 'filled' && !!wsId
  const q = useLiveSupport(wsId, isLive)
  const live = isLive ? q.data : undefined
  const [drawn, setDrawn] = useState(0)
  const fail = useCallback((e: unknown) => toast(e instanceof Error ? e.message : 'That didn’t go through. Try again.'), [toast])
  /** Put a ticket the server sent back in the list. */
  const put = useCallback((t: ApiTicket) => setTickets((ts) => (ts.some((x) => x.key === t.id) ? ts.map((x) => (x.key === t.id ? toTicket(t, x) : x)) : [toTicket(t), ...ts])), [])
  // The thread loads when a live ticket is picked.
  const loadThread = useCallback(
    (id: string | null, ts: Ticket[]) => {
      const t = ts.find((x) => x.id === id)
      if (!wsId || !t?.key) return
      supportApi.ticket(wsId, t.key).then(put, () => {})
    },
    [wsId, put],
  )

  // The live workspace's tickets fill the page.
  useEffect(() => {
    if (!isLive) return
    if (q.isError) return setView('error')
    if (!live) return setView('loading')
    const ts = applyLive(live)
    setTickets(ts)
    const first = ts.find((t) => t.open) ?? null
    setCur(first?.id ?? null)
    setTab('open')
    setView('filled')
    setDrawn((n) => n + 1)
    const want = new URLSearchParams(location.search).get('ticket')
    const pickId = (want && ts.find((t) => t.id === want)?.id) || first?.id || null
    if (pickId) {
      setCur(pickId)
      loadThread(pickId, ts)
    }
  }, [isLive, live, q.isError, loadThread])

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
    // Outside development the page waits for the live workspace; it never draws the sample.
    if (isLive || !DESIGN_TOOLS) return
    applySample()
    if (state === 'filled' && !loaded.current) {
      loaded.current = true
      show('loading')
      const t = setTimeout(() => show('filled'), 600)
      return () => clearTimeout(t)
    }
    show(state)
  }, [state, show, isLive])

  const change = (id: string, f: (t: Ticket) => Ticket) => setTickets((ts) => ts.map((t) => (t.id === id ? f(t) : t)))

  const pickTab = (t: Tab) => {
    setTab(t)
    const id = tickets.find((x) => (t === 'open' ? x.open : !x.open))?.id ?? null
    setCur(id)
    if (live) loadThread(id, tickets)
  }
  const pick = (id: string) => {
    setCur(id)
    if (live) loadThread(id, tickets)
    if ((scroller?.clientWidth ?? 9999) < 900) requestAnimationFrame(() => thread.current?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' }))
  }
  const keyOf = (id: string) => tickets.find((t) => t.id === id)?.key
  const solve = (id: string) => {
    const key = keyOf(id)
    if (live && wsId && key) {
      supportApi.solve(wsId, key).then((t) => {
        put(t)
        setTab('closed')
        toast(`${id} marked solved. Reopen it any time in the next 30 days.`)
      }, fail)
      return
    }
    change(id, (t) => ({ ...t, open: false, st: 'Solved', msgs: [...t.msgs, sysMsg('Marked solved by Akashdeep')] }))
    setTab('closed')
    toast(`${id} marked solved. Reopen it any time in the next 30 days.`)
  }
  const reopen = (id: string) => {
    const key = keyOf(id)
    if (live && wsId && key) {
      supportApi.reopen(wsId, key).then((t) => {
        put(t)
        setTab('open')
      }, fail)
      return
    }
    change(id, (t) => ({ ...t, open: true, st: 'Waiting on us', msgs: [...t.msgs, sysMsg('Reopened by Akashdeep')] }))
    setTab('open')
  }
  const reply = (id: string, text: string) => {
    const key = keyOf(id)
    if (live && wsId && key) return void supportApi.reply(wsId, key, text).then(put, fail)
    sampleReply(id, text)
  }
  const sampleReply = (id: string, text: string) =>
    change(id, (t) => ({ ...t, st: 'Waiting on us', msgs: [...t.msgs, { who: 'Akashdeep', at: 'now', body: [text.split('\n').flatMap((l, i) => (i ? [{ br: true } as const, l] : [l]))] }] }))

  const send = (s: Sent): void | Promise<void> => {
    const p = PROMISES[s.sev]
    if (live && wsId)
      return supportApi.open(wsId, { sev: s.sev, subject: s.subject, body: s.body, task: s.task ?? null, repo: s.repo || null, items: s.keep ?? [] }).then(
        (t) => {
          put(t)
          setTab('open')
          setCur(t.number)
          setView('filled')
          requestAnimationFrame(() => card.current?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' }))
          toast(`${t.number} sent. ${p.t.split(' will')[0]} has it${s.items ? ', with the case file' : ''}.`)
        },
        (e: unknown) => {
          fail(e)
          throw e
        },
      )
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
          <Composer
            key={live ? 'live' + drawn : 'sample'}
            sev={sev}
            onSev={setSev}
            onSend={send}
            live={live && wsId ? { load: async (aff, repo) => (drawn ? supportApi.caseFile(wsId, aff, repo) : null), copies: 'Copies go to you, and to the task’s group lead if it has one.' } : undefined}
          />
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
              if (isLive) return void q.refetch()
              retryTimer.current = setTimeout(() => setState('filled'), 800)
            }}
          />
        </div>
        <Aside
          sev={sev}
          live={
            live
              ? {
                  engineer: live.engineer,
                  oncall: live.oncall,
                  hours: `Mon to Fri, ${String(live.hours.open).padStart(2, '0')}:00 to ${live.hours.close}:00 (UTC${live.hours.utcOffsetMinutes >= 0 ? '+' : '−'}${Math.floor(Math.abs(live.hours.utcOffsetMinutes) / 60)}${Math.abs(live.hours.utcOffsetMinutes) % 60 ? ':' + String(Math.abs(live.hours.utcOffsetMinutes) % 60).padStart(2, '0') : ''})`,
                  record: live.record.answered ? `Your last 90 days: ${live.record.onTime} of ${live.record.answered} first replies on time.` : 'No tickets in the last 90 days.',
                }
              : undefined
          }
        />
      </div>

      <PreviewBar states={STATES} value={state} onChange={setState} />
      {toastNode}
    </div>
  )
}
