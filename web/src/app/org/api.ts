// The server's workspaces, members, groups, roles, invites and audit
// events, as TanStack Query options, plus the mapping into the shapes the
// pages were built on (@/app/org/data). Pages keep their looks; only the
// data under them changes.
import { api, post, ApiError } from '@/lib/api'
import type { MemberStatus, OrgRole, SignIn } from './data'

export type Role = 'owner' | 'admin' | 'member' | 'viewer'

export interface Ws {
  id: string
  kind: 'personal' | 'team'
  name: string
  slug: string | null
  plan: string
  role: Role
  members: number
  enterpriseId: string | null
  current: boolean
}

export interface WsMe {
  role: Role
  customRole: { id: string; name: string } | null
  permissions: string[]
  admin: boolean
  kind: 'personal' | 'team'
}

export interface WsDetail {
  id: string
  kind: 'personal' | 'team'
  name: string
  slug: string | null
  plan: string
  emailDomain: string | null
  billingEmail: string | null
  enterprise: { id: string; name: string } | null
  members: number
  suspended: number
  groups: number
  pendingInvites: number
  ownerName: string | null
  sessionIdleMinutes: number | null
  sessionMaxHours: number | null
  createdAt: string
  openedAt: string | null
  me: WsMe
}

export interface ApiMember {
  id: string
  email: string
  name: string
  avatar: string | null
  role: Role
  customRole: { id: string; name: string; expiresAt: string | null } | null
  status: 'active' | 'suspended'
  joinedAt: string
  lastActiveAt: string | null
  groups: string[]
  signIn: 'google' | 'password' | 'github'
  sessions: number
  tasks: number
  /** Pull requests of theirs merged this month. */
  merged: number
  /** Added by the identity provider over SCIM. */
  provisioned: boolean
  hours: number
}

export interface ApiGroup {
  id: string
  name: string
  colour: string
  description: string
  leadId: string | null
  idpGroup: string | null
  members: string[]
  repos: string[]
  hours: number
}

export interface ApiInvite {
  id: string
  email: string
  role: Exclude<Role, 'owner'>
  groups: string[]
  invitedBy: { id: string | null; name: string | null }
  status: 'pending' | 'bounced' | 'expired'
  sentAt: string
  expiresAt: string
  external: boolean
}

export interface ApiRole {
  id: string
  name: string
  colour?: string
  description?: string
  builtIn: boolean
  permissions: string[]
  accessEndsDays?: number | null
  signIn?: 'sso' | 'sso_or_github'
  people: string[]
}

export interface ApiEvent {
  id: string
  kind: string
  actorKind: 'person' | 'agent' | 'system' | 'service_account'
  actorId: string | null
  actorName: string | null
  targetType: string | null
  targetId: string | null
  targetLabel: string | null
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
  createdAt: string
}

// ---------- queries

const LIST_CACHE = 'lc-workspaces'

/** The last list seen, so the switcher draws at once on the next load. */
export function cachedWorkspaces(): { workspaces: Ws[]; currentId: string } | undefined {
  try {
    return JSON.parse(localStorage.getItem(LIST_CACHE) ?? 'null') ?? undefined
  } catch {
    return undefined
  }
}

export const workspacesQuery = {
  queryKey: ['workspaces'] as const,
  queryFn: async () => {
    const r = await api<{ workspaces: Ws[]; currentId: string }>('/workspaces')
    try {
      localStorage.setItem(LIST_CACHE, JSON.stringify(r))
    } catch {
      /* private mode */
    }
    return r
  },
  staleTime: 60_000,
}

