// The repositories pages' server data (GET /repos, GET /repos/{owner}/{name})
// turned into the shapes the design draws (repos.data.ts), and the calls
// behind connect, disconnect and access requests. Real groups join the
// shared org groups (G) under their ids, so the pages' lookups keep working.
import { api, post } from '@/lib/api'
import { G, type GroupId } from '@/app/org/data'
import type { AccessReq, EnvState, NotConnected, PrRow, RepoInfo, ReviewRule, TaskRow } from './repos.data'

interface ApiGroup {
  id: string
  n: string
  c: string
  lead: string | null
}
interface ApiRepo {
  repo: string
  name: string
  groups: ApiGroup[]
  lang: string | null
  d: string | null
  env: EnvState
  envAt: string | null
  envHost: string | null
  sp: number[]
  month: number
  last: { title: string; at: string } | null
  review: ReviewRule
  canStart: boolean
  requested: boolean
}
export interface ReposResponse {
  repos: ApiRepo[]
  notConnected: { repo: string; name: string; d: string | null; lang: string | null; archived: boolean }[]
  githubError: boolean
  myGroups: string[]
  github: { account: string | null; manageUrl: string | null; connected: boolean }
  canConnect: boolean
}
interface ApiTask {
  id: string
  title: string
  state: string
  who: string
  added: number
  removed: number
  at: string
  started: string
}
export interface HomeResponse {
  repo: string
  github: { url: string; lang: string | null; d: string | null; defaultBranch: string } | null
  githubError: boolean
  rules: string | null
  month: number
  running: ApiTask[]
  ready: ApiTask[]
  done: ApiTask[]
  prs: { number: number; title: string; state: string | null; url: string | null; mergedAt: string | null; who: string; added: number; removed: number; task: string }[]
  env: { status: string; cacheOn: boolean; sizeBytes: number | null } | null
  builds: { ok: boolean; cache: string; at: string; host: string | null; step: string | null }[]
  groups: (ApiGroup & { people: number; faces: string[] })[]
  requests: { id: string; who: string; group: string | null; why: string; days: number; at: string }[]
  protected: [string, string][]
  canStart: boolean
  canDecide: boolean
  canConnect: boolean
  requested: boolean
}

/** What the server adds that the sample shape has no place for, by short name. */
export interface Extra {
  full: string
  can: boolean
  asked: boolean
  /** Task ids by title; access request ids by who. */
  ids: Record<string, string>
  reqIds: Record<string, string>
  /** How long each asker asked for (0 until removed), by who. */
  reqDays?: Record<string, number>
  url?: string
  /** AGENTS.md as read from GitHub; null when the repository has none. */
  rules?: string | null
  envHost?: string | null
  builds?: boolean[]
  people?: Record<string, { count: number; faces: string[] }>
}

export const reposQuery = (ws: string) => ({ queryKey: ['repos', ws] as const, queryFn: () => api<ReposResponse>('/repos') })
export const homeQuery = (ws: string, full: string) => ({
  queryKey: ['repo-home', ws, full] as const,
  queryFn: () => api<HomeResponse>(`/repos/${full}`),
})

