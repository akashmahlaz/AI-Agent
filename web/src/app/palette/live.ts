// The palette's data from the server: the workspace's tasks (with merged
// work from the last six weeks), its repositories (GitHub's list plus the
// workspace's own), its people (members for admins, the board's names for
// everyone else), the inbox count and the task open on this page. The
// design's sample workspace (palette.data.ts) stays for the preview states
// in the footer's menu and ?palette=, so those read as designed.
import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { api } from '@/lib/api'
import { conversationsQuery, githubReposQuery } from '@/lib/queries'
import { inboxCountQuery } from '@/lib/live'
import { ago as since } from '@/lib/time'
import { membersQuery, type Ws } from '@/app/org/api'
import { planLabel } from '@/app/org/workspace'
import { AG, ago } from '@/app/board/board.data'
import type { TasksResponse } from '@/app/board/live'
import {
  CMDS,
  CREATE_WS,
  PEOPLE,
  REPOS,
  SETTINGS,
  TASKS,
  cmdById,
  sampleWs,
  type CmdEntry,
  type Entry,
  type PersonEntry,
  type RepoEntry,
  type TaskEntry,
  type WsEntry,
} from './palette.data'
import { guessRepo, type Guess, type Pack } from './search'

/** The design's sample workspace, as every preview state shows it. */
export function samplePack(cur: 'team' | 'personal', own: TaskEntry[]): Pack {
  return {
    all: [...TASKS, ...own, ...REPOS, ...PEOPLE, ...SETTINGS, ...CMDS],
    jump: TASKS.slice(0, 3),
    suggest: [cmdById('c-start-billing-api'), cmdById('c-rev248'), cmdById('c-ws'), cmdById('c-invite')],
    goto: [cmdById('c-inbox'), cmdById('c-board'), cmdById('c-analytics'), cmdById('c-admin')],
    ws: sampleWs(cur),
    stop: { title: 'Add UPI payments at checkout', agents: ['Coder', 'Tester'] },
    home: 'Kirana Labs',
    guess: guessRepo,
  }
}

interface TeamRun {
  id: string
  status: string
  parentRunId: string | null
}
/** The parts of GET /agent/conversations/{id}/team the palette reads (the chat page shares the cache). */
export interface TeamLite {
  state: string
  agents: Record<string, string> | null
  runs: TeamRun[]
}
export const teamQuery = (id: string) => ({
  queryKey: ['team', id] as const,
  queryFn: () => api<TeamLite>(`/agent/conversations/${id}/team`),
})

const WEEK = 7 * 1440
const ADMIN_ONLY = ['/admin/members', '/admin/sso', '/admin/policies', '/admin/audit', '/admin/billing']
const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s)
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
const STATE_LINE: Record<string, string> = {
  run: 'The team is working on it.',
  need: 'Waiting on an answer.',
  rev: 'Ready for review.',
  done: 'Merged.',
}

export type Live = {
  pack: Pack
  /** Lists failed (Search offline) or are still on their way (skeleton). */
  offline: boolean
  loading: boolean
  retry: () => Promise<unknown>
  /** The open task's lead run, for "Stop the agents on this task". */
  stopRun: string | null
  /** The open task, for "Share this task". */
  taskId: string | null
}

/**
 * The real workspace in the palette's shapes. `on` is false while the
 * palette is closed, so nothing is fetched for a box nobody opened.
 */
