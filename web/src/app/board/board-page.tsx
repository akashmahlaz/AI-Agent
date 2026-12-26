import './team-base'
import './board.css'
// The team board (design: board.html): every task in Kirana Labs in four
// columns (Running, Needs you, Ready for review, Merged) that the agents
// move themselves, with filters, a list view and a side panel for one task.
// Preview states (the ⋯ menu): Live board, Loading, No tasks yet, Filters
// match nothing, Live updates lost. The live board reads the workspace's
// tasks from the server and moves cards as the live channel reports what
// the agents do; the other states show the design's sample.
import { Link, useNavigate } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useWorkspaces } from '@/app/org/workspace'
import { listen, reconnect } from '@/lib/live'
import { boardApi, boardQuery, commentsOf, toComment, toTask, uuidOf, type LiveTask } from './live'
import { DESIGN_TOOLS, usePreview } from '@/app/ui-kit/preview'
import { reducedMotion } from '@/app/ui-kit/cx'
import { route } from '@/app/org/routes'
import { MenuButton, StateMenu, Svg, WarnIc, useRichToast } from './team-base'
import { Columns, ListView, SkeletonColumns } from './columns'
import { FilterBar, NO_FILTERS, filterCount, passes, type Filters } from './filters'
import { Panel } from './panel'
import { ACTIVITY, AG, COLS, COMMENTS, PEOPLE, SCRIPT, TASKS, ME, first, setDirectory, type Activity, type Col, type Comment, type Task } from './board.data'

const STATES = [
  ['live', 'Live board'],
  ['loading', 'Loading'],
  ['empty', 'No tasks yet'],
  ['nomatch', 'Filters match nothing'],
  ['error', 'Live updates lost'],
] as const
type Mode = 'live' | 'loading' | 'empty'

const BoardIc = ({ s }: { s: number }) => (
  <Svg s={s} w={s > 16 ? 1.5 : 1.6}>
    <rect x="2" y="2.5" width="3.4" height="11" rx="1" />
    <rect x="6.3" y="2.5" width="3.4" height="7" rx="1" />
    <rect x="10.6" y="2.5" width="3.4" height="9" rx="1" />
  </Svg>
)