const pad = (n: number) => String(n).padStart(2, '0')
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString()
const monthDay = (d: Date) => d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
/** "today 10:42", "yesterday 18:20", "Dec 22". */
export function when(iso: string | null | undefined) {
  if (!iso) return ''
  const d = new Date(iso)
  const now = new Date()
  const y = new Date(now)
  y.setDate(now.getDate() - 1)
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`
  if (sameDay(d, now)) return 'today ' + hm
  if (sameDay(d, y)) return 'yesterday ' + hm
  return monthDay(d)
}
/** "4 min ago", "2h ago", "Yesterday", "3 days ago", "Dec 22". */
export function ago(iso: string | null | undefined) {
  if (!iso) return ''
  const s = (Date.now() - new Date(iso).getTime()) / 1000
  if (s < 60) return 'Just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  if (s < 172800) return 'Yesterday'
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} days ago`
  return monthDay(new Date(iso))
}
const short = (iso: string) => {
  const s = (Date.now() - new Date(iso).getTime()) / 1000
  if (s < 3600) return `${Math.max(1, Math.floor(s / 60))}m`
  if (s < 86400) return `${Math.floor(s / 3600)}h`
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d`
  return monthDay(new Date(iso))
}
const size = (b: number | null | undefined) => (b == null ? '—' : b >= 1e9 ? (b / 1e9).toFixed(1) + ' GB' : Math.round(b / 1e6) + ' MB')

/** Real groups join the org's lookup table under their ids. */
function addGroups(gs: ApiGroup[]): GroupId[] {
  return gs.map((g) => {
    const old = G[g.id as GroupId]
    G[g.id as GroupId] = { id: g.id as GroupId, n: g.n, c: g.c, lead: g.lead ?? old?.lead ?? 'an admin', repos: old?.repos ?? [], d: old?.d ?? '' }
    return g.id as GroupId
  })
}

const BASE_PROT: [string, string][] = [
  ['main', 'Workspace'],
  ['release/*', 'Workspace'],
]

/** GET /repos → the store's connected list and what GitHub can see. */
export function fromList(r: ReposResponse) {
  const repos: Record<string, RepoInfo> = {}
  const extra: Record<string, Extra> = {}
  for (const x of r.repos) {
    const lang = x.lang ?? 'Unknown'
    repos[x.name] = {
      lang, d: x.d ?? '', groups: addGroups(x.groups), review: x.review, env: x.env,
      envWhen: x.env === 'fail' ? 'since ' + when(x.envAt) : when(x.envAt), size: '—', hit: 0, stack: lang, tasks: x.month,
      last: ago(x.last?.at) || '—', lastWhat: x.last?.title ?? 'No tasks yet', prot: BASE_PROT, seed: 1,
      running: [], ready: [], done: [], prs: [], reqs: [], sp: x.sp,
    }
    extra[x.name] = { full: x.repo, can: x.canStart, asked: x.requested, ids: {}, reqIds: {}, envHost: x.envHost }
  }
  const nc: NotConnected[] = r.notConnected.map((n) => [n.name, n.d ?? '', n.lang ?? 'Unknown', n.archived])
  const ncFull = Object.fromEntries(r.notConnected.map((n) => [n.name, n.repo]))
  return { repos, extra, nc, ncFull }
}

const row = (t: ApiTask): TaskRow => [t.title, t.who, short(t.at), 'run']

/** GET /repos/{owner}/{name} → the repository's home, on top of its list row. */
export function fromHome(base: RepoInfo, h: HomeResponse): { info: RepoInfo; extra: Partial<Extra> } {
  const ids: Record<string, string> = {}
  for (const t of [...h.running, ...h.ready, ...h.done]) ids[t.title] = t.id
  const prs: PrRow[] = h.prs.map((p) => {
    const st: PrRow[2] = p.mergedAt || p.state === 'merged' ? 'merged' : p.state === 'closed' ? 'closed' : 'open'
    const note =
      st === 'merged'
        ? `Merged · ${monthDay(new Date(p.mergedAt ?? Date.now()))} · +${p.added} −${p.removed}`
        : st === 'closed'
          ? `Closed · opened by ${p.who}`
          : `Opened by ${p.who} · +${p.added} −${p.removed}`
    ids['#' + p.number] = p.task
    return ['#' + p.number, p.title, st, note]
  })
  const reqIds: Record<string, string> = {}
  const reqDays: Record<string, number> = {}
  const reqs: AccessReq[] = h.requests.map((q) => {
    reqIds[q.who] = q.id
    reqDays[q.who] = q.days
    return [q.who, q.group ?? 'no group', q.why || 'No reason given.', ago(q.at)]
  })
  const hits = h.builds.filter((b) => b.cache === 'hit').length
  const people: Extra['people'] = {}
  for (const g of h.groups) people[g.id] = { count: g.people, faces: g.faces }
  const lang = h.github?.lang ?? base.lang
  return {
    info: {
      ...base,
      lang, d: h.github?.d ?? base.d, groups: addGroups(h.groups), tasks: h.month,
      env: h.env ? (h.env.status === 'ok' || h.env.status === 'fail' ? (h.env.status as EnvState) : 'none') : 'none',
      size: size(h.env?.sizeBytes), hit: h.builds.length ? Math.round((hits / h.builds.length) * 100) : 0,
      envWhen: h.builds[0] ? (h.builds[0].ok ? when(h.builds[0].at) : 'since ' + when(h.builds[0].at)) : base.envWhen,
      prot: h.protected, running: h.running.map(row),
      ready: h.ready.map((t) => [t.title, t.who, '+' + t.added, '−' + t.removed]),
      done: h.done.map((t) => [t.title, t.who, short(t.at)]),
      prs, reqs,
    },
    extra: {
      can: h.canStart, asked: h.requested, ids, reqIds, reqDays, url: h.github?.url, rules: h.rules,
      envHost: h.builds.find((b) => !b.ok)?.host ?? null,
      builds: h.builds.map((b) => !b.ok).reverse(),
      people,
    },
  }
}

export const reposApi = {
  connect: (repo: string, groups: string[]) => post<{ ok: boolean }>('/repos', { repo, groups }),
  disconnect: (full: string) => api<{ ok: boolean; stopped: number; groups: string[] }>(`/repos/${full}`, { method: 'DELETE' }),
  ask: (full: string, why: string, days: number) => post<{ id: string }>(`/repos/${full}/access-requests`, { why, days }),
  withdraw: (id: string) => api<{ ok: boolean }>(`/access-requests/${id}`, { method: 'DELETE' }),
  approve: (id: string, days: number) => post<{ ok: boolean; until: string }>(`/access-requests/${id}/approve`, { days }),
  decline: (id: string) => post<{ ok: boolean }>(`/access-requests/${id}/decline`, {}),
}
