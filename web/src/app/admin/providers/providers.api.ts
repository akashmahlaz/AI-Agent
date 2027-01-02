// The live workspace's company keys from the server: the relay order,
// health, spend, the tasks running on each key, the rules. The page was
// built on module-level sample data (groups, repositories, running tasks);
// while the live state shows, those lists hold the workspace's own, and
// the sample comes back for the other preview states.
import { useQuery } from '@tanstack/react-query'
import { api, post } from '@/lib/api'
import { G, GROUPS, REPOS, type Group, type GroupId } from '@/app/org/data'
import { ALLG, BUDGET_ACTIONS, TASKS, type BudgetAction, type CompanyKey, type ProvId, type RunningTask } from './providers.data'

const P2: Record<string, ProvId> = { anthropic: 'an', openai: 'oa', google: 'go', endpoint: 'kh' }
export const PROV_ID: Record<ProvId, string> = { an: 'anthropic', oa: 'openai', go: 'google', kh: 'endpoint' }
const AT: Record<string, BudgetAction> = { next: BUDGET_ACTIONS[0], pause: BUDGET_ACTIONS[1], warn: BUDGET_ACTIONS[2] }
export const AT_ID = (a: BudgetAction) => (a === BUDGET_ACTIONS[1] ? 'pause' : a === BUDGET_ACTIONS[2] ? 'warn' : 'next')
export const ALL_FAIL = { pause: 'Pause tasks and tell whoever started them', hours: 'Go on with our models, on the plan’s credits' } as const

export interface ApiKey {
  id: string
  provider: string
  label: string
  tail: string
  baseUrl: string | null
  groups: string[]
  budget: number | null
  atBudget: string
  state: string
  addedBy: string | null
  addedOn: string
  health: { ok: boolean; status?: number; what?: string; reason?: string; since?: string }
  requests: number
  typicalMs: number | null
  spent: number | null
  running: number
}
export interface ApiProviders {
  keys: ApiKey[]
  tasks: { run: string; task: string; title: string; repo: string | null; group: string | null; groupId: string | null; key: string | null; pinned: boolean; waiting: string | null }[]
  tiles: { requests: number; handovers: number; longestPauseMs: number | null }
  rules: { pins: string[]; personalKeys: boolean; allFail: 'pause' | 'hours'; warnAt: number }
  groups: { id: string; name: string; colour: string }[]
  repos: string[]
}

/** Thirty days of measured health per provider, from the workspace's own requests. */
export interface ApiHealth {
  days: number
  providers: { provider: string; up: number; errors: number; cells: { day: string; requests: number; errors: number; typicalMs: number | null; downMinutes: number; state: 'ok' | 'slow' | 'down' }[] }[]
}
export const providersQuery = (ws: string) => ({
  queryKey: ['workspace', ws, 'providers'] as const,
  queryFn: async () => {
    const [o, health] = await Promise.all([api<ApiProviders>(`/workspaces/${ws}/providers/overview`), api<ApiHealth>(`/workspaces/${ws}/providers/health?days=30`).catch(() => null)])
    return { ...o, health }
  },
})
export const useLiveProviders = (ws: string | undefined, on: boolean) => useQuery({ ...providersQuery(ws ?? ''), enabled: on && !!ws, refetchOnWindowFocus: false })

const replace = <T,>(a: T[], items: T[]) => void a.splice(0, a.length, ...items)
const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })

const SAMPLE = { TASKS: [...TASKS], ALLG: [...ALLG], GROUPS: [...GROUPS], G: { ...G }, REPOS: [...REPOS] as string[] }

export function applySample() {
  replace(TASKS, SAMPLE.TASKS)
  replace(ALLG, SAMPLE.ALLG)
  replace(GROUPS, SAMPLE.GROUPS)
  for (const k of Object.keys(G)) delete (G as Record<string, Group>)[k]
  Object.assign(G, SAMPLE.G)
  replace(REPOS as unknown as string[], SAMPLE.REPOS)
}