export function BoardPage() {
  const [state, setState] = usePreview(STATES)
  const [pick, setPick] = useState(0)
  const [tasks, setTasks] = useState<Task[]>(DESIGN_TOOLS ? TASKS : [])
  const [comments, setComments] = useState<Record<number, Comment[]>>(DESIGN_TOOLS ? COMMENTS : {})
  const [activity, setActivity] = useState<Record<number, Activity[]>>(DESIGN_TOOLS ? ACTIVITY : {})
  const [filters, setFilters] = useState<Filters>(NO_FILTERS)
  const [view, setView] = useState<'board' | 'list'>('board')
  const [mode, setMode] = useState<Mode>('loading')
  const [stale, setStaleNow] = useState(false)
  /** When live updates stopped, for the banner. */
  const [lostAt, setLostAt] = useState<number | null>(null)
  const setStale = useCallback((v: boolean) => {
    setStaleNow(v)
    setLostAt((at) => (v ? (at ?? Date.now()) : null))
  }, [])
  const [reconnecting, setReconnecting] = useState(false)
  const [selId, setSelId] = useState<number | null>(null)
  const [shownId, setShownId] = useState<number | null>(null)
  const [freshFrom, setFreshFrom] = useState(0)
  const [mcol, setMcol] = useState<Col>('run')
  const [toastNode, toast] = useRichToast()
  const colsRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  const later = useCallback((fn: () => void, ms: number) => void timers.current.push(setTimeout(fn, ms)), [])
  useEffect(() => () => timers.current.forEach(clearTimeout), [])

  // The real board: the current workspace's tasks, when the Live board
  // state is showing.
  const qc = useQueryClient()
  const navigate = useNavigate()
  const { current: wsNow } = useWorkspaces()
  const ws = wsNow?.id ?? ''
  const real = state === 'live' && !!ws
  const realRef = useRef(real)
  realRef.current = real
  const bq = useQuery({ ...boardQuery(ws), enabled: real })
  const bqData = useRef(bq.data)
  bqData.current = bq.data
  const wsName = real || !DESIGN_TOOLS ? (wsNow?.name ?? '') : 'Kirana Labs'
  const groupCount = real || !DESIGN_TOOLS ? (bq.data?.groups.length ?? 0) : 6

  const live = mode === 'live' && !stale
  const liveRef = useRef(live)
  liveRef.current = live
  const tasksRef = useRef(tasks)
  tasksRef.current = tasks
  const selRef = useRef(selId)
  selRef.current = selId

  const closePanel = useCallback(() => setSelId(null), [])
  const loadComments = useCallback(
    (id: number, fresh: boolean) => {
      const uuid = uuidOf(id)
      if (!uuid || !ws) return
      commentsOf(ws, uuid).then(
        (r) => {
          setComments((c) => ({ ...c, [id]: r.comments }))
          setActivity((a) => ({ ...a, [id]: r.activity }))
          if (!fresh) setFreshFrom(r.comments.length)
        },
        () => {},
      )
    },
    [ws],
  )
  const openPanel = useCallback(
    (id: number) => {
      setSelId(id)
      setShownId(id)
      setFreshFrom((comments[id] ?? []).length)
      if (realRef.current) loadComments(id, false)
    },
    [comments, loadComments],
  )

  // A state picked from the ⋯ menu (or from ?state= on the first visit).
  useEffect(() => {
    closePanel()
    setStale(false)
    setReconnecting(false)
    if (state === 'live') {
      setFilters(NO_FILTERS)
      if (ws) {
        const d = bqData.current
        return setMode(d ? (d.tasks.length ? 'live' : 'empty') : 'loading')
      }
      // Outside development the board waits for the live workspace; it never draws the sample.
      if (!DESIGN_TOOLS) return setMode('loading')
      if (pick > 0) return setMode('live')
      // First visit: a short skeleton, then the board.
      setMode('loading')
      const t = setTimeout(() => setMode('live'), reducedMotion() ? 0 : 450)
      return () => clearTimeout(t)
    }
    if (state === 'loading' || state === 'empty') return setMode(state)
    setMode('live')
    if (state === 'nomatch') return setFilters({ ...NO_FILTERS, q: 'kubernetes' })
    setFilters(NO_FILTERS)
    setStale(true)
  }, [state, pick, closePanel, ws])

  // The server's tasks arrive (and again after each change the live
  // channel reports): cards glide to their new columns, and a card that
  // reached Ready for review or Needs you says so.
  const seen = useRef<Map<number, Col> | null>(null)
  useEffect(() => {
    if (!real) {
      seen.current = null
      return
    }
    const d = bq.data
    if (!d) {
      // The first read failed: the banner says so and Reconnect reads again.
      if (bq.isError) setStale(true)
      return
    }
    setDirectory({ me: d.me, people: d.people, groups: d.groups, repos: d.repos })
    const next = d.tasks.map(toTask)
    const before = seen.current
    seen.current = new Map(next.map((t) => [t.id, t.s]))
    const moved = before ? next.filter((t) => before.has(t.id) && before.get(t.id) !== t.s) : []
    const apply = () => setTasks(next)
    if (moved.length) flip(apply, moved[0]!.id)
    else apply()
    setMode(next.length ? 'live' : 'empty')
    const m = moved[0]
    if (m?.s === 'rev')
      toast(
        <>
          <span className="dotg" />
          <span>
            Tester finished <b>{m.t}</b>. It moved to Ready for review.
          </span>
        </>,
        3600,
      )
    else if (m?.s === 'need' && m.q)
      toast(
        <>
          <span className="sdot" />
          <span>
            {AG[m.q[0]].name} on <b>{m.t}</b> has a question for {first(m.own)}.
          </span>
        </>,
        3600,
      )
    // flip and toast are stable; the data drives this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [real, bq.data, bq.isError])
  // The sample's people come back when the live board closes.
  useEffect(() => (real ? () => setDirectory() : undefined), [real])

  // The live channel: any change to a task reloads the board (one request
  // for a burst of events); a new comment on the open task reloads its
  // comments; a dropped channel shows the banner until it is back.
  useEffect(() => {
    if (!real) return
    let t: ReturnType<typeof setTimeout> | undefined
    const reload = () => {
      clearTimeout(t)
      t = setTimeout(() => void qc.invalidateQueries({ queryKey: ['board', ws] }), 250)
    }
    const stop = listen(ws, (e) => {
      if (e.type === 'lost') return setStale(true)
      if (e.type === 'open') {
        setStale(false)
        setReconnecting(false)
        return
      }
      if (e.type === 'resync' || e.type.startsWith('task.')) return reload()
      if (e.type === 'comment.created') {
        const open = selRef.current
        const uuid = open != null ? uuidOf(open) : undefined
        if (uuid && e.data?.task === uuid) loadComments(open!, true)
      }
    })
    return () => {
      clearTimeout(t)
      stop()
    }
  }, [real, ws, qc, loadComments])

  // FLIP: cards glide from where they were to where they land.
  const flipRef = useRef<{ before: Map<string, DOMRect>; arrive: number } | null>(null)
  const flip = useCallback((change: () => void, arrive: number) => {
    const before = new Map<string, DOMRect>()
    colsRef.current?.querySelectorAll<HTMLElement>('.kc[data-id]').forEach((c) => before.set(c.dataset.id!, c.getBoundingClientRect()))
    flipRef.current = { before, arrive }
    change()
  }, [])
  useLayoutEffect(() => {
    const f = flipRef.current
    if (!f) return
    flipRef.current = null
    const root = colsRef.current
    if (!root || reducedMotion()) return
    root.querySelectorAll<HTMLElement>('.kc[data-id]').forEach((c) => {
      const b = f.before.get(c.dataset.id!)
      if (!b) return
      const a = c.getBoundingClientRect()
      const dx = b.left - a.left
      const dy = b.top - a.top
      if (!dx && !dy) return
      c.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'none' }], { duration: 650, easing: 'cubic-bezier(.2,.7,.2,1)' })
    })
    const c = root.querySelector<HTMLElement>(`.kc[data-id="${f.arrive}"]`)
    if (c) {
      c.classList.remove('arrive')
      void c.offsetWidth
      c.classList.add('arrive')
    }
  }, [tasks])

  // The live part: steps tick, minutes pass, and the agents move cards.
  useEffect(() => {
    const steps = setInterval(() => {
      if (!liveRef.current || realRef.current) return
      setTasks((ts) => ts.map((t) => (t.s === 'run' && t.steps && t.steps.length > 1 && Math.random() < 0.45 ? { ...t, si: ((t.si ?? 0) + 1) % t.steps.length } : t)))
    }, 2200)
    const mins = setInterval(() => {
      if (liveRef.current) setTasks((ts) => ts.map((t) => (t.s !== 'done' ? { ...t, min: t.min + 1 } : t)))
    }, 60000)
    const script = SCRIPT.map(({ ms, id, move, say }) =>
      setTimeout(
        () => {
          if (!liveRef.current || realRef.current) return
          const t = tasksRef.current.find((x) => x.id === id)
          if (!t || t.s !== 'run') return
          flip(() => setTasks((ts) => ts.map((x) => (x.id === id ? move(x) : x))), id)
          toast(
            say === 'flaky' ? (
              <>
                <span className="dotg" />
                <span>
                  Tester finished <b>Fix the flaky login test</b>. It moved to Ready for review.
                </span>
              </>
            ) : (
              <>
                <span className="sdot" />
                <span>
                  Planner on <b>Retry failed webhooks</b> has a question for Priya.
                </span>
              </>
            ),
            3600,
          )
        },
        reducedMotion() ? ms / 3 : ms,
      ),
    )
    return () => {
      clearInterval(steps)
      clearInterval(mins)
      script.forEach(clearTimeout)
    }
  }, [toast, flip])

  const vis = useMemo(() => tasks.filter((t) => passes(filters, t)), [tasks, filters])
  const any = filterCount(filters)
  const shown = tasks.find((t) => t.id === shownId) ?? null

  const reassign = (who: string) => {
    const t = shown
    if (!t) return
    const was = t.own
    const uuid = uuidOf(t.id)
    if (real && uuid)
      boardApi.reassign(ws, uuid, who).then(
        () => loadComments(t.id, true),
        (e: unknown) => {
          setTasks((ts) => ts.map((x) => (x.id === t.id ? { ...x, own: was } : x)))
          toast(e instanceof Error ? e.message : 'Could not reassign it')
        },
      )
    setTasks((ts) => ts.map((x) => (x.id === t.id ? { ...x, own: who } : x)))
    setActivity((a) => ({ ...a, [t.id]: [...(a[t.id] ?? []), ['reassign', `You reassigned it from ${PEOPLE[was]!.name} to ${PEOPLE[who]!.name}`, 'now']] }))
    setFreshFrom((comments[t.id] ?? []).length)
    toast(`Reassigned to ${PEOPLE[who]!.name}. It's in their inbox now.`)
  }
  const answer = (a: string) => {
    const t = shown
    if (!t?.q) return
    const who = t.q[0]
    const lt = t as LiveTask
    if (real) {
      if (!lt.qrun) return
      boardApi.answer(lt.qrun, a, lt.qid).then(
        () => void qc.invalidateQueries({ queryKey: ['board', ws] }),
        (e: unknown) => {
          void qc.invalidateQueries({ queryKey: ['board', ws] })
          toast(e instanceof Error ? e.message : 'Could not send your answer')
        },
      )
      flip(
        () =>
          setTasks((ts) =>
            ts.map((x) => (x.id === t.id ? { ...x, s: 'run', q: undefined, ag: { ...x.ag, [who]: 'busy' }, steps: [AG[who].name + ' · picking the task back up'], si: 0 } : x)),
          ),
        t.id,
      )
      toast(`${AG[who].name} got your answer and is working again`)
      return
    }
    const next = [...(comments[t.id] ?? []), [ME, a, 'now'] as Comment, [who, 'Thanks. Carrying on with that.', 'now'] as Comment]
    setComments((c) => ({ ...c, [t.id]: next }))
    setFreshFrom(next.length)
    flip(
      () =>
        setTasks((ts) =>
          ts.map((x) => (x.id === t.id ? { ...x, s: 'run', ag: { ...x.ag, [who]: 'busy' }, steps: [AG[who].name + ' · picking the task back up', ...(x.steps ?? [])], si: 0 } : x)),
        ),
      t.id,
    )
    toast(`${AG[who].name} got your answer and is working again`)
  }
  const comment = (v: string) => {
    const t = shown
    if (!t) return
    setComments((c) => ({ ...c, [t.id]: [...(c[t.id] ?? []), [ME, v, 'now']] }))
    const uuid = uuidOf(t.id)
    if (real && uuid) {
      boardApi.comment(ws, uuid, v).then(
        (r) => {
          setComments((c) => ({ ...c, [t.id]: [...(c[t.id] ?? []).slice(0, -1), toComment(r.comment)] }))
          if (r.mentioned.length) toast(`${PEOPLE[r.mentioned[0]!]?.name ?? 'They'} will see this in their inbox`)
          else if (r.agentAsked) toast(`${AG[r.agentAsked.agent as keyof typeof AG]?.name ?? 'The agent'} will reply here`)
        },
        (e: unknown) => {
          setComments((c) => ({ ...c, [t.id]: (c[t.id] ?? []).slice(0, -1) }))
          toast(e instanceof Error ? e.message : 'Could not post the comment')
        },
      )
      return
    }
    const ag = v.match(/@(Planner|Coder|Tester|Reviewer)/)
    const ppl = v.match(/@([A-Z][a-zá]+(?: [A-Z][a-z]+)?)/g)
    if (ag) {
      const k = ag[1]![0] as keyof typeof AG
      later(() => setComments((c) => ({ ...c, [t.id]: [...(c[t.id] ?? []), [k, 'On it. I\u2019ll reply here when it\u2019s done.', 'now']] })), 1100)
    } else if (ppl) toast(`${ppl[0]!.slice(1)} will see this in their inbox`)
  }

  // Phones: the column tabs follow the sideways scroll, and a tab scrolls to its column.
  const onColsScroll = () => {
    const c = colsRef.current
    if (!c) return
    const i = Math.round(c.scrollLeft / (c.scrollWidth / 4))
    const k = COLS[Math.min(3, i)]!.k
    if (k !== mcol) setMcol(k)
  }
  const goCol = (k: Col) => {
    setMcol(k)
    const behavior = reducedMotion() ? 'auto' : 'smooth'
    if (view === 'board') document.getElementById('col-' + k)?.scrollIntoView({ behavior, inline: 'center', block: 'nearest' })
    else listRef.current?.querySelector(`tr.gh[data-col="${k}"]`)?.scrollIntoView({ block: 'start' })
  }

  // Enter on a focused card is handled on the card; Escape closes the panel.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && selRef.current != null && closePanel()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [closePanel])

  const sub =
    mode === 'loading'
      ? 'Loading everyone\u2019s tasks…'
      : mode === 'empty'
        ? `${wsName} · no tasks yet`
        : any
          ? `Showing ${vis.length} of ${tasks.length} tasks`
          : `${wsName} · ${tasks.length} tasks this week across ${groupCount} groups`

  return (
    <div className="kit kpage tbase pg-board">
      <div className="top">
        <MenuButton />
        <div className="title">
          <b>Board</b>
          <small>{sub}</small>
        </div>
        <span className="live" title="The board updates itself as agents work">
          <i />
          <span className="lt">Live · cards move when the agents do</span>
        </span>
        <div className="seg" role="group" aria-label="View">
          <button type="button" aria-pressed={view === 'board'} onClick={() => setView('board')}>
            <BoardIc s={13} />
            <span className="vl">Board</span>
          </button>
          <button type="button" aria-pressed={view === 'list'} onClick={() => setView('list')}>
            <Svg s={13}>
              <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />
            </Svg>
            <span className="vl">List</span>
          </button>
        </div>
        <StateMenu
          states={STATES}
          onPick={(k) => {
            setState(k)
            setPick((p) => p + 1)
          }}
        />
      </div>
      <FilterBar filters={filters} setFilters={setFilters} tasks={tasks} />
      <div className={'stage' + (stale ? ' stale' : '')}>
        {mode === 'live' && vis.length > 0 && (
          <div className="mtabs">
            {COLS.map(({ k, label }) => (
              <button key={k} type="button" className={k === mcol ? 'on' : ''} onClick={() => goCol(k)}>
                {label} <span style={{ opacity: 0.6 }}>{vis.filter((t) => t.s === k).length}</span>
              </button>
            ))}
          </div>
        )}
        {stale && (
          <div className="banner" role="alert">
            <WarnIc />
            <span>
              {real
                ? `Live updates stopped${lostAt ? ' at ' + new Date(lostAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}. Cards may be out of date. Agents keep working while we reconnect.`
                : 'Live updates stopped 2 minutes ago. Cards may be out of date. Agents keep working while we reconnect.'}
            </span>
            <button
              type="button"
              className="btn sm"
              onClick={() => {
                setReconnecting(true)
                if (real) {
                  void bq.refetch().then((x) => {
                    if (x.data) setStale(false)
                    setReconnecting(false)
                  })
                  return reconnect(ws)
                }
                later(() => {
                  setStale(false)
                  setReconnecting(false)
                  toast('Live again. 2 cards moved while you were away.')
                }, 1200)
              }}
            >
              {reconnecting ? 'Reconnecting…' : 'Reconnect'}
            </button>
          </div>
        )}
        {mode === 'loading' && <SkeletonColumns />}
        {mode === 'live' && vis.length > 0 && view === 'board' && <Columns tasks={vis} selId={selId} onOpen={openPanel} colsRef={colsRef} onScroll={onColsScroll} />}
        {mode === 'live' && vis.length > 0 && view === 'list' && (
          <div ref={listRef} style={{ display: 'contents' }}>
            <ListView tasks={vis} selId={selId} onOpen={openPanel} />
          </div>
        )}
        {mode === 'live' && vis.length === 0 && (
          <div className="statebox glow">
            <div className="ic">
              <Svg s={20} w={1.5}>
                <circle cx="7" cy="7" r="4.5" />
                <path d="M10.5 10.5L14 14" />
              </Svg>
            </div>
            <h2>No tasks match these filters</h2>
            <p>Try fewer filters, or look at a longer time range in Analytics.</p>
            <div className="acts">
              <button type="button" className="btn pri" onClick={() => setFilters(NO_FILTERS)}>
                Clear filters
              </button>
            </div>
          </div>
        )}
        {mode === 'empty' && (
          <div className="statebox glow">
            <div className="ic">
              <BoardIc s={20} />
            </div>
            <h2>Your team's work will show up here</h2>
            <p>
              When anyone in {wsName} starts a task, its card appears and moves on its own: from Running, to Needs you when an agent has a question, to Ready for review, to Merged.
            </p>
            <div className="acts">
              <Link className="btn pri" to="/chat">
                Start the first task
              </Link>
              <Link className="btn" to={route('/admin/members')}>
                Invite your team
              </Link>
            </div>
          </div>
        )}
      </div>
      <Panel
        t={shown}
        open={selId != null}
        comments={shown ? (comments[shown.id] ?? []) : []}
        activity={shown ? (activity[shown.id] ?? []) : []}
        freshFrom={freshFrom}
        onClose={closePanel}
        onReassign={reassign}
        onAnswer={answer}
        onComment={comment}
        taskId={real && shown ? uuidOf(shown.id) : undefined}
        onShare={
          real && shown
            ? () => {
                const uuid = uuidOf(shown.id)
                if (!uuid) return
                boardApi.share(ws, uuid).then(
                  (sh) => void navigate({ to: '/share/$id', params: { id: sh.id } }),
                  (e: unknown) => toast(e instanceof Error ? e.message : 'Could not make a share link'),
                )
              }
            : undefined
        }
      />
      {toastNode}
    </div>
  )
}

