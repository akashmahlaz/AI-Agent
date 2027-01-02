import { Bones } from '@/components/boot'
import '@/components/chat.css'
// The sidebar: the workspace switcher, New task, search, the team nav
// (Inbox, Board, Automations, Analytics), the tasks grouped as Running,
// Ready for review and Earlier, and the user row with its account menu
// (settings, activity, theme, sign out). The workspace and team nav are the team designs' (sample data
// until the server has workspaces); the tasks and the user are real.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from '@tanstack/react-router'
import { useMutation, useQueries, useQuery, useInfiniteQuery } from '@tanstack/react-query'
import * as Ic from '@/components/icons'
import { api, getUser, signOut } from '@/lib/api'
import { splitDiff } from '@/lib/diff'
import { conversationQuery, conversationsQuery, meQuery, runsQuery, TASKS_AT_ONCE, type Conversation, type ConversationDetail, type RunLog } from '@/lib/queries'
import { creditsOf, creditsQuery, shortDay } from '@/lib/usage'
import { ago } from '@/lib/time'
import { findPr, type PrInfo } from './reply'
import { changesQuery, type Changes } from './changes'
import { ORG_ROLE } from './org/api'
import { ProjectsNav, TeamNav, WorkspaceSwitcher } from './org/team-sidebar'
import { useWorkspace } from './org/workspace'
import { usePalette } from './palette/host'
import { useTheme } from '@/lib/theme'

const ACTIVE = new Set(['queued', 'running'])
const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
// Billing is not wired to the server yet: the plan line is the design's.

type Kind = 'needs' | 'running' | 'ready' | 'earlier'

interface Item {
  c: Conversation
  kind: Kind
  run?: RunLog
  pr?: PrInfo | null
  counts?: { added: number; removed: number; created: number } | null
}

