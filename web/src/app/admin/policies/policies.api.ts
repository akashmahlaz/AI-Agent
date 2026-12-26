// The live workspace's policies from the server, mapped into the page's
// own shapes (policies.data). The page was built on module-level sample
// data (groups, people, repositories); in the live state those lists are
// filled in place with the workspace's, and the sample comes back for the
// other preview states.
import { useQuery } from '@tanstack/react-query'
import { api, post, ApiError } from '@/lib/api'
import type { OrgRole } from '@/app/org/data'
import { ACTS, DOMAINS, GBN, GN, GSIZE, ME, P, PEOPLE, PROV, RANK, REPOS, TODAY, type Exception, type Person, type Policy, type RuleId, type Val } from './policies.data'
import type { Verdict } from './policies.logic'

const LABEL: Record<string, string> = { anthropic: 'Anthropic', openai: 'OpenAI', google: 'Google AI Studio', bedrock: 'AWS Bedrock', azure: 'Azure OpenAI', vertex: 'Vertex AI' }
const ID: Record<string, string> = Object.fromEntries(Object.entries(LABEL).map(([k, v]) => [v, k]))
const ROLE: Record<string, OrgRole> = { owner: 'Owner', admin: 'Admin', member: 'Member', viewer: 'Viewer' }

export interface ApiGroup {
  id: string
  name: string
  colour: string
  leadId: string | null
  members: string[]
  repos: string[]
  own: Record<string, unknown>
}
export interface ApiPolicies {
  version: number
  kind: 'team' | 'personal'
  ws: Record<string, unknown>
  review: Record<string, string>
  groups: ApiGroup[]
  people: { id: string; name: string; email: string; role: string }[]
  exceptions: { id: string; person: string; rule: 'personTasks' | 'taskTime'; value: number; until: string; by: string | null; why: string }[]
  providers: string[]
  hosts: string[]
  saved: { at: string; by: string | null } | null
  canEdit: boolean
  me: string
}

export const policiesQuery = (ws: string) => ({
  queryKey: ['workspace', ws, 'policies'] as const,
  queryFn: () => api<ApiPolicies>(`/workspaces/${ws}/policies`),
})

const toLabels = (v: unknown) => (Array.isArray(v) ? v.map((p) => LABEL[p as string] ?? (p as string)) : v)
const toIds = (v: unknown) => (Array.isArray(v) ? v.map((p) => ID[p as string] ?? p) : v)

/** One rule's value, as the page holds it. */
function fromServer(rule: string, v: unknown): Val {
  if (rule === 'providers') return toLabels(v) as string[]
  return v as Val
}
function toServer(rule: string, v: Val | undefined): unknown {
  if (v === undefined) return null
  if (rule === 'providers') return toIds(v)
  return v
}

/** The page's Policy from the server's. */
export function toPolicy(d: ApiPolicies): Policy {
  const WS: Policy['WS'] = {}
  for (const [k, v] of Object.entries(d.ws)) WS[k as RuleId] = fromServer(k, v)
  const GP: Policy['GP'] = {}
  for (const g of d.groups) {
    const own: Policy['WS'] = { repos: g.repos }
    for (const [k, v] of Object.entries(g.own)) own[k as RuleId] = fromServer(k, v)
    GP[g.name] = own
  }
  return { WS, RV: { ...d.review }, GP }
}

const replace = <T,>(a: T[], items: T[]) => void a.splice(0, a.length, ...items)
const replaceObj = (o: Record<string, unknown>, n: Record<string, unknown>) => {
  for (const k of Object.keys(o)) delete o[k]
  Object.assign(o, n)
}

// What the module held before the live workspace replaced it.
const SAMPLE = {
  REPOS: [...REPOS],
  DOMAINS: [...DOMAINS],
  GN: [...GN],
  GBN: { ...GBN },
  GSIZE: { ...GSIZE },
  PEOPLE: [...PEOPLE],
  P: { ...P },
  PR: [...ACTS.pr.objs],
  TODAY: TODAY.getTime(),
  ME: { ...ME },
}

/** Puts the design's sample back (the other preview states). */
export function applySample() {
  replace(REPOS, SAMPLE.REPOS)
  replace(DOMAINS, SAMPLE.DOMAINS)
  replace(GN, SAMPLE.GN)
  replaceObj(GBN, SAMPLE.GBN)
  replaceObj(GSIZE, SAMPLE.GSIZE)
  replace(PEOPLE, SAMPLE.PEOPLE)
  replaceObj(P, SAMPLE.P)
  replace(ACTS.pr.objs as unknown as string[], SAMPLE.PR)
  TODAY.setTime(SAMPLE.TODAY)
  Object.assign(ME, SAMPLE.ME)
}

