// The live workspace's security settings from the server, in the page's
// shapes (security.data.ts), and the changes the page makes. The page puts
// what it loaded in a context; each section uses it when it's there and
// the design's sample when it isn't (the other preview states).
import { createContext, useContext } from 'react'
import { api, post } from '@/lib/api'
import { ago } from '@/app/org/api'
import type { Alert, DeviceKind, FeedItem, FeedKind, IpRange, Session } from './security.data'

export interface ApiRange {
  id: string
  cidr: string
  label: string
  addedBy: string | null
  addedAt: string
  signins: number
}

export interface ApiSecurity {
  workspace: string
  sessions: { maxHours: number | null; idleMinutes: number | null }
  allowlist: {
    enabled: boolean
    yourIp: string | null
    ranges: ApiRange[]
    blockedThisWeek: number
    blockedAddresses: number
  }
  devices: {
    managedOnly?: boolean
    viewOnlyUnmanaged?: boolean
    newDeviceEmail?: boolean
    phoneLock?: boolean
  }
  twoStep: {
    required: boolean
    methods: string[]
    people: number
    on: number
    missing: string[]
    signInMethods: { method: string; people: number }[]
  }
  alerts: {
    rules: {
      rule: string
      title: string
      detail: string
      enabled: boolean
      channels: string[]
      canFire: boolean
    }[]
    admins: number
    recent: {
      rule: string
      tone: FeedKind
      title: string
      detail: string
      at: string
    }[]
  }
}

export interface ApiSession {
  id: string
  user: { id: string; name: string | null; email: string }
  device: string
  kind: DeviceKind
  ip: string | null
  method: string | null
  createdAt: string
  lastSeenAt: string
  new: boolean
  me: boolean
}

export const securityQuery = (ws: string) => ({
  queryKey: ['workspace', ws, 'security'] as const,
  queryFn: () => api<ApiSecurity>(`/workspaces/${ws}/security`),
})
export const sessionsQuery = (ws: string) => ({
  queryKey: ['workspace', ws, 'sessions'] as const,
  queryFn: () => api<{ sessions: ApiSession[] }>(`/workspaces/${ws}/sessions`).then((r) => r.sessions),
})

/** A real person's latest day of actions (GET /workspaces/{id}/security/days). */
export interface ApiDay {
  id: string
  name: string
  role: string
  groups: string | null
  acts: { at: string; action: string; device: string | null }[]
}
export const daysQuery = (ws: string) => ({
  queryKey: ['workspace', ws, 'security-days'] as const,
  queryFn: () => api<{ people: ApiDay[] }>(`/workspaces/${ws}/security/days`).then((r) => r.people),
  staleTime: 5 * 60_000,
})

const send = <T>(method: string, path: string, body?: unknown) =>
  api<T>(path, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  })

export const secApi = {
  saveSessions: (ws: string, maxHours: number, idleMinutes: number) =>
    send('PATCH', `/workspaces/${ws}`, {
      sessionMaxHours: maxHours,
      sessionIdleMinutes: idleMinutes,
    }),
  setAllowlist: (ws: string, enabled: boolean) => send('PUT', `/workspaces/${ws}/security/ip-allowlist`, { enabled }),
  addRange: (ws: string, cidr: string, label: string) => post<{ id: string; cidr: string; label: string }>(`/workspaces/${ws}/security/ip-allowlist/ranges`, { cidr, label }),
  removeRange: (ws: string, id: string) => send('DELETE', `/workspaces/${ws}/security/ip-allowlist/ranges/${id}`),
  setDevices: (ws: string, body: Partial<ApiSecurity['devices']>) => send('PUT', `/workspaces/${ws}/security/devices`, body),
  setTwoStep: (ws: string, body: { required?: boolean; methods?: string[] }) => send('PUT', `/workspaces/${ws}/security/two-step`, body),
  remind: (ws: string) => post<{ reminded: number }>(`/workspaces/${ws}/security/two-step/remind`, {}),
  setAlert: (ws: string, rule: string, body: { enabled?: boolean; channels?: string[] }) => send('PATCH', `/workspaces/${ws}/security/alerts/${rule}`, body),
  signOut: (ws: string, sid: string) => send('DELETE', `/workspaces/${ws}/sessions/${sid}`),
  signOutAll: (ws: string, includeMe: boolean) =>
    post<{ ended: number }>(`/workspaces/${ws}/sessions/revoke-all`, {
      includeMe,
    }),
}