/** The person's tasks as Needs you, Running, Ready for review and Earlier. */
export function useTaskGroups() {
  // The server sends the list newest first; search filters it in memory,
  // so typing never hits the server.
  const { data: newest, isLoading } = useQuery(conversationsQuery)
  // Past what one answer holds, the rest comes a part at a time when asked for.
  const [from, setFrom] = useState('')
  const more = useInfiniteQuery({
    queryKey: [...conversationsQuery.queryKey, 'older', from],
    queryFn: ({ pageParam }) => api<Conversation[]>(`/agent/conversations?before=${encodeURIComponent(pageParam)}`),
    initialPageParam: from,
    getNextPageParam: (last) => (last.length < TASKS_AT_ONCE ? undefined : last.at(-1)?.updatedAt),
    enabled: !!from,
  })
  const older = more.data?.pages
  const list = useMemo(() => {
    const seen = new Set<string>()
    return [...(newest ?? []), ...(older ?? []).flat()].filter((c) => !seen.has(c._id) && seen.add(c._id))
  }, [newest, older])
  const end = newest && newest.length >= TASKS_AT_ONCE ? newest.at(-1)?.updatedAt : undefined
  const showOlder = !end || (from && !more.hasNextPage && !more.isFetching) ? undefined : () => (from ? void more.fetchNextPage() : setFrom(end))
  // Which tasks have a run going. Polled only while one does.
  const { data: runs } = useQuery({
    ...runsQuery,
    refetchInterval: (query) => (query.state.data?.some((r) => ACTIVE.has(r.status)) ? 4000 : false),
  })
  const latestRun = useMemo(() => {
    const m = new Map<string, RunLog>()
    for (const r of runs ?? []) {
      const had = m.get(r.conversationId)
      if (!had || Date.parse(r.createdAt) > Date.parse(had.createdAt)) m.set(r.conversationId, r)
    }
    return m
  }, [runs])

  // What is already known about each repository task, without asking the
  // server: its changes and pull request, from tasks opened this visit.
  const repoIds = useMemo(() => list.filter((c) => c.repo).map((c) => c._id), [list])
  const byId = useCallback(
    <T,>(rs: { data?: unknown }[]) => new Map(rs.map((r, i) => [repoIds[i]!, r.data as T | undefined])),
    [repoIds],
  )
  const changes = useQueries({ queries: repoIds.map((id) => changesQuery(id, false)), combine: byId<Changes> })
  const details = useQueries({
    queries: repoIds.map((id) => ({ ...conversationQuery(id), enabled: false })),
    combine: byId<ConversationDetail>,
  })

  const groups = useMemo(() => {
    const g: Record<Kind, Item[]> = { needs: [], running: [], ready: [], earlier: [] }
    for (const c of list) {
      const run = latestRun.get(c._id)
      const detail = details.get(c._id)
      const stored = c.prNumber ? { url: '', number: c.prNumber, updated: false } : undefined
      const pr = (detail ? findPr(detail.messages) : undefined) ?? stored
      const ch = changes.get(c._id)
      const files = ch?.repo ? splitDiff(ch.diff) : []
      const counts = ch
        ? files.length + (ch.untracked?.length ?? 0) > 0
          ? {
              added: files.reduce((s, f) => s + f.added, 0),
              removed: files.reduce((s, f) => s + f.removed, 0),
              created: ch.untracked.length,
            }
          : null
        : undefined
      // Needs you: it asked something, or stopped and waits for a person.
      // Running: a run is going. Ready for review: a repository task whose
      // work hasn't become a pull request, unless it is known to have no
      // changes. Earlier: everything else.
      // The server keeps each task's state (and its pull request's, from
      // GitHub); tasks from before that fall back to what is known here.
      const st = c.taskState
      const kind: Kind =
        st === 'needs_you' && run?.status !== 'running' && run?.status !== 'queued'
          ? 'needs'
          : st === 'running' || (run && ACTIVE.has(run.status))
            ? 'running'
            : st === 'ready_for_review' || st === 'pr_open'
              ? 'ready'
              : st === 'merged' || st === 'closed'
                ? 'earlier'
                : c.repo && !pr && counts !== null && run?.status !== 'failed'
                  ? 'ready'
                  : 'earlier'
      const known = c.added != null && c.removed != null && c.added + c.removed > 0 ? { added: c.added, removed: c.removed, created: 0 } : undefined
      g[kind].push({ c, kind, run, pr, counts: counts ?? known })
    }
    return [
      { label: 'Needs you', kind: 'needs' as const, items: g.needs },
      { label: 'Running', kind: 'running' as const, items: g.running },
      { label: 'Ready for review', kind: 'ready' as const, items: g.ready },
      { label: 'Earlier', kind: 'earlier' as const, items: g.earlier },
    ].filter((x) => x.items.length > 0)
  }, [list, latestRun, details, changes])
  return { groups, isLoading, showOlder, loadingOlder: more.isFetching }
}