/** Fills the page's lists with the live workspace's; gives back its policy and exceptions. */
export function applyLive(d: ApiPolicies): { pol: Policy; X: Exception[] } {
  const repos = (d.ws.repos as string[] | undefined) ?? []
  replace(REPOS, repos)
  replace(DOMAINS, [...new Set([...d.hosts, ...((d.ws.network as string[] | undefined) ?? [])])])
  replace(PROV, d.providers.map((p) => LABEL[p] ?? p))
  replace(GN, d.groups.map((g) => g.name))
  const names = Object.fromEntries(d.people.map((p) => [p.id, p.name]))
  replaceObj(GBN, Object.fromEntries(d.groups.map((g) => [g.name, { id: g.id, n: g.name, c: g.colour, lead: g.leadId ? (names[g.leadId] ?? 'no one') : 'no one', repos: g.repos, d: '' }])))
  replaceObj(GSIZE, Object.fromEntries(d.groups.map((g) => [g.name, g.members.length])))
  const people: Person[] = d.people.map((p) => {
    const role = ROLE[p.role] ?? 'Member'
    const lead = d.groups.filter((g) => g.leadId === p.id).map((g) => g.name)
    return { id: p.id, name: p.name, first: p.name.split(/[\s@]/)[0] || p.name, mail: p.email, role, lead, groups: d.groups.filter((g) => g.members.includes(p.id)).map((g) => g.name), rank: Math.max(RANK[role]!, lead.length ? 2 : 0) }
  })
  replace(PEOPLE, people)
  replaceObj(P, Object.fromEntries(people.map((p) => [p.id, p])))
  // Pull requests into each repository's main branch, then release and feature branches.
  const first = repos[0] ?? 'repo'
  replace(ACTS.pr.objs as unknown as string[], [...repos.slice(0, 3).map((r) => `main@${r}`), `release/1.0@${first}`, `feature/next@${first}`])
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  TODAY.setTime(today.getTime())
  const me = P[d.me]
  Object.assign(ME, { id: d.me, first: me?.first ?? 'You', name: me?.name ?? 'You', role: me?.role ?? 'Admin', members: d.people.length })
  const X: Exception[] = d.exceptions.filter((x) => P[x.person]).map((x) => ({ id: x.id, person: x.person, rule: x.rule, value: x.value, until: x.until, by: x.by ?? 'an admin', why: x.why }))
  return { pol: toPolicy(d), X }
}

/** The changes to save, from the page's unsaved list. */
export function changesFor(d: ApiPolicies, saved: Policy, pol: Policy, dirty: string[]) {
  const gid = Object.fromEntries(d.groups.map((g) => [g.name, g.id]))
  const out: { scope: string; rule: string; repo?: string; value: unknown }[] = []
  for (const k of dirty) {
    const [sc = '', rule] = k.split('.') as [string, RuleId]
    if (sc === 'Workspace' && rule === 'review') {
      for (const r of Object.keys(pol.RV)) if (saved.RV[r] !== pol.RV[r]) out.push({ scope: 'ws', rule, repo: r, value: pol.RV[r] })
    } else if (sc === 'Workspace') out.push({ scope: 'ws', rule, value: toServer(rule, pol.WS[rule]) })
    else out.push({ scope: gid[sc]!, rule, value: toServer(rule, pol.GP[sc]?.[rule]) })
  }
  return out
}

export const policiesApi = {
  save: (ws: string, version: number, reason: string, changes: unknown[]) => api<{ version: number }>(`/workspaces/${ws}/policies`, { method: 'PUT', body: JSON.stringify({ version, reason, changes }) }),
  check: (ws: string, person: string, action: string, target: string) => post<Verdict>(`/workspaces/${ws}/policies/check`, { person, action, target: action === 'prov' ? (ID[target] ?? target) : target }),
  addException: (ws: string, x: Exception) => post<{ exception: ApiPolicies['exceptions'][number] }>(`/workspaces/${ws}/policies/exceptions`, { person: x.person, rule: x.rule, value: x.value, until: x.until, reason: x.why }),
  endException: (ws: string, id: string) => api(`/workspaces/${ws}/policies/exceptions/${id}`, { method: 'DELETE' }),
}

/** The server's version after a clash, so "Save again" applies both. */
export const clashVersion = (e: unknown) => (e instanceof ApiError && e.status === 409 ? (e.detail?.version as number | undefined) : undefined)

export function useLivePolicies(ws: string | undefined, on: boolean) {
  return useQuery({ ...policiesQuery(ws ?? ''), enabled: on && !!ws, staleTime: 30_000, refetchOnWindowFocus: false })
}
