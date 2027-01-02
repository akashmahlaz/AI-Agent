// The Automations page's server data (GET /automations) mapped into the
// page's own shapes, and the calls behind every change. Server ids become
// the page's small numbers (`uid` keeps the real one); the workspace's
// members join the approver menu and its repositories the repository menu.
import type { Credits } from '@/lib/usage'
import { api, post } from '@/lib/api'
import { ANY, APPR, EV, PR_BRANCH, REPO_CHOICES, type AgentSet, type ApproverId, type Automation, type Draft, type RunResult, type TrigId } from './automations.data'

interface ApiRun {
  at: string
  title: string
  actor: string
  result: RunResult
  why: string | null
  task: string | null
}
interface ApiAuto {
  id: string
  trig: TrigId
  p: string
  repo: string
  br: string
  ag: AgentSet
  appr: string
  on: boolean
  attn: string | null
  max: number
  hrs: number
  dup: boolean
  instr: string
  by: string
  at: string
  pausedAt: string | null
  runs: RunResult[]
  week: number
  recent: ApiRun[]
}
export interface AutosResponse {
  automations: ApiAuto[]
  stats: { runs: number; skipped: number; prs: number; people: number; credits: Credits }
  approvers: { id: string; name: string; role: string; group: string | null }[]
  canEdit: boolean
  mention: string
}

export const autosQuery = (ws: string) => ({
  queryKey: ['automations', ws] as const,
  queryFn: () => api<AutosResponse>('/automations'),
})

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
function when(iso: string) {
  const d = new Date(iso)
  const t = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false })
  const today = new Date()
  const y = new Date(Date.now() - 864e5)
  if (d.toDateString() === today.toDateString()) return `Today ${t}`
  if (d.toDateString() === y.toDateString()) return `Yesterday ${t}`
  return `${day(iso)} ${t}`
}
const short = (repo: string) => (repo === '*' ? ANY : (repo.split('/')[1] ?? repo))

/** The workspace's facts for the builder's menus (members, repositories). */
export function setFacts(r: AutosResponse, repos: string[]) {
  for (const a of r.approvers) {
    ;(APPR as Record<string, (typeof APPR)[ApproverId]>)[a.id] = {
      t: a.name,
      av: (a.name[0] ?? '?').toUpperCase(),
      g: 'g2',
      sub: a.group ? `${a.role === 'member' ? 'Member' : a.role === 'admin' ? 'Admin' : 'Owner'}, ${a.group}` : a.role === 'owner' ? 'Owner' : a.role === 'admin' ? 'Admin' : 'Member',
    }
  }
  if (repos.length) REPO_CHOICES.splice(0, REPO_CHOICES.length, ...repos.map(short), ANY)
}

export function toAutos(r: AutosResponse): Automation[] {
  return r.automations.map((a, i) => ({
    id: i + 1,
    uid: a.id,
    trig: a.trig,
    p: a.p,
    repo: short(a.repo),
    br: a.br,
    ag: a.ag,
    appr: (a.appr in APPR ? a.appr : 'trig') as ApproverId,
    on: a.on,
    attn: !!a.attn,
    runs: a.runs,
    week: a.week,
    max: a.max,
    hrs: a.hrs,
    dup: a.dup,
    by: a.by,
    at: day(a.at),
    instr: a.instr,
    recent: a.recent.map((x) => [when(x.at), x.title, x.actor, x.result, x.task ?? undefined, x.why ?? undefined]),
  }))
}

/** The builder's sentence as the server takes it. */
export const toBody = (a: Pick<Automation, 'trig' | 'p' | 'repo' | 'br' | 'ag' | 'appr' | 'instr' | 'max' | 'hrs' | 'dup'>, on?: boolean) => ({
  trig: a.trig,
  p: a.p,
  repo: a.repo === ANY ? '*' : a.repo,
  br: a.br === PR_BRANCH ? 'pull request' : a.br,
  ag: a.ag,
  appr: a.appr,
  instr: a.instr,
  max: a.max,
  hrs: a.hrs,
  dup: a.dup,
  on,
})

export const autoApi = {
  create: (body: ReturnType<typeof toBody>) => post<{ id: string }>('/automations', body),
  save: (id: string, body: ReturnType<typeof toBody>) => api(`/automations/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  toggle: (id: string, enabled: boolean) => api(`/automations/${id}`, { method: 'PATCH', body: JSON.stringify({ enabled }) }),
  remove: (id: string) => api(`/automations/${id}`, { method: 'DELETE' }),
  duplicate: (id: string) => post<{ id: string }>(`/automations/${id}/duplicate`, {}),
  run: (id: string) => post<{ runId?: string; task?: string; skipped?: string; failed?: string }>(`/automations/${id}/run`, {}),
}

/**
 * The dry run's event: the newest real one from the last 7 days, put in
 * the builder's place for it, with what the week would have cost.
 */
export async function loadDry(s: Draft) {
  const r = await post<{ event: { t: string; s: string; l: string | null } | null; week: [number, number] }>('/automations/dry-run', { trig: s.trig, p: s.p, repo: s.repo === ANY ? '*' : s.repo })
  const cur = EV[s.trig]
  EV[s.trig] = r.event
    ? { ...cur, t: r.event.t, s: r.event.s, l: r.event.l ?? cur.l, week: r.week }
    : { ...cur, t: s.trig === 'cron' ? 'Scheduled run' : 'No matching event in the last 7 days', s: s.trig === 'cron' ? 'The next one, on its schedule' : 'Nothing like it happened this week', week: r.week }
}