export function Sidebar({ onClose, onCollapse }: { onClose: () => void; onCollapse?: () => void }) {
  const navigate = useNavigate()
  const params = useParams({ strict: false }) as { id?: string }
  // Search is the ⌘K palette (it finds tasks, repositories, people,
  // settings and commands); the list here shows every task.
  const palette = usePalette()
  const [ws, setWs, wsList] = useWorkspace()
  const team = ws?.kind === 'team'
  // In a team workspace the line is the person's role there, as designed.
  const teamLine = ws ? `${ORG_ROLE[ws.role]} · ${ws.name}` : ''
  // A personal workspace: its plan, as the server has it.
  const planLine = ws ? `${ws.plan ? ws.plan[0]!.toUpperCase() + ws.plan.slice(1) : 'Free'} plan` : ''

  const { groups, isLoading, showOlder, loadingOlder } = useTaskGroups()
  const { data: me } = useQuery(meQuery)
  const admin = me?.role === 'admin'

  // Delete shows at once and rolls back if the server refuses.
  const remove = useMutation({
    mutationFn: (id: string) => api(`/agent/conversations/${id}`, { method: 'DELETE' }),
    onMutate: async (id, context) => {
      await context.client.cancelQueries({ queryKey: conversationsQuery.queryKey })
      const previous = context.client.getQueryData<Conversation[]>(conversationsQuery.queryKey)
      context.client.setQueryData<Conversation[]>(conversationsQuery.queryKey, (old) => old?.filter((c) => c._id !== id))
      return { previous }
    },
    onError: (_err, _id, onMutateResult, context) =>
      context.client.setQueryData(conversationsQuery.queryKey, onMutateResult?.previous),
    onSettled: (_data, _err, _id, _result, context) =>
      context.client.invalidateQueries({ queryKey: conversationsQuery.queryKey }),
  })

  return (
    <>
      <WorkspaceSwitcher ws={ws} list={wsList} onSwitch={setWs} onClose={onCollapse ?? onClose} initial={initialOf(getUser())} />
      <Link to="/chat" className="newtask">
        <Ic.Plus />
        New task
      </Link>
      <button
        type="button"
        className={'search tight'}
        style={{ width: '100%', textAlign: 'left' }}
        onClick={() => {
          onClose()
          palette.open()
        }}
      >
        <Ic.SearchIc s={15} />
        Search
        <kbd style={{ marginLeft: 'auto', font: '11px var(--mono)' }}>{isMac ? '⌘K' : 'Ctrl K'}</kbd>
      </button>
      <ProjectsNav />
      {team && <TeamNav />}
      {admin && (
        <nav className="nav" aria-label="Platform">
          <Link className="nv" to="/console" activeProps={{ className: 'on', 'aria-current': 'page' }}>
            <Ic.Grid />
            <span>Console</span>
            <span />
          </Link>
        </nav>
      )}
      <nav className="tasks" aria-label="Tasks">
        {isLoading && <Bones rows={6} label="Loading tasks" />}
        {!isLoading && groups.length === 0 && <p className="tnote">No tasks yet. Start as many as you like: they run side by side, in any project.</p>}
        {groups.map((g) => (
          <div key={g.kind}>
            <div className="group">
              {g.label} {g.kind === 'running' && <span>{g.items.length}</span>}
            </div>
            {g.items.map((it) => (
              <div key={it.c._id} className="trow">
                <Link to="/chat/$id" params={{ id: it.c._id }} className={'task' + (params.id === it.c._id ? ' on' : '')}>
                  <TaskIcon it={it} />
                  <span>
                    <span className="t">{it.c.title}</span>
                    <TaskLine it={it} />
                  </span>
                  <TaskMeta it={it} />
                </Link>
                <button
                  type="button"
                  className="del"
                  aria-label={`Delete ${it.c.title}`}
                  onClick={() => {
                    if (!confirm(`Delete "${it.c.title}"?`)) return
                    remove.mutate(it.c._id)
                    if (params.id === it.c._id) void navigate({ to: '/chat' })
                  }}
                >
                  <Ic.Trash />
                </button>
              </div>
            ))}
            {g.kind === 'running' && (
              <Link to="/chat" className="tmore">
                Start another. Tasks run side by side, in any project.
              </Link>
            )}
          </div>
        ))}
        {showOlder && (
          <button type="button" className="tmore" disabled={loadingOlder} onClick={showOlder}>
            {loadingOlder ? 'Loading older tasks' : 'Show older tasks'}
          </button>
        )}
      </nav>
      {me?.email_verified === false && (
        <Link to="/verify" className="tmore">
          Confirm your email address
        </Link>
      )}
      <CreditsChip onNavigate={onClose} />
      <Me line={team ? teamLine : planLine} />
    </>
  )
}

/** Credits left and how long they last, on the way to Settings, Usage. */
function CreditsChip({ onNavigate }: { onNavigate: () => void }) {
  const { data: c } = useQuery(creditsQuery)
  if (!c?.on) return null
  const out = c.left <= 0
  const goesOn = out && c.free
  return (
    <Link to="/settings" search={{ section: 'usage' }} className={'crd-chip' + (goesOn ? '' : out ? ' out' : c.percent >= 80 ? ' warn' : '')} onClick={onNavigate}>
      <span>
        <b>{out ? 'No credits left' : `${creditsOf(c.left)} left`}</b>
        <small>{goesOn ? `${c.free} still works` : !out && c.runsOut ? `until ~${shortDay(c.runsOut)}` : c.resets ? `new on ${shortDay(c.resets)}` : ''}</small>
      </span>
      <i aria-hidden>
        <i style={{ width: `${c.percent}%` }} />
      </i>
    </Link>
  )
}

