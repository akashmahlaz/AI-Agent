// The Integrations page's server data (GET /integrations, the gate's log)
// merged into the page's directory, and the calls behind each change.
import { api, post } from '@/lib/api'
import { TRIG, type TrigId } from '@/app/automations/automations.data'
import { NAME } from '@/lib/brand'
import { INT, type Integration, type LogLine, type Perm } from './integrations.data'
import type { GateReq } from './gate'

interface ApiPerm {
  key: string
  d: 'in' | 'out'
  t: string
  s: string
  lock: string | null
  on: boolean
}
interface ApiInt {
  id: string
  status: 'on' | 'off' | 'attn'
  by: string | null
  at: string | null
  attention: string | null
  account: string | null
  scope: string[]
  perms: ApiPerm[]
  never: string[]
  stats: [number, number, number]
  deps: string[]
  connectable: boolean
}
export interface IntsResponse {
  integrations: ApiInt[]
  canEdit: boolean
  waiting: string[]
}
export interface GateRow {
  id: string
  agent: string | null
  provider: string
  text: string
  ok: boolean
  why: string
  at: string
}

export const intsQuery = (ws: string) => ({ queryKey: ['integrations', ws] as const, queryFn: () => api<IntsResponse>('/integrations') })
export const gateQuery = (ws: string) => ({ queryKey: ['gate-log', ws] as const, queryFn: () => api<{ log: GateRow[] }>('/integrations/gate/log?limit=20').then((r) => r.log) })

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
/** Each permission's key on the server, by tool, in the sheet's order. */
export const permKeys: Record<string, string[]> = {}

/** The directory, with the tools the server knows replaced by their real state. */
/** The catalogue before the workspace's own tools load: nothing connected. */
export const blankList = (): Integration[] =>
  INT.map((d) => ({ ...structuredClone(d), st: d.st === 'on' || d.st === 'attn' ? 'off' : d.st, by: undefined, stats: undefined, deps: undefined }))

export function toList(r: IntsResponse, repos: string[]): Integration[] {
  return INT.map((d) => {
    const x = structuredClone(d)
    const s = r.integrations.find((i) => i.id === x.id)
    if (!s) {
      // Not built here yet: never shown as connected, and nothing about it invented.
      if (x.st === 'on' || x.st === 'attn') x.st = 'off'
      x.by = undefined
      x.stats = undefined
      x.deps = undefined
      if (!x.yes && x.perms) {
        x.yes = x.perms.filter((p) => p.d === 'out' || p.lock).map((p) => p.t)
        x.no = x.never
      }
      x.notify = r.waiting.includes(x.id)
      return x
    }
    permKeys[x.id] = s.perms.map((p) => p.key)
    x.st = s.status
    x.by = s.by && s.at ? `Connected by ${s.by} on ${day(s.at)}${s.account ? ` · ${s.account}` : ''}${s.attention ? ` · ${s.attention}` : ''}` : s.account ? `Connected as ${s.account}` : undefined
    x.perms = s.perms.map((p): Perm => ({ d: p.d, t: p.t, s: p.s, on: p.on, lock: p.lock }))
    x.never = s.never
    x.stats = s.stats
    x.deps = s.deps.map((k) => {
      const [t, ...p] = k.split(':')
      const tr = TRIG[t as TrigId]
      return tr ? tr.short(p.join(':'), NAME) : k
    })
    if (x.scope) {
      const list = x.id === 'github' ? s.scope.map((r) => r.split('/')[1] ?? r) : s.scope
      const all = x.id === 'github' ? repos.map((r) => r.split('/')[1] ?? r) : x.scope.more
      x.scope = { ...x.scope, list, more: all.filter((m) => !list.includes(m)) }
    }
    if (!s.connectable && x.st === 'off' && !x.hook) x.fail = false
    return x
  })
}

/** The gate's real requests, for its replay, and its log. */
export function toGate(rows: GateRow[]): { script: GateReq[]; seed: LogLine[] } {
  const AG: Record<string, string> = { P: 'Planner', C: 'Coder', T: 'Tester', R: 'Reviewer' }
  const script = rows.slice(0, 5).reverse().map((r) => ({
    a: (r.agent ?? 'C') as GateReq['a'],
    to: r.provider,
    txt: r.text,
    ok: r.ok,
    why: r.why,
    log: `${AG[r.agent ?? ''] ?? 'An agent'} ${r.ok ? '' : 'asked to '}${r.text.charAt(0).toLowerCase()}${r.text.slice(1)}`,
  }))
  const seed = rows.slice(0, 4).map((r, i) => ({
    ts: new Date(r.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false }),
    ok: r.ok,
    text: `${AG[r.agent ?? ''] ?? 'An agent'}: ${r.text}`,
    key: -(i + 1),
  }))
  return { script, seed }
}

export const intApi = {
  save: (id: string, perms: boolean[], scope: string[]) => {
    const keys = permKeys[id] ?? []
    const permissions = Object.fromEntries(keys.map((k, i) => [k, perms[i] ?? true]))
    return api(`/integrations/${id}`, { method: 'PUT', body: JSON.stringify({ permissions, scope }) })
  },
  disconnect: (id: string) => (id === 'github' ? post('/integrations/github/disconnect', {}) : api(`/integrations/${id}`, { method: 'DELETE' })),
  oauth: (id: string) => api<{ url: string }>(`/integrations/${id}/connect`),
  webhook: async (url: string, events: string[]) => {
    const keys: Record<string, string> = { 'Task started': 'task.started', 'Ready for review': 'task.ready_for_review', 'Pull request opened': 'pull_request.opened', 'Task failed': 'task.failed' }
    const h = await post<{ id: string; secret: string }>('/webhooks', { url, events: events.map((e) => keys[e] ?? e) })
    const t = await post<{ ok: boolean; status?: number }>(`/webhooks/${h.id}/test`, {})
    return { status: t.status, secret: h.secret }
  },
  notify: (provider: string) => post('/integrations/notify', { provider }),
  request: (tool: string, what: string) => post('/integrations/requests', { tool, what }),
}
