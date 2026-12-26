// The live workspace's service accounts and personal API tokens from the
// server, in the page's shapes (tokens.data.ts), and the changes the page
// makes: create, rotate and revoke an account, revoke personal tokens.
import { api, post } from '@/lib/api'
import { short } from '@/app/org/api'
import type { PersonalToken, Rich, Scope, ServiceAccount, Use, UseIcon } from './tokens.data'

export interface ApiToken {
  id: string
  name: string
  last4: string
  createdAt: string
  lastUsedAt: string | null
  lastIp: string | null
  lastSource: string | null
  status: 'live' | 'grace'
  graceUntil: string | null
}

export interface ApiAccount {
  id: string
  name: string
  description: string
  group: { id: string | null; name: string | null }
  role: { key: string; id: string | null; name: string }
  repos: string[]
  scopes: Scope[]
  expiresAt: string
  createdAt: string
  createdBy: string | null
  tokens: ApiToken[]
  lastUsedAt: string | null
  lastIp: string | null
  lastSource: string | null
  calls: number[]
  uses: { source: string; calls: number; lastAt: string }[]
  recent: { at: string; action: string; text: string; failed: boolean; ip: string | null }[]
}

export interface ApiPersonal {
  id: string
  user: { id: string; name: string; email: string }
  name: string
  last4: string
  scopes: Scope[]
  createdAt: string
  lastUsedAt: string | null
  expiresAt: string
  state: 'live' | 'stopped' | 'ended' | 'revoked'
  memberStatus: string | null
}

export interface Made {
  token: string
  fingerprint: string
  account: ApiAccount | null
  oldStopsAt?: string | null
}

const DAY = 86_400_000
const short_ = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })
const full = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
const month = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric' })
const hm = new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', hour12: false })

/** "6 min ago", "2h ago", "Yesterday", "41 days ago", "Never". */
export function used(iso: string | null): string {
  if (!iso) return 'Never'
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000))
  if (m < 1) return 'just now'
  if (m < 60) return m + ' min ago'
  if (m < 1440) return Math.round(m / 60) + 'h ago'
  const d = Math.floor(m / 1440)
  return d === 1 ? 'Yesterday' : d + ' days ago'
}
const daysSince = (iso: string | null) => (iso ? Math.floor((Date.now() - Date.parse(iso)) / DAY) : Infinity)

/** The time column of "What it did recently": today's clock, else the day. */
function when(iso: string) {
  const d = new Date(iso)
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / DAY)
  if (days <= 0) return hm.format(d)
  if (days === 1) return 'Yesterday'
  if (days < 7) return d.toLocaleDateString('en-US', { weekday: 'short' })
  return short_.format(d)
}

/** The sentence with quoted names in bold, as the design draws them. */
function rich(text: string): Rich {
  const out: Rich = []
  const re = /\u201c[^\u201d]*\u201d/g
  let at = 0
  for (const m of text.matchAll(re)) {
    if (m.index! > at) out.push(text.slice(at, m.index))
    out.push({ b: m[0] })
    at = m.index! + m[0].length
  }
  if (at < text.length) out.push(text.slice(at))
  return out
}

const icon = (source: string): UseIcon => (/github/i.test(source) ? 'gh' : /automation|airflow/i.test(source) ? 'auto' : /schedule|cron/i.test(source) ? 'cal' : 'term')

/** The day labels under the 14-day chart, ending today. */
export function chartDays(): string[] {
  const at = (ago: number) => short_.format(new Date(Date.now() - ago * DAY))
  return [at(13), at(6), 'Today']
}