export const workspaceQuery = (id: string) => ({
  queryKey: ['workspace', id] as const,
  queryFn: () => api<WsDetail>(`/workspaces/${id}`),
})
export const membersQuery = (id: string) => ({
  queryKey: ['workspace', id, 'members'] as const,
  queryFn: () => api<{ members: ApiMember[] }>(`/workspaces/${id}/members`).then((r) => r.members),
})
export const groupsQuery = (id: string) => ({
  queryKey: ['workspace', id, 'groups'] as const,
  queryFn: () => api<{ groups: ApiGroup[]; repos: string[] }>(`/workspaces/${id}/groups`),
})
export const invitesQuery = (id: string) => ({
  queryKey: ['workspace', id, 'invites'] as const,
  queryFn: () => api<{ invites: ApiInvite[] }>(`/workspaces/${id}/invites`).then((r) => r.invites),
})
export const rolesQuery = (id: string) => ({
  queryKey: ['workspace', id, 'roles'] as const,
  queryFn: () => api<{ catalogue: { key: string; area: string; risk: number }[]; roles: ApiRole[] }>(`/workspaces/${id}/roles`),
})
export const auditQuery = (id: string, actor?: string, limit = 20) => ({
  queryKey: ['workspace', id, 'audit', actor ?? '', limit] as const,
  queryFn: () =>
    api<{ events: ApiEvent[] }>(`/workspaces/${id}/audit?limit=${limit}${actor ? '&actor=' + actor : ''}`).then((r) => r.events),
})
export interface Overview {
  workspace: WsDetail
  hoursUsed: number
  running: number
  pendingInvites: ApiInvite[]
  events: ApiEvent[]
  /** The live board: groups with this month's hours, and tasks working or ready. */
  board: {
    groups: { id: string; n: string; c: string; hours: number }[]
    tasks: { id: string; t: string; r: string; by: string; g: string | null; m: number; st: 'run' | 'ready'; busy: string[] }[]
    mergedThisMonth: number
  }
  /** What needs an admin now (snoozed items left out). */
  needs: {
    net?: { repo: string; host: string }
    rev?: { repos: string[] }
    sso?: { count: number; provider: string | null }
  }
  cards: { sso: string; policies: string; policiesWarn: boolean; audit: string }
}
export const overviewQuery = (id: string) => ({
  queryKey: ['workspace', id, 'overview'] as const,
  queryFn: () => api<Overview>(`/workspaces/${id}/overview`),
})

export interface EntWs {
  id: string
  name: string
  slug: string | null
  location: string | null
  plan: string
  members: number
  groups: number
  repos: number
  ownerName: string | null
  /** Used this month. */
  credits: number
  current: boolean
  myRole: Role | null
  canOpen: boolean
}
export const enterpriseQuery = {
  queryKey: ['enterprise'] as const,
  queryFn: () => api<{ enterprise: { id: string; name: string } | null; workspaces: EntWs[] }>('/enterprise'),
}

// ---------- changes

const send = <T>(method: string, path: string, body?: unknown) =>
  api<T>(path, { method, body: body === undefined ? undefined : JSON.stringify(body) })