export function useLivePack(ws: Ws | undefined, list: Ws[], taskId: string | null, on: boolean, text = ''): Live {
  const wid = ws?.id ?? ''
  const team = ws?.kind === 'team'
  const admin = ws?.role === 'owner' || ws?.role === 'admin'
  const tasksQ = useQuery({
    queryKey: ['palette', wid] as const,
    queryFn: () => api<TasksResponse>(`/workspaces/${wid}/tasks?days=42`),
    enabled: on && !!wid,
    staleTime: 20_000,
  })
  const convQ = useQuery({ ...conversationsQuery, enabled: on })
  // Words typed: the server also searches every task's messages, a moment after typing stops.
  const [words, setWords] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setWords(text.trim()), 250)
    return () => clearTimeout(t)
  }, [text])
  const textQ = useQuery({
    queryKey: ['palette-text', words] as const,
    queryFn: () => api<NonNullable<typeof convQ.data>>(`/agent/conversations?q=${encodeURIComponent(words)}`),
    enabled: on && words.length >= 3,
    staleTime: 30_000,
  })
  const reposQ = useQuery({ ...githubReposQuery, enabled: on, retry: false })
  const membersQ = useQuery({ ...membersQuery(wid), enabled: on && team && admin, staleTime: 60_000, retry: false })
  const inboxQ = useQuery({ ...inboxCountQuery(wid), enabled: on && !!wid, staleTime: 20_000, retry: false })
  const teamQ = useQuery({ ...teamQuery(taskId ?? ''), enabled: on && !!taskId, staleTime: 5_000 })
  // This month's hours against the pool (the billing summary admins can read; shared with the admin pages' cache).
  const billQ = useQuery({
    queryKey: ['billing-summary', wid] as const,
    queryFn: () => api<{ used: number; pool: number }>(`/workspaces/${wid}/billing`),
    enabled: on && team && admin && !!wid,
    staleTime: 60_000,
    retry: false,
  })

  const pack = useMemo<Pack>(() => {
    const res = tasksQ.data
    const people = res?.people ?? {}
    const me = res?.me ?? ''
    const home = ws?.name ?? 'your workspace'
    const name = (id: string) => people[id]?.name ?? 'Former member'

    // Tasks: the workspace's, then the person's own chats that aren't on the board.
    const apiTasks = res?.tasks ?? []
    const onBoard = new Set(apiTasks.map((t) => t.id))
    const tasks: TaskEntry[] = apiTasks.map((a) => {
      const live = Object.fromEntries(['P', 'C', 'T', 'R'].map((k) => [k, (a.ag[k] ?? 'off') as 'busy' | 'done' | 'off']))
      const ag = ['P', 'C', 'T', 'R'].map((k) => (live[k] === 'off' ? k.toLowerCase() : k)).join('')
      const o = name(a.own)
      return {
        type: 'task',
        id: 'w-' + a.id,
        uid: a.id,
        mine: a.id,
        title: a.t,
        s: a.s,
        r: a.repo || 'No repository',
        b: a.br,
        o,
        g: a.g,
        ag,
        live,
        wait: a.q ? a.q[0] : undefined,
        pr: a.pr,
        d: [a.add, a.del],
        sum: a.sum?.[0] ?? a.steps?.[0] ?? STATE_LINE[a.s] ?? '',
        when: ago(a.min),
        href: a.s === 'rev' ? `/review/${a.id}` : '/chat',
        sub: `${a.repo || 'No repository'} · ${a.pr ? '#' + a.pr + ' · ' : ''}${o}`,
        kw: `${a.fullRepo ?? ''} ${a.br} ${o} ${a.g} ${a.pr ? '#' + a.pr + ' ' + a.pr : ''} ${a.own === me || a.starter === me ? 'mine' : ''}`,
      }
    })
    const you = people[me]?.name ?? 'You'
    const seen = new Set((convQ.data ?? []).map((c) => c._id))
    // Tasks whose messages hold the words carry them as keywords, so the box keeps them.
    const byText = new Set((textQ.data ?? []).map((c) => c._id))
    const own: TaskEntry[] = [...(convQ.data ?? []), ...(textQ.data ?? []).filter((c) => !seen.has(c._id))]
      .filter((c) => !onBoard.has(c._id))
      .map((c) => {
        const repo = c.repo?.split('/')[1] ?? 'No repository'
        return {
          type: 'task',
          id: 'm-' + c._id,
          mine: c._id,
          title: c.title,
          s: 'mine',
          r: repo,
          b: c.workBranch ?? '',
          o: you,
          g: '',
          ag: '',
          pr: null,
          d: [0, 0],
          sum: 'One of your tasks. Open it to see the thread and the work so far.',
          when: since(c.updatedAt),
          href: '/chat',
          sub: `${repo} · ${you}`,
          kw: `${c.repo ?? ''} mine${byText.has(c._id) ? ' ' + words : ''}`,
        }
      })

    // Repositories: GitHub's list, the workspace's own and every task's.
    const gh = reposQ.data?.repos ?? []
    const full = new Map<string, { full: string; d?: string | null; l?: string | null; from?: string; pushed?: string | null }>()
    for (const r of gh) full.set(r.full_name.toLowerCase(), { full: r.full_name, d: r.description, l: r.language, from: r.default_branch, pushed: r.pushed_at ?? r.updated_at })
    for (const r of [...(res?.repos ?? []), ...apiTasks.map((t) => t.fullRepo ?? '')]) if (r && !full.has(r.toLowerCase())) full.set(r.toLowerCase(), { full: r })
    const short = (f: string) => f.split('/').pop() ?? f
    const counts = new Map<string, number>()
    for (const f of full.values()) counts.set(short(f.full), (counts.get(short(f.full)) ?? 0) + 1)
    const label = (f: string) => ((counts.get(short(f)) ?? 0) > 1 ? f : short(f))
    // Most used first, then most recently pushed.
    const used = new Map<string, number>()
    for (const t of apiTasks) if (t.fullRepo) used.set(t.fullRepo.toLowerCase(), (used.get(t.fullRepo.toLowerCase()) ?? 0) + 1)
    const repoList = [...full.values()].sort((a, b) => (used.get(b.full.toLowerCase()) ?? 0) - (used.get(a.full.toLowerCase()) ?? 0) || (b.pushed ?? '').localeCompare(a.pushed ?? ''))
    const repos: RepoEntry[] = repoList.map((f) => {
      const mine = apiTasks.filter((t) => t.fullRepo?.toLowerCase() === f.full.toLowerCase())
      const wk = [0, 0, 0, 0, 0, 0]
      for (const t of mine) if (t.s === 'done' && t.min < 6 * WEEK) wk[5 - Math.floor(t.min / WEEK)]! += 1
      return {
        type: 'repo',
        id: 'r-' + f.full,
        title: label(f.full),
        full: f.full,
        sub: f.d || f.full,
        kw: `${f.full} ${f.d ?? ''} ${f.l ?? ''}`,
        l: f.l || 'Not known yet',
        open: mine.filter((t) => t.s !== 'done').length,
        setup: 'Set on the Environments page',
        wk,
        href: '/environments',
      }
    })
    const byLabel = new Map(repos.map((r) => [r.title, r]))

    // People: members (with email and role) for admins, the board's names for everyone.
    const members = membersQ.data ?? []
    const ROLE = { owner: 'Owner', admin: 'Admin', member: 'Member', viewer: 'Viewer' } as const
    const folks: PersonEntry[] = members.length
      ? members
          .filter((m) => m.status === 'active')
          .map((m) => {
            const p = people[m.id]
            const role = m.customRole?.name ?? ROLE[m.role]
            const grp = p?.group ?? ''
            return { type: 'person', id: 'p-' + m.id, title: m.name || m.email, i: (m.name || m.email)[0]!.toUpperCase(), g: p?.tone ?? '', role, grp, mail: m.email, sub: grp ? `${role} · ${grp}` : role, kw: `${grp} ${role} ${m.email}`, href: '/admin/members' }
          })
      : Object.entries(people).map(([id, p]) => ({ type: 'person', id: 'p-' + id, title: p.name, i: p.initial, g: p.tone, role: '', grp: p.group, mail: '', sub: p.group || home, kw: p.group, href: '/board' }))

    const settings = SETTINGS.filter((s) => admin || !ADMIN_ONLY.includes(s.href))

    // Commands, with the workspace's real names and counts.
    const c = (id: string, o: Partial<CmdEntry>) => ({ ...cmdById(id), ...o })
    const startIn = repos.slice(0, 6).map((r) => ({ ...cmdById('c-start-billing-api'), id: 'c-start-' + r.full, title: `Start a task in ${r.title}`, repo: r.title }))
    const reviews = tasks
      .filter((t) => t.s === 'rev')
      .slice(0, 2)
      .map((t, n) => ({ ...cmdById('c-rev248'), id: 'c-rev-' + n, title: t.pr ? `Open the review for #${t.pr}` : `Open the review for “${t.title}”`, sub: `${t.title} · ${t.r}`, kw: `pull request review ${t.pr ?? ''} ${t.title}`, href: t.href }))
    const open = inboxQ.data?.open
    const cur = taskId ? [...tasks, ...own].find((t) => t.mine === taskId) : undefined
    const run = teamQ.data?.runs.find((r) => !r.parentRunId && (r.status === 'running' || r.status === 'queued'))
    const busy = Object.entries(teamQ.data?.agents ?? {})
      .filter(([, v]) => v === 'busy')
      .map(([k]) => AG[k as keyof typeof AG]?.name)
      .filter((x): x is string => !!x)
    const others = list.filter((w) => !w.current).map((w) => w.name)
    const cmds: CmdEntry[] = [
      ...startIn,
      cmdById('c-new'),
      ...reviews,
      c('c-ws', { sub: list.map((w) => w.name).join(', ') || 'Your workspaces' }),
      ...(team && admin ? [c('c-invite', { title: `Invite people to ${home}` })] : []),
      ...(cur ? [c('c-share', { sub: `A read-only link for people in ${home}`, href: undefined, act: 'share' as const })] : []),
      cmdById('c-theme'),
      c('c-inbox', { sub: open === undefined ? 'What waits on you' : open ? `${plural(open, 'thing')} waiting on you` : 'Nothing waiting on you' }),
      cmdById('c-board'),
      cmdById('c-analytics'),
      ...(admin ? [cmdById('c-admin')] : []),
      ...(cur && run ? [c('c-stop', { sub: `${cur.title} · work so far is kept` })] : []),
    ]

    // An empty box: your latest work, then what most likely comes next.
    const mineFirst = [...tasks.filter((t) => t.kw.endsWith('mine') && t.s !== 'done'), ...own, ...tasks.filter((t) => !t.kw.endsWith('mine'))]
    const jump = mineFirst.slice(0, 3)
    const suggest = [startIn[0], reviews[0], cmds.find((x) => x.id === 'c-ws'), cmds.find((x) => x.id === 'c-invite') ?? cmds.find((x) => x.id === 'c-new')].filter((x): x is CmdEntry => !!x)
    const goto = ['c-inbox', 'c-board', 'c-analytics', 'c-admin'].map((id) => cmds.find((x) => x.id === id)).filter((x): x is CmdEntry => !!x)

    // The switch-workspace page.
    const wsRows: (WsEntry | CmdEntry)[] = [
      ...list.map((w): WsEntry => {
        const you = w.role === 'owner' ? 'you are the owner' : w.role === 'admin' ? 'you are an admin' : `you are a ${w.role}`
        const box =
          w.kind === 'personal'
            ? [`Your own tasks and repositories. Nothing here is shared with ${others.filter((n) => n !== w.name).join(', ') || 'anyone'}.`]
            : w.current && res
              ? [
                  `${plural(res.groups.length, 'group')} · ${res.repos.length} ${res.repos.length === 1 ? 'repository' : 'repositories'}`,
                  billQ.data ? `${Math.round(billQ.data.used).toLocaleString('en-US')} of ${billQ.data.pool.toLocaleString('en-US')} hours used this month` : `${plural(w.members, 'member')}`,
                ]
              : [plural(w.members, 'member')]
        return {
          type: 'wsrow',
          id: 'ws-' + w.id,
          wid: w.id,
          title: w.name,
          sub: w.kind === 'team' ? `${planLabel(w.plan) || 'Team'} · ${plural(w.members, 'member')} · ${you}` : `${planLabel(w.plan) || 'Personal'} · just you`,
          kw: w.slug ?? '',
          cur: w.current,
          ws: w.kind,
          box,
        }
      }),
      CREATE_WS,
    ]

    // A sentence becomes a task: the repository its words name or point at,
    // else the one open on this page, else the one used most.
    const guess = (text: string): Guess => {
      const low = text.toLowerCase()
      const pick = (r: RepoEntry | undefined, why: string): Guess => (r ? { repo: r.title, full: r.full, from: full.get(r.full!.toLowerCase())?.from ?? 'main', why } : { repo: 'No repository', why: 'no repository is connected yet' })
      const named = repos.find((r) => low.includes(r.title.toLowerCase()) || low.includes(r.full!.toLowerCase()))
      if (named) return pick(named, 'named in your words')
      const words = (low.match(/[a-z0-9]+/g) ?? []).filter((w) => w.length > 3)
      for (const r of repos) {
        const parts = r.title.toLowerCase().split(/[^a-z0-9]+/).filter((p) => p.length > 3)
        const hit = words.find((w) => parts.some((p) => p.startsWith(w) || w.startsWith(p)))
        if (hit) return pick(r, `from “${hit}”`)
      }
      for (const r of repos) {
        const desc = (full.get(r.full!.toLowerCase())?.d ?? '').toLowerCase()
        const hit = desc && words.find((w) => new RegExp('\\b' + w.replace(/[^a-z0-9]/g, '')).test(desc))
        if (hit) return pick(r, `from “${hit}”`)
      }
      if (cur && byLabel.has(cur.r)) return pick(byLabel.get(cur.r), 'the repository you have open')
      return pick(repos[0], 'the repository you use most')
    }

    const all: Entry[] = [...tasks, ...own, ...repos, ...folks, ...settings, ...cmds]
    return { all, jump, suggest, goto, ws: wsRows, stop: cur && run ? { title: cur.title, agents: busy } : null, home, guess }
  }, [tasksQ.data, convQ.data, textQ.data, words, reposQ.data, membersQ.data, inboxQ.data, teamQ.data, billQ.data, ws, list, team, admin, taskId])

  const run = teamQ.data?.runs.find((r) => !r.parentRunId && (r.status === 'running' || r.status === 'queued'))
  return {
    pack,
    offline: tasksQ.isError && convQ.isError,
    loading: on && !!wid && tasksQ.isPending,
    retry: () => Promise.all([tasksQ.refetch(), convQ.refetch()]),
    stopRun: run?.id ?? null,
    taskId,
  }
}

/** First letter up, as a task's title reads. */
export const asTitle = cap