/** One server account as the page holds one. */
export function toAccount(a: ApiAccount, colour: (gid: string | null) => string): ServiceAccount {
  const left = Math.max(0, Math.ceil((Date.parse(a.expiresAt) - Date.now()) / DAY))
  const total = Math.max(1, Math.round((Date.parse(a.expiresAt) - Date.parse(a.createdAt)) / DAY))
  const quiet = daysSince(a.lastUsedAt ?? a.createdAt)
  const calls = a.calls.reduce((x, y) => x + y, 0)
  const from = [a.lastSource, a.lastIp].filter(Boolean).join(' · ') || 'No calls yet'
  const uses: Use[] = a.uses.map((u) => [icon(u.source), u.source, 'Last call ' + used(u.lastAt), u.calls + (u.calls === 1 ? ' call' : ' calls'), 'Last call ' + used(u.lastAt)])
  return {
    id: a.name,
    sid: a.id,
    ab: a.name.replace(/[^a-z0-9]/g, '').slice(0, 2),
    desc: a.description || 'Service account',
    g: a.group.id ?? '',
    gn: a.group.name ?? 'No group',
    gc: colour(a.group.id),
    owner: a.createdBy ?? 'Someone',
    created: short_.format(new Date(a.createdAt)),
    role: a.role.name,
    repos: a.repos.map(short),
    scopes: a.scopes,
    ends: full.format(new Date(a.expiresAt)),
    left,
    total,
    last: a.lastUsedAt ? used(a.lastUsedAt) : 'not yet',
    from,
    calls,
    spark: a.calls,
    st: a.lastUsedAt && quiet >= 30 ? 'off' : left <= 14 ? 'warn' : !a.lastUsedAt || daysSince(a.lastUsedAt) >= 1 ? 'idle' : '',
    quiet: a.lastUsedAt ? quiet : undefined,
    silent: a.lastUsedAt ? short_.format(new Date(a.lastUsedAt)) : undefined,
    tokens: a.tokens.map((t) => ({
      n: t.name,
      end: t.last4,
      created: short_.format(new Date(t.createdAt)),
      used: t.lastUsedAt ? used(t.lastUsedAt) : 'not yet',
      st: t.status,
      h: t.graceUntil ? Math.max(1, Math.ceil((Date.parse(t.graceUntil) - Date.now()) / 3_600_000)) : undefined,
    })),
    uses,
    log: a.recent.map((r) => [when(r.at), rich(r.text), r.ip ?? '—']),
  }
}

/** One server personal token as the page holds one; `i` keeps its place. */
export function toPersonal(p: ApiPersonal, i: number): PersonalToken {
  const stopped = p.state === 'stopped' || p.state === 'ended'
  const quiet = daysSince(p.lastUsedAt ?? p.createdAt) >= 30
  return {
    i,
    id: p.id,
    n: p.user.name,
    email: p.user.email,
    t: p.name,
    s: p.scopes,
    u: stopped ? (p.state === 'ended' ? 'Stopped · ended' : 'Stopped · ' + (p.memberStatus === 'suspended' ? 'suspended' : 'removed')) : used(p.lastUsedAt),
    e: stopped ? '—' : month.format(new Date(p.expiresAt)),
    k: stopped ? 2 : quiet ? 1 : 0,
    tail: p.last4,
  }
}

export interface TokensData {
  accounts: ApiAccount[]
  policy: { maxDays: number; maxOverlapHours: number }
}

export const tokensQuery = (ws: string) => ({
  queryKey: ['workspace', ws, 'service-accounts'] as const,
  queryFn: () => api<TokensData>(`/workspaces/${ws}/service-accounts`),
})
export const personalQuery = (ws: string) => ({
  queryKey: ['workspace', ws, 'personal-tokens'] as const,
  queryFn: () => api<{ tokens: ApiPersonal[] }>(`/workspaces/${ws}/personal-tokens`).then((r) => r.tokens),
})

const del = <T>(path: string, body?: unknown) => api<T>(path, { method: 'DELETE', body: body === undefined ? undefined : JSON.stringify(body) })

export const tokensApi = {
  create: (ws: string, body: { name: string; description?: string; groupId: string; role: string; repos: string[]; scopes: Scope[]; expiresInDays: number }) =>
    post<Made>(`/workspaces/${ws}/service-accounts`, body),
  rotate: (ws: string, sid: string, overlapHours: number) => post<Made>(`/workspaces/${ws}/service-accounts/${sid}/rotate`, { overlapHours }),
  revoke: (ws: string, sid: string, confirm: string) => del<{ ok: true; tokens: number }>(`/workspaces/${ws}/service-accounts/${sid}`, { confirm }),
  revokePersonal: (ws: string, tid: string) => del<{ ok: true }>(`/workspaces/${ws}/personal-tokens/${tid}`),
  revokeUnused: (ws: string) => post<{ revoked: number }>(`/workspaces/${ws}/personal-tokens/revoke-unused`, {}),
}

/** The design shows the fingerprint's first eight bytes, then an ellipsis. */
export const fpShort = (fp: string) => fp.split(':').slice(0, 8).join(':')