export function toKey(k: ApiKey, all: GroupId[]): CompanyKey {
  return {
    id: k.id,
    p: P2[k.provider] ?? 'kh',
    label: k.provider === 'endpoint' ? (k.baseUrl ?? k.label).replace(/^https:\/\//, '').split('/')[0]! : k.label,
    tail: k.tail,
    by: k.addedBy ?? 'an admin',
    on: day.format(new Date(k.addedOn)),
    groups: (k.groups.length ? k.groups : all) as GroupId[],
    spend: k.spent ?? 0,
    bud: k.budget ?? 0,
    req: k.requests,
    at: AT[k.atBudget] ?? BUDGET_ACTIONS[0],
    lat: k.typicalMs ?? 0,
    up: '—',
  }
}

/** Fills the page's lists with the workspace's; gives back its keys, failing keys and pins. */
export function applyLive(d: ApiProviders & { health?: ApiHealth | null }) {
  const groups: Group[] = d.groups.map((g) => ({ id: g.id as GroupId, n: g.name, c: g.colour, lead: '', repos: [], d: '' }))
  replace(GROUPS, groups)
  for (const k of Object.keys(G)) delete (G as Record<string, Group>)[k]
  Object.assign(G, Object.fromEntries(groups.map((g) => [g.id, g])))
  replace(ALLG, groups.map((g) => g.id))
  replace(REPOS as unknown as string[], d.repos)
  const tasks: RunningTask[] = d.tasks.filter((t) => t.key || t.waiting).map((t, i) => ({ i, t: t.title, r: t.repo ?? '', g: (t.groupId ?? '') as GroupId, pin: t.pinned }))
  replace(TASKS, tasks)
  const keys = d.keys.map((k) => toKey(k, ALLG.slice()))
  const failed = d.keys.filter((k) => !k.health.ok).map((k) => k.id)
  return { keys, failed, pins: d.rules.pins }
}

export const providersApi = {
  check: (ws: string, provider: ProvId, key: string, baseUrl?: string) => post<{ ok: boolean; message: string }>(`/workspaces/${ws}/providers/keys/check`, { provider: PROV_ID[provider], key, baseUrl }),
  add: (ws: string, b: { provider: ProvId; label: string; key: string; baseUrl?: string; groups: string[]; budget: number | null; atBudget: string }) =>
    post<{ id: string }>(`/workspaces/${ws}/providers/keys`, { ...b, provider: PROV_ID[b.provider] }),
  checkSaved: (ws: string, id: string) => post<{ ok: boolean; message: string }>(`/workspaces/${ws}/providers/keys/${id}/check`, {}),
  order: (ws: string, ids: string[]) => api(`/workspaces/${ws}/providers/keys/order`, { method: 'PATCH', body: JSON.stringify({ ids }) }),
  remove: (ws: string, id: string) => api(`/workspaces/${ws}/providers/keys/${id}`, { method: 'DELETE' }),
  price: (ws: string, id: string, priceIn?: number, priceOut?: number) => api(`/workspaces/${ws}/providers/keys/${id}`, { method: 'PATCH', body: JSON.stringify({ priceIn, priceOut }) }),
  restore: (ws: string, id: string) => post(`/workspaces/${ws}/providers/keys/${id}/restore`, {}),
  rotate: (ws: string, id: string, key: string) => post<{ id: string; draining: number }>(`/workspaces/${ws}/providers/keys/${id}/rotate`, { key }),
  rules: (ws: string, b: Partial<ApiProviders['rules']>) => api<ApiProviders['rules']>(`/workspaces/${ws}/providers/rules`, { method: 'PUT', body: JSON.stringify(b) }),
  drill: (ws: string, key: string, how: string) => post<{ moves: { to: string | null }[]; waiting: number; admins: number }>(`/workspaces/${ws}/providers/drill`, { key, how }),
}
