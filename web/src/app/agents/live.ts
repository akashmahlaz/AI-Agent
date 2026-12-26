// The Agents page's server data: the workspace's team and custom agents
// (GET /agents), each repository's AGENTS.md (read through GitHub), and the
// calls behind saving an agent, adding and removing custom ones and opening
// the AGENTS.md pull request. Mapped into the page's own shapes
// (agents.data.ts); the built-in agents keep the design's words.
import { api, post } from '@/lib/api'
import { TEAM, type BuiltIn, type Custom, type Effort, type Kind, type MdState, type Route, type When, type Skill } from './agents.data'

interface ApiBuiltIn {
  k: string
  route: Route
  eff: Effort
  provider: string | null
  tasks: number
  opt: { on: boolean; num: number | null }
  extra: string
}
interface ApiCustom {
  k: string
  n: string
  c: string
  kind: Kind
  when: When
  glob: string
  repos: string[]
  route: Route
  eff: Effort
  on: boolean
  by: string
  tasks: number
  ins: string
}
export interface AgentsResponse {
  mode: 'team' | 'single'
  team: ApiBuiltIn[]
  customs: ApiCustom[]
  policy: string[]
  canEdit: boolean
}

export const agentsQuery = (ws: string) => ({
  queryKey: ['agents', ws] as const,
  queryFn: () => api<AgentsResponse>('/agents'),
})

export function toTeam(r: AgentsResponse): BuiltIn[] {
  return TEAM.map((a) => {
    const s = r.team.find((x) => x.k === a.k)
    if (!s) return structuredClone(a)
    return { ...structuredClone(a), route: s.route, eff: s.eff, tasks: s.tasks, extra: s.extra, opt: { ...a.opt, on: s.opt.on, ...(s.opt.num != null ? { num: s.opt.num } : {}) } }
  })
}

export const toCustoms = (r: AgentsResponse): Custom[] =>
  r.customs.map((c) => ({ k: c.k, n: c.n, c: c.c, kind: c.kind, when: c.when, glob: c.glob, repos: c.repos, route: c.route, eff: c.eff, on: c.on, by: c.by, tasks: c.tasks, extra: c.ins }))

/** A workspace skill as GET /skills gives it. */
export interface ApiSkill {
  id: string
  name: string
  trigger: string
  steps: string[]
  agents: string[]
  enabled: boolean
  uses: number
}
export const skillsQuery = (ws: string) => ({
  queryKey: ['skills', ws] as const,
  queryFn: () => api<{ skills: ApiSkill[] }>('/skills').then((r) => r.skills),
})
export const toSkill = (s: ApiSkill): Skill & { id: string } => ({ id: s.id, n: s.name, d: s.trigger, who: s.agents.join('') || 'C', src: 'Workspace', uses: s.uses, on: s.enabled })
export const skillsApi = {
  add: (s: { n: string; d: string; who: string; steps: string[] }) =>
    api<ApiSkill>('/skills', { method: 'POST', body: JSON.stringify({ name: s.n, trigger: s.d, steps: s.steps, agents: [...s.who] }) }),
  enable: (id: string, enabled: boolean) => api('/skills/' + id, { method: 'PATCH', body: JSON.stringify({ enabled }) }),
}

export const agentsApi = {
  saveBuiltIn: (k: string, v: { route: Route; eff: Effort; extra: string; num?: number; on?: boolean }) =>
    api(`/agents/${k}`, {
      method: 'PUT',
      body: JSON.stringify({ route: v.route, effort: v.eff, extra: v.extra, opt: v.num != null || v.on != null ? { num: v.num, on: v.on } : undefined }),
    }),
  saveCustom: (k: string, v: { route?: Route; eff?: Effort; extra?: string; on?: boolean }) =>
    api(`/agents/${k}`, { method: 'PUT', body: JSON.stringify({ route: v.route, effort: v.eff, instructions: v.extra, on: v.on }) }),
  add: (a: Omit<Custom, 'k' | 'on' | 'by' | 'tasks'>, repos: Record<string, string>) =>
    post<{ ok: boolean; key: string; handle: string }>('/agents', {
      name: a.n,
      kind: a.kind,
      colour: a.c,
      when: a.when,
      glob: a.glob,
      repos: a.repos.map((r) => repos[r] ?? r),
      route: a.route,
      effort: a.eff,
      instructions: a.extra,
    }),
  remove: (k: string) => api(`/agents/${k}`, { method: 'DELETE' }),
}

/** Each repository's AGENTS.md, keyed by the short name the tabs show. */
export async function readRules(full: string[]): Promise<Record<string, { st: MdState; t: string }>> {
  const out: Record<string, { st: MdState; t: string }> = {}
  await Promise.all(
    full.map(async (repo) => {
      const short = repo.split('/')[1] ?? repo
      try {
        const r = await api<{ state: 'ok' | 'none'; text: string }>(`/repos/${repo}/agents-md`)
        out[short] = { st: r.state === 'ok' ? 'ok' : 'none', t: r.text ?? '' }
      } catch {
        out[short] = { st: 'none', t: '' }
      }
    }),
  )
  // Tabs in the order the workspace lists its repositories.
  return Object.fromEntries(full.map((r) => r.split('/')[1] ?? r).filter((k) => out[k]).map((k) => [k, out[k]!]))
}

export const proposeRules = (repo: string, text: string) =>
  post<{ ok: boolean; number: number | null; url: string; branch: string }>(`/repos/${repo}/agents-md`, { text, title: 'Update AGENTS.md' })