export const wsApi = {
  switchTo: (id: string) => post<{ currentId: string }>(`/workspaces/${id}/switch`, {}),
  open: (id: string) => post<{ invitesSent: number }>(`/workspaces/${id}/open`, {}),
  create: (body: unknown) => post<{ id: string; slug: string; name: string; groups: { id: string; name: string }[]; invites: number }>('/workspaces', body),
  update: (id: string, body: Record<string, unknown>) => send<WsDetail>('PATCH', `/workspaces/${id}`, body),
  slugAvailable: (slug: string) => api<{ slug: string; available: boolean; reason: string | null }>(`/workspaces/slug-available?slug=${encodeURIComponent(slug)}`),
  setRoles: (ws: string, ids: string[], role: Role) => post(`/workspaces/${ws}/members/role`, { ids, role }),
  suspend: (ws: string, ids: string[]) => post(`/workspaces/${ws}/members/suspend`, { ids }),
  restore: (ws: string, ids: string[]) => post(`/workspaces/${ws}/members/restore`, { ids }),
  remove: (ws: string, ids: string[]) => post(`/workspaces/${ws}/members/remove`, { ids }),
  signOut: (ws: string, uid: string) => post(`/workspaces/${ws}/members/${uid}/sessions/revoke`, {}),
  transfer: (ws: string, to: string) => post(`/workspaces/${ws}/ownership/transfer`, { to }),
  confirmTransfer: (token: string) => post<{ ownerName: string }>('/ownership/confirm', { token }),
  createGroup: (ws: string, body: { name: string; leadId?: string | null; repos: string[]; colour?: string }) => post<{ id: string; name: string }>(`/workspaces/${ws}/groups`, body),
  updateGroup: (ws: string, gid: string, body: { name?: string; leadId?: string | null; repos?: string[] }) => send('PATCH', `/workspaces/${ws}/groups/${gid}`, body),
  addToGroup: (ws: string, gid: string, ids: string[]) => post<{ added: string[] }>(`/workspaces/${ws}/groups/${gid}/members`, { ids }),
  removeFromGroup: (ws: string, gid: string, ids: string[]) => post(`/workspaces/${ws}/groups/${gid}/members/remove`, { ids }),
  createRole: (ws: string, body: unknown) => post<ApiRole>(`/workspaces/${ws}/roles`, body),
  updateRole: (ws: string, rid: string, body: unknown) => send<ApiRole>('PATCH', `/workspaces/${ws}/roles/${rid}`, body),
  invite: (ws: string, emails: string[], role: Role, groups: string[]) =>
    post<{ sent: number; refreshed: number; skipped: { email: string; reason: string }[] }>(`/workspaces/${ws}/invites`, { emails, role, groups }),
  resendAll: (ws: string) => post<{ resent: number }>(`/workspaces/${ws}/invites/resend`, {}),
  resend: (ws: string, iid: string) => post(`/workspaces/${ws}/invites/${iid}/resend`, {}),
  fixInvite: (ws: string, iid: string, email: string) => send('PATCH', `/workspaces/${ws}/invites/${iid}`, { email }),
  revokeInvite: (ws: string, iid: string) => send('DELETE', `/workspaces/${ws}/invites/${iid}`),
  restoreInvite: (ws: string, iid: string) => post(`/workspaces/${ws}/invites/${iid}/restore`, {}),
  inviteLink: (ws: string, iid: string) => api<{ url: string }>(`/workspaces/${ws}/invites/${iid}/link`),
  csvUrl: (ws: string) => `/workspaces/${ws}/members.csv`,
}

export const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Try again.')

// ---------- into the pages' shapes

export const ORG_ROLE: Record<Role, OrgRole> = { owner: 'Owner', admin: 'Admin', member: 'Member', viewer: 'Viewer' }
export const ROLE_KEY: Record<OrgRole, Role> = { Owner: 'owner', Admin: 'admin', Member: 'member', Viewer: 'viewer' }

const minutesSince = (iso: string | null) => (iso ? Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000)) : 99_999)
const MONTH = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric' })
const DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' })

// The pages number people; the server names them by id. One number per id
// for the life of the page, so selections survive a refetch.
const nums = new Map<string, number>()
const ids: string[] = []
export const numOf = (uuid: string) => {
  let n = nums.get(uuid)
  if (n === undefined) {
    n = ids.length
    nums.set(uuid, n)
    ids.push(uuid)
  }
  return n
}
export const uuidOf = (n: number) => ids[n]!

/** A server member as the members page holds one. */
export function toPerson(m: ApiMember) {
  const joinedDays = (Date.now() - Date.parse(m.joinedAt)) / 86_400_000
  const status: MemberStatus = m.status === 'suspended' ? 'suspended' : joinedDays < 7 ? 'new' : 'active'
  // Single sign-on comes later; everyone else keeps the design's mark.
  const signin: SignIn = m.signIn === 'github' ? 'github' : 'okta'
  return {
    id: numOf(m.id),
    n: m.name,
    e: m.email,
    role: ORG_ROLE[m.role],
    groups: m.groups,
    last: minutesSince(m.lastActiveAt),
    signin,
    via: m.signIn === 'google' ? 'Google' : m.signIn === 'password' ? 'Email' : 'GitHub',
    status,
    hrs: Math.round(m.hours),
    tasks: m.tasks,
    merged: m.merged,
    provisioned: m.provisioned,
    sessions: m.sessions,
    joined: joinedDays < 1 ? DAY.format(new Date(m.joinedAt)) : MONTH.format(new Date(m.joinedAt)),
  }
}