function TaskIcon({ it }: { it: Item }) {
  if (it.kind === 'running') return <span className="spin" role="img" aria-label="Running" />
  if (it.kind === 'needs') return <span className="dotg need" role="img" aria-label="Needs you" />
  if (it.kind === 'ready') return <span className="dotg" role="img" aria-label="Ready for review" />
  if (it.pr || it.c.taskState === 'merged') return <Ic.Merged className="merged" />
  return it.c.repo ? <Ic.Branch className="lead" /> : <Ic.Bubble className="lead" />
}

function TaskLine({ it }: { it: Item }) {
  const repo = it.c.repo?.split('/')[1]
  const pr =
    it.c.taskState === 'merged' ? 'merged' : it.pr ? (it.pr.number !== undefined ? `pull request #${it.pr.number}` : 'pull request') : null
  const line = [repo, pr].filter(Boolean).join(' · ')
  return line ? <small>{line}</small> : null
}

function TaskMeta({ it }: { it: Item }) {
  if (it.kind === 'running') return <span className="m">{ago(it.run?.startedAt ?? it.run?.createdAt ?? it.c.updatedAt)}</span>
  if (it.kind === 'ready' && it.counts && it.counts.added + it.counts.removed > 0)
    return (
      <span className="m">
        <span className="a">+{it.counts.added}</span> <span className="d">−{it.counts.removed}</span>
      </span>
    )
  return <span className="m">{ago(it.c.updatedAt)}</span>
}

/** The first letter of the person's name (or email), for avatars. */
function initialOf(user: ReturnType<typeof getUser>) {
  const name = user?.display_name ?? user?.name
  return (name || user?.email || 'U').slice(0, 1).toUpperCase()
}

const THEMES = [
  { t: 'light', label: 'Light', icon: <Ic.Sun /> },
  { t: 'dark', label: 'Dark', icon: <Ic.Moon /> },
  { t: 'system', label: 'System', icon: <Ic.Screen /> },
] as const

/** The person's row: one button, with everything about the account in its menu. */
function Me({ line }: { line: string }) {
  const user = getUser()
  const name = user?.display_name || user?.name || user?.email?.split('@')[0] || 'You'
  const [open, setOpen] = useState(false)
  const [theme, setTheme] = useTheme()
  const ref = useRef<HTMLDivElement>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const close = useCallback(() => setOpen(false), [])
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && close()
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // Used here, so it doesn't stop the running reply too.
      e.preventDefault()
      close()
      btn.current?.focus()
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [open, close])
  const admin = useQuery(meQuery).data?.role === 'admin'
  return (
    <div className="me" ref={ref}>
      <button ref={btn} type="button" className="who-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="av">{initialOf(user)}</span>
        <span className="wn">
          <b>{name}</b>
          <small>{line}</small>
        </span>
        <Ic.UpDown className="ud" />
      </button>
      <Link to="/settings" className="iconbtn gear" aria-label="Settings" title="Settings">
        <Ic.Gear />
      </Link>
      {open && (
        <div className="pop" role="menu" aria-label="Account">
          {user?.email && <div className="lab">{user.email}</div>}
          <Link to="/settings" className="opt" role="menuitem" onClick={close}>
            <Ic.Gear />
            <span>Settings</span>
          </Link>
          {admin && (
            <Link to="/console" className="opt" role="menuitem" onClick={close}>
              <Ic.Grid />
              <span>Console</span>
            </Link>
          )}
          <Link to="/activity" className="opt" role="menuitem" onClick={close}>
            <Ic.Pulse />
            <span>Activity</span>
          </Link>
          <hr />
          <div className="themes" role="radiogroup" aria-label="Theme">
            {THEMES.map((x) => (
              <button key={x.t} type="button" role="radio" aria-checked={theme === x.t} onClick={() => setTheme(x.t)}>
                {x.icon}
                {x.label}
              </button>
            ))}
          </div>
          <hr />
          <button
            type="button"
            className="opt"
            role="menuitem"
            onClick={() => void signOut()}
          >
            <Ic.SignOut />
            <span>Sign out</span>
          </button>
        </div>
      )}
    </div>
  )
}
