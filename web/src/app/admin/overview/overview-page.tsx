import './overview.css'
// The admin console's overview (design: org.html): the workspace at a
// glance, the live sandbox board, what needs an admin, recent activity and
// links into the other admin pages. Four preview states: Filled, Loading,
// New workspace and Error. Filled is the live workspace for what the server
// knows today (its name, seats, invites and audit events); the live board,
// hours, spend and the other warnings are still the design's sample.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { DESIGN_TOOLS, PreviewBar, usePreview } from '@/app/ui-kit/preview'
import { useToast } from '@/app/ui-kit/toast'
import { GROUPS, MEMBERS, WORKSPACE, money } from '@/app/org/data'
import { route } from '@/app/org/routes'
import { ago, describe, overviewQuery, wsApi, type ApiEvent } from '@/app/org/api'
import { planLabel, useWorkspaceId, useWorkspaces } from '@/app/org/workspace'
import { AdminTop } from '../shell'
import { Events } from './events'
import { LiveBoard } from './live-board'
import { ALL_NEEDS, Needs, type NeedId } from './needs'
import { EVENTS, FIRST_EVENT, LINKS, type AuditEvent } from './overview.data'
import { Tiles, type TileCounts, type TileHours } from './tiles'
import { api } from '@/lib/api'
import type { ApiBilling } from '../billing/billing.api'
import { useLiveBoard, type Tick } from './use-live-board'
import { listen } from '@/lib/live'
import type { LaneGroup } from './live-board'

const STATES = [
  ['filled', 'Filled'],
  ['loading', 'Loading'],
  ['empty', 'New workspace'],
  ['error', 'Error'],
] as const
export type View = (typeof STATES)[number][0]