/** "billing-api" from "kirana-labs/billing-api", as the designs write repos. */
export const short = (repo: string) => repo.split('/').pop() ?? repo

/** A server group as the members page holds one. */
export function toGroup(g: ApiGroup, nameOf: (uid: string | null) => string) {
  return { id: g.id, n: g.name, c: g.colour, lead: nameOf(g.leadId), repos: g.repos, d: g.description || 'No description yet', scim: g.idpGroup }
}

const relDay = (iso: string) => {
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000)
  if (days <= 0) return 'just now'
  if (days === 1) return 'Yesterday'
  if (days < 7) return days + ' days ago'
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(new Date(iso))
}

/** A server invite as the members page holds one. */
export function toInvite(i: ApiInvite) {
  const left = Math.ceil((Date.parse(i.expiresAt) - Date.now()) / 86_400_000)
  const exp =
    i.status === 'bounced'
      ? 'Could not be delivered'
      : i.status === 'expired'
        ? 'Expired ' + new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(new Date(i.expiresAt))
        : left <= 1
          ? 'Expires tomorrow'
          : `Expires in ${left} days`
  return {
    id: i.id,
    e: i.email,
    role: ORG_ROLE[i.role],
    groups: i.groups,
    by: i.invitedBy.name ?? 'Someone',
    sent: relDay(i.sentAt),
    st: i.status,
    exp,
    ext: i.external || undefined,
  }
}

/** "12 min ago" style time for an audit event. */
export function ago(iso: string) {
  const m = minutesSince(iso)
  if (m < 1) return 'now'
  if (m < 60) return m + 'm'
  if (m < 1440) return Math.round(m / 60) + 'h'
  if (m < 2880) return 'yesterday'
  return Math.round(m / 1440) + 'd'
}

/** One audit event in plain words: "Changed Meera's role to admin". */
export function describe(e: ApiEvent): string {
  const t = e.targetLabel ?? ''
  const to = (k: string) => String(e.after?.[k] ?? '')
  switch (e.kind) {
    case 'workspace.created':
      return `Created the workspace ${t}`
    case 'workspace.opened':
      return 'Opened the workspace'
    case 'workspace.updated':
      return 'Changed the workspace settings'
    case 'member.joined':
      return 'Joined through an invite'
    case 'member.role_changed':
      return `Made ${t} ${to('role') === 'admin' ? 'an admin' : 'a ' + to('role')}`
    case 'member.suspended':
      return `Suspended ${t}`
    case 'member.restored':
    case 'member.readded':
      return `Restored ${t}`
    case 'member.removed':
      return `Removed ${t}`
    case 'member.signed_out':
      return `Signed ${t} out everywhere`
    case 'group.created':
      return `Created the group ${t}`
    case 'group.updated':
      return `Changed the group ${t}`
    case 'group.member_added':
      return `Added ${t} to ${to('groupName')}`
    case 'group.member_removed':
      return `Took ${t} out of ${String(e.before?.groupName ?? 'a group')}`
    case 'role.created':
      return `Created the role ${t}`
    case 'role.updated':
      return `Changed the role ${t}`
    case 'role.assigned':
      return `Gave ${t} the role ${to('roleName')}`
    case 'invite.created':
      return `Invited ${t}`
    case 'invite.resent':
    case 'invite.resent_all':
      return t ? `Sent ${t} the invite again` : 'Sent the pending invites again'
    case 'invite.revoked':
      return `Revoked the invite for ${t}`
    case 'task.created':
    case 'run.started':
      return t ? `Started a task on ${t}` : 'Started a task'
    case 'run.cancelled':
      return 'Stopped a task'
    case 'pr.opened':
      return `Opened pull request #${to('number')}${t ? ' in ' + short(t) : ''}`
    case 'agent.pushed':
      return `Pushed a branch to ${short(t)}`
    case 'workspace.ownership_transferred':
      return `Handed the workspace to ${t}`
    case 'enterprise.created':
      return `Started the company account ${t}`
    default:
      return e.kind.replace(/[._]/g, ' ')
  }
}