/** What the page loaded for the live workspace; null in the sample states. */
export interface Live {
  ws: string
  data: ApiSecurity
  sessions: ApiSession[]
  me: string | null
  refresh: () => void
}
export const LiveSecurity = createContext<Live | null>(null)
export const useLive = () => useContext(LiveSecurity)

const short = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
})

export function toRange(r: ApiRange): IpRange {
  return [r.cidr, r.label || 'Unnamed range', `${r.addedBy ?? 'Someone'}, ${short.format(new Date(r.addedAt))}`, r.signins]
}

const METHOD: Record<string, string> = {
  password: 'Password',
  google: 'Google',
  github: 'GitHub',
  oidc: 'Single sign-on',
}

/** "Today 9:02 am", "Mon", "Dec 22", as the design writes when someone signed in. */
function since(iso: string) {
  const d = new Date(iso)
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 86_400_000)
  if (days <= 0) return 'Today ' + d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase()
  if (days === 1) return 'Yesterday'
  if (days < 7) return d.toLocaleDateString('en-US', { weekday: 'short' })
  return short.format(d)
}
function last(iso: string) {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000)
  if (m < 2) return 'Now'
  if (m < 60) return m + ' min ago'
  if (m < 1440) return Math.round(m / 60) + 'h ago'
  return Math.round(m / 1440) + ' days ago'
}

export function toSession(s: ApiSession, i: number, me: string | null): Session {
  return {
    i,
    sid: s.id,
    n: s.user.name ?? s.user.email,
    you: s.user.id === me,
    d: s.device.replace(' on ', ' · '),
    k: s.kind,
    // No place lookup: the network address the session came from.
    loc: s.ip ?? 'Unknown address',
    since: since(s.createdAt),
    last: last(s.lastSeenAt),
    man: false,
    sub: 'Signed in with ' + (METHOD[s.method ?? ''] ?? 'a password').replace('Password', 'a password'),
    nw: s.new,
    me: s.me,
    flag: s.new ? 'New device' : undefined,
  }
}

const CH = ['email', 'slack', 'pagerduty'] as const
export function toAlerts(d: ApiSecurity): Alert[] {
  return d.alerts.rules.map((r) => [r.title, r.detail.replace('the workspace', d.workspace), CH.map((c) => (r.channels.includes(c) ? 1 : 0)) as Alert[2], r.enabled ? 1 : 0])
}
export const channelsOf = (ch: Alert[2]) => CH.filter((_, i) => ch[i])

export function toFeed(d: ApiSecurity): FeedItem[] {
  return d.alerts.recent.map((a) => [a.tone, a.title, a.detail, ago(a.at)])
}

/** The workspace's customer-managed key (GET /workspaces/{id}/kms). */
export interface ApiKms {
  connected: boolean
  keyArn?: string
  region?: string
  status?: 'ok' | 'failing'
  connectedAt?: string
  connectedBy?: string | null
  rotatedAt?: string | null
  rotation?: { enabled: boolean; days: number | null; next: string | null }
  lastTest?: { at: string | null; ok: boolean | null; ms: number | null; error: string | null; failedAt: string | null }
  passedThisWeek?: number
  policy: { principal: string | null; context: string }
}
/** One round trip: the three steps' times, or the step that failed and why. */
export type KmsTest = { ok: true; ms: [number, number, number]; total: number } | { ok: false; step: number; error: string; message: string }

export const kmsQuery = (ws: string) => ({
  queryKey: ['workspace', ws, 'kms'] as const,
  queryFn: () => api<ApiKms>(`/workspaces/${ws}/kms`),
})
export const kmsApi = {
  connect: (ws: string, keyArn: string, provider: string) => post<{ connected: boolean; test: KmsTest }>(`/workspaces/${ws}/kms`, { keyArn, provider }),
  test: (ws: string) => post<KmsTest>(`/workspaces/${ws}/kms/test`, {}),
  rotate: (ws: string) => post<{ ok: boolean }>(`/workspaces/${ws}/kms/rotate`, {}),
  disconnect: (ws: string) => send<{ ok: boolean }>('DELETE', `/workspaces/${ws}/kms`),
}