export function OverviewPage() {
  const [state, setState] = usePreview(STATES)
  // What is drawn: the design shows the loading skeleton for a moment the
  // first time Filled opens.
  const [view, setView] = useState<View>(state === 'filled' ? 'loading' : state)
  const loaded = useRef(false)
  // Bumped on every redraw, so "Needs you" starts over as the design's does.
  const [draw, setDraw] = useState(0)
  const [needs, setNeeds] = useState<NeedId[]>(ALL_NEEDS)
  const [needCount, setNeedCount] = useState('4')
  const [counts, setCounts] = useState<TileCounts>({ run: 17, ready: 9, bar: 0 })
  const board = useLiveBoard()
  const qc = useQueryClient()
  const wsId = useWorkspaceId()
  const live = state === 'filled' && !!wsId
  const oQ = useQuery({ ...overviewQuery(wsId ?? ''), enabled: live })
  const o = live ? oQ.data : undefined
  // The hours tile reads the billing summary: run time this month against the pool.
  const bQ = useQuery({ queryKey: ['billing-summary', wsId], queryFn: () => api<ApiBilling>(`/workspaces/${wsId}/billing`), enabled: live, refetchOnWindowFocus: false, staleTime: 60_000 })
  const hours: TileHours | undefined = live && bQ.data ? tileHours(bQ.data) : undefined
  const [toastNode, toast] = useToast()
  const { start, stop, say, load } = board
  // Live: the workspace's real tasks in their groups' lanes.
  const liveGroups: LaneGroup[] | undefined = o ? [...o.board.groups, { id: 'none', n: 'No group', c: '#9aa0ad', hours: 0 }] : undefined
  const [feedDown, setFeedDown] = useState(false)
  const pausedRef = useRef(board.paused)
  pausedRef.current = board.paused

  useEffect(() => {
    if (state === 'filled') {
      loaded.current = true
      if (live && oQ.isError) return setView('error')
      return setView(live && oQ.data ? 'filled' : 'loading')
    }
    setView(state)
  }, [state, live, oQ.isError, oQ.data])

  // Draw a state, as the design's setState does.
  useEffect(() => {
    stop()
    setDraw((d) => d + 1)
    if (view === 'loading') return setNeeds(ALL_NEEDS)
    if (view === 'empty') {
      setNeeds([])
      setCounts({ run: 0, ready: 0, bar: 0 })
      say(['Nothing running yet.'])
      return
    }
    setNeeds(ALL_NEEDS)
    if (view === 'error')
      return say([live ? (oQ.dataUpdatedAt ? `Last updated ${new Date(oQ.dataUpdatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.` : 'Not updated yet.') : 'Last updated 2 minutes ago.'])
    if (live) return
    start()
  }, [view, start, stop, say, live])

  // Live: draw the server's board whenever it's read again.
  useEffect(() => {
    if (view !== 'filled' || !o) return
    load(o.board.tasks, [...o.board.groups.map((g) => g.id), 'none'], board.tasks.length ? undefined : `Watching every sandbox in ${o.workspace.name}.`)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, o, load])

  // Live: the workspace's channel says what happened; the board is read again.
  useEffect(() => {
    if (!live || !wsId) return
    const name = (id: unknown) => board.tasks.find((k) => k.uid === id)?.t
    const stopListen = listen(wsId, (e) => {
      if (e.type === 'lost') {
        setFeedDown(true)
        return say([`Last updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`])
      }
      if (e.type === 'open') return setFeedDown(false)
      if (!e.type.startsWith('task.') && e.type !== 'resync') return
      const t = name(e.data?.id)
      const st = e.data?.state
      const msg: Tick | null =
        st === 'ready_for_review' ? [{ b: t ?? 'A task' }, ' is ready for review.']
        : st === 'pr_open' ? ['A pull request opened for ', { b: t ?? 'a task' }, '. Its sandbox is wiped.']
        : st === 'running' && !t ? ['A new task started. A fresh sandbox spun up for it with no network.']
        : null
      if (msg && !pausedRef.current) say(msg)
      if (!pausedRef.current) void qc.invalidateQueries({ queryKey: ['workspace', wsId, 'overview'] })
    })
    return stopListen
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, wsId, qc, say])

  // The tiles and lane counts follow the live board while it runs.
  useEffect(() => {
    if (view !== 'filled' || (!o && board.tasks.length === 0)) return
    const run = board.tasks.filter((k) => k.st === 'run').length
    const ready = board.tasks.filter((k) => k.st === 'ready').length
    setCounts({ run, ready, bar: run + ready ? (run / (run + ready)) * 100 : 0, merged: o?.board.mergedThisMonth })
  }, [board.tasks, view, o])

  // The count beside "Needs you" (left as it was while loading, as designed).
  useEffect(() => {
    if (view !== 'loading') setNeedCount(needs.length ? String(needs.length) : '')
  }, [needs, view])

  const dismiss = useCallback(
    (id: NeedId, msg: string) => {
      setNeeds((n) => n.filter((x) => x !== id))
      toast(msg)
    },
    [toast],
  )

  const empty = view === 'empty'
  const loading = view === 'loading'
  // Live numbers where the server has them.
  // Outside development nothing here is sample: while the live page loads
  // the current workspace's name and plan come from the switcher's list.
  const wsNow = useWorkspaces().current
  const wsName = o ? o.workspace.name : DESIGN_TOOLS && !live ? WORKSPACE.name : (wsNow?.name ?? '')
  const plan = o ? planLabel(o.workspace.plan) : DESIGN_TOOLS && !live ? WORKSPACE.plan : planLabel(wsNow?.plan ?? '')
  const memberCount = o ? o.workspace.members : DESIGN_TOOLS && !live ? MEMBERS.length : (wsNow?.members ?? 0)
  const groupCount = o ? o.workspace.groups : DESIGN_TOOLS && !live ? GROUPS.length : 0
  const renews = bQ.data ? dayLabel(bQ.data.renews) : DESIGN_TOOLS && !live ? WORKSPACE.renews : ''
  const liveInvites = o?.pendingInvites.map((i): [string, string, boolean] => {
    const days = Math.ceil((Date.parse(i.expiresAt) - Date.now()) / 86_400_000)
    return [i.email, days <= 1 ? 'Expires tomorrow' : `${days} days left`, days <= 1]
  })
  // Live: only what the server found (and an admin hasn't snoozed).
  const liveNeeds = o ? needs.filter((n) => (n === 'inv' ? o.pendingInvites.length > 0 : !!o.needs[n])) : loading || (DESIGN_TOOLS && !live) ? needs : []
  const events: AuditEvent[] | null = loading ? null : o ? o.events.map(toEvent) : empty ? [FIRST_EVENT] : DESIGN_TOOLS ? EVENTS : []
  const links = LINKS.map((l) => {
    if (!o) return DESIGN_TOOLS && !live ? l : { ...l, status: '', warn: false }
    if (l.to === '/admin/billing') return { ...l, status: bQ.data ? `${money(bQ.data.upcoming.total)} due ${dayLabel(bQ.data.upcoming.date, 'short')}` : '' }
    if (l.to === '/admin/members') return { ...l, status: `${memberCount} ${memberCount === 1 ? 'person' : 'people'} · ${groupCount} ${groupCount === 1 ? 'group' : 'groups'}` }
    if (l.to === '/admin/sso') return { ...l, status: o.cards.sso }
    if (l.to === '/admin/policies') return { ...l, status: o.cards.policies, warn: o.cards.policiesWarn }
    if (l.to === '/admin/audit') return { ...l, status: o.cards.audit }
    return l
  })
  return (
    <div className="wrap pg-org">
      <AdminTop>
        <Link className="btn" to={route('/admin/members')} search={{ invite: 1 } as never}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
            <path d="M8 3v10M3 8h10" />
          </svg>
          Invite people
        </Link>
      </AdminTop>
      <div className="phead">
        <div className="tx">
          <h1>{wsName}</h1>
          <p>
            {empty || (o && memberCount === 1)
              ? `${plan} plan · just you for now. Invite your engineers and every task they hand the agents shows up here.`
              : `${plan} plan · ${memberCount} members in ${groupCount} groups${renews ? ` · renews ${renews}` : ''}. Everything your teams hand to the agents, on one page.`}
          </p>
        </div>
      </div>

      <Tiles empty={empty} sk={loading} counts={counts} seats={o ? { members: memberCount, invites: o.pendingInvites.length } : undefined} hours={hours} />

      <LiveBoard
        view={view === 'filled' && feedDown ? 'error' : view}
        board={board}
        run={counts.run}
        groups={liveGroups}
        onRetry={() => (live ? void oQ.refetch().then(() => setFeedDown(false)) : setState('filled'))}
      />

      <div className="cols mt">
        <Needs
          key={draw}
          items={liveNeeds}
          count={o ? (liveNeeds.length ? String(liveNeeds.length) : '') : needCount}
          sk={loading}
          onDismiss={dismiss}
          invites={liveInvites}
          live={o?.needs}
          onSnooze={o && wsId ? (k) => api(`/workspaces/${wsId}/needs/${k}/snooze`, { method: 'POST' }).then(() => undefined) : undefined}
          onResend={
            o && wsId
              ? () =>
                  wsApi.resendAll(wsId).then((r) => {
                    void qc.invalidateQueries({ queryKey: ['workspace', wsId] })
                    return r.resent
                  })
              : undefined
          }
        />
        <Events events={events} />
      </div>

      <div className="blk mt">
        <h2>Manage</h2>
        <div className="links">
          {links.map((l) => (
            <Link key={l.to} className="ql" to={route(l.to)}>
              <span className="qi">
                <LinkIcon icon={l.icon} />
              </span>
              <b>{l.title}</b>
              <small>{l.text}</small>
              <span className="st">
                <i className={l.warn ? 'w' : undefined} />
                {l.status}
              </span>
            </Link>
          ))}
        </div>
      </div>
      <PreviewBar states={STATES} value={state} onChange={setState} />
      {toastNode}
    </div>
  )
}

/** An audit event as the Recent activity list draws one. */
const KIND: Record<string, string> = {
  member: 'Members', group: 'Members', role: 'Roles', invite: 'Invites', workspace: 'Workspace', enterprise: 'Workspace',
  task: 'Tasks', run: 'Tasks', pr: 'Pull requests', agent: 'Agents', auth: 'Sign-in', session: 'Sign-in', provider: 'Providers',
  integration: 'Integrations', file: 'Files', settings: 'Settings', memory: 'Settings',
}
function toEvent(e: ApiEvent): AuditEvent {
  const text = describe(e)
  const who = e.actorKind === 'system' ? 'System' : (e.actorName ?? 'Someone')
  return { who, what: [text[0]!.toLowerCase() + text.slice(1)], kind: KIND[e.kind.split('.')[0]!] ?? 'Workspace', t: ago(e.createdAt) }
}

function LinkIcon({ icon }: { icon: (typeof LINKS)[number]['icon'] }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
      {icon === 'members' && (
        <>
          <circle cx="5.5" cy="6" r="2.2" />
          <circle cx="11" cy="6.5" r="1.8" />
          <path d="M1.8 13c.5-2.2 2-3.2 3.7-3.2S8.7 10.8 9.2 13M9.6 9.8c1.9-.4 3.9.4 4.6 3.2" />
        </>
      )}
      {icon === 'sso' && (
        <>
          <rect x="3" y="7" width="10" height="7" rx="2" />
          <path d="M5.5 7V5a2.5 2.5 0 015 0v2" />
        </>
      )}
      {icon === 'policies' && <path d="M8 1.8l5 2v4c0 3.2-2.2 5.4-5 6.4-2.8-1-5-3.2-5-6.4v-4z" />}
      {icon === 'audit' && (
        <>
          <path d="M4 2.5h6l2.5 2.5v8.5H4z" />
          <path d="M6 7h4.5M6 9.5h4.5M6 12h2.5" />
        </>
      )}
      {icon === 'billing' && (
        <>
          <rect x="1.8" y="3.5" width="12.4" height="9" rx="2" />
          <path d="M1.8 6.5h12.4M4.5 10h2.5" />
        </>
      )}
    </svg>
  )
}

function tileHours(b: ApiBilling): TileHours {
  const now = new Date()
  const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
  const short = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' }).format(first)
  return {
    used: b.used,
    pool: b.pool,
    pace: b.pace,
    extraHours: b.extraHours,
    month: new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(first),
    end: `${short} ${b.daysInMonth}`,
    price: b.price,
    seatsMonth: b.seatsMonth,
    spend: b.seatsMonth + b.upcoming.extra,
    due: dayLabel(b.upcoming.date, 'short'),
    through: Math.min(1, b.today / Math.max(1, b.daysInMonth)),
  }
}

/** "2027-01-01" → "January 1" (long) or "Jan 1" (short). */
function dayLabel(iso: string, month: 'long' | 'short' = 'long') {
  const d = new Date(iso.slice(0, 10) + 'T00:00:00Z')
  return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat('en-US', { month, day: 'numeric', timeZone: 'UTC' }).format(d)
}
