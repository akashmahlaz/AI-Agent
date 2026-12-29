// State the settings sections share: the workspace and its members, your
// API keys (from the server), the plan (sample until billing exists) and
// the toast.
import { createContext, useContext, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, getUser } from '@/lib/api'
import { ago, invitesQuery, membersQuery, workspacesQuery, type ApiInvite, type ApiMember } from '@/app/org/api'
import { useToast } from '@/app/review/toast'
import { PLANS, PERIODS, SECTION_NAMES, sum, type ApiKey, type Member, type PlanName, type Role, type Scope } from './settings.data'
import type { SectionId } from './settings.data'
import { useDialog } from './dialog'
import s from './settings.module.css'

function useStoreValue(toast: (t: string) => void, dialog: ReturnType<typeof useDialog>) {
  const user = getUser()
  const me = user?.display_name ?? user?.name ?? user?.email?.split('@')[0] ?? 'You'
  const email = user?.email ?? ''
  // The current workspace, its people and invites, from the server.
  const wsQ = useQuery(workspacesQuery)
  const wsId = wsQ.data?.currentId ?? ''
  const current = wsQ.data?.workspaces.find((w) => w.id === wsId)
  const team = current?.kind === 'team'
  // Only owners and admins may read who is in the workspace; everyone knows how many.
  const lead = !!team && (current?.role === 'owner' || current?.role === 'admin')
  const membersQ = useQuery({ ...membersQuery(wsId), enabled: lead })
  const invitesQ = useQuery({ ...invitesQuery(wsId), enabled: lead, retry: 0 })
  const meRow: Member = { n: me, m: email, r: current ? ROLE_NAME[current.role] : 'Owner', a: 'Now', g: '', id: user?.id }
  const members: Member[] = team && membersQ.data ? toMembers(membersQ.data, invitesQ.data ?? [], user?.id) : [meRow]
  // The workspace's own plan (switching plans waits for payments).
  const plan: PlanName = planOf(current?.plan, team)
  const [paused, setPaused] = useState(false)
  // Your API keys in this workspace (personal tokens), with the page's own marks.
  const keysQ = useQuery({
    queryKey: ['me-tokens', wsId],
    queryFn: () => api<{ tokens: ApiToken[] }>(`/me/tokens?workspace=${wsId}`).then((r) => r.tokens),
    enabled: !!wsId,
  })
  const [marks, setMarks] = useState<Record<string, { confirm?: boolean; gone?: boolean }>>({})
  const keys: (ApiKey & { id: string; confirm?: boolean; gone?: boolean })[] = (keysQ.data ?? []).map((t) => ({ ...toKey(t), ...marks[t.id] }))
  const billed = lead && membersQ.data ? members.filter((u) => !u.pending).length : (current?.members ?? 1)
  const P = PLANS[plan]
  const includedHours = P.perMember ? P.hrs * billed : P.hrs
  const monthlyCost = P.perMember ? P.m * billed : P.m
  const usageQ = useQuery({ queryKey: ['usage', new Date().toISOString().slice(0, 7)], queryFn: () => api<{ days: number[] }>(`/me/usage?month=${new Date().toISOString().slice(0, 7)}`), retry: 0 })
  const used = usageQ.data ? sum(usageQ.data.days) : import.meta.env.DEV ? sum(PERIODS.dec.data) : 0
  return {
    user,
    me,
    email,
    /** The workspace is named after the signed-in user. */
    workspace: (email.split('@')[0] || me).toLowerCase(),
    wsId,
    team,
    /** Runs this team workspace: its people, money and rules are in the admin console. */
    lead,
    current,
    members,
    refetchMembers: () => Promise.all([membersQ.refetch(), invitesQ.refetch()]),
    plan,
    billed,
    includedHours,
    monthlyCost,
    used,
    paused,
    setPaused,
    keys,
    markKey: (id: string, m: { confirm?: boolean; gone?: boolean }) => setMarks((x) => ({ ...x, [id]: m })),
    refetchKeys: () => keysQ.refetch(),
    toast,
    dialog: dialog.open,
    updateDialog: dialog.update,
  }
}

/** The page's plan name from the workspace's plan key. */
const planOf = (p: string | undefined, team: boolean): PlanName => (p === 'free' ? 'Free' : p === 'pro' ? 'Pro' : p === 'team' || p === 'trial' || team ? 'Team' : 'Pro')

const ROLE_NAME = { owner: 'Owner', admin: 'Admin', member: 'Member', viewer: 'Viewer' } as const satisfies Record<string, Role>
const GROUPS = ['g2', 'g3', 'g4', 'g5']

/** The server's members and pending invites as the table's rows; you first. */
function toMembers(ms: ApiMember[], invites: ApiInvite[], myId?: string): Member[] {
  const rows: Member[] = ms.map((m, i) => ({ id: m.id, n: m.name, m: m.email, r: ROLE_NAME[m.role], a: m.lastActiveAt ? ago(m.lastActiveAt) : '—', g: GROUPS[i % GROUPS.length]! }))
  rows.sort((a, b) => (a.id === myId ? -1 : b.id === myId ? 1 : 0))
  const pending: Member[] = invites.filter((x) => x.status === 'pending').map((x) => ({ inviteId: x.id, n: x.email.split('@')[0]!, m: x.email, r: ROLE_NAME[x.role], pending: true, g: 'g5' }))
  return [...rows, ...pending]
}

/** A personal API token (GET /me/tokens). */
export type ApiToken = { id: string; name: string; last4: string; scopes: string[]; createdAt: string; lastUsedAt: string | null; expiresAt: string }
/** What each design scope lets a token do. Pull requests are always opened by a person. */
export const SCOPE_GRANTS: Record<Scope, string[]> = {
  'Read only': ['read', 'prstatus', 'usage'],
  'Start tasks': ['read', 'prstatus', 'usage', 'start', 'comment'],
  'Full access': ['read', 'prstatus', 'usage', 'start', 'comment', 'audit'],
}
const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
function toKey(t: ApiToken): ApiKey & { id: string } {
  const scope: Scope = t.scopes.includes('audit') ? 'Full access' : t.scopes.includes('start') ? 'Start tasks' : 'Read only'
  const used = t.lastUsedAt ? ago(t.lastUsedAt) : 'Never'
  return { id: t.id, n: t.name, s: scope, p: 'lcp_…' + t.last4, c: day(t.createdAt), u: used === 'now' ? 'Just now' : used }
}

export type Store = ReturnType<typeof useStoreValue>
const Ctx = createContext<Store | null>(null)

export function StoreProvider({ children }: { children: ReactNode }) {
  const [toastNode, toast] = useToast(s.toast!, s.on!, 2400)
  const dialog = useDialog()
  const value = useStoreValue(toast, dialog)
  return (
    <Ctx.Provider value={value}>
      {children}
      {dialog.node}
      {toastNode}
    </Ctx.Provider>
  )
}

export function useStore() {
  const v = useContext(Ctx)
  if (!v) throw new Error('useStore outside StoreProvider')
  return v
}

export const emailOk = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)
export const n0 = (n: number) => n.toLocaleString('en-US')
export const money = (n: number) => '$' + (Number.isInteger(n) ? n0(n) : n.toFixed(2))
export const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
export const fmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 1, minimumFractionDigits: 1 })
export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

/** Whether the section reading it is the one on screen. */
export const ActiveContext = createContext(false)
export const useActive = () => useContext(ActiveContext)

/** One settings section: its heading and blurb, shown only while active. */
export function Sec({ id, title, desc, children }: { id: SectionId; title?: string; desc: ReactNode; children: ReactNode }) {
  const on = useActive()
  return (
    <section className={cx(s.sec, on && s.on)} id={id} aria-labelledby={`h-${id}`}>
      <div className={s.shead}>
        <h1 id={`h-${id}`}>{title ?? SECTION_NAMES[id]}</h1>
        <p>{desc}</p>
      </div>
      {children}
    </section>
  )
}
export const wait = (ms: number) =>
  new Promise((r) => setTimeout(r, typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : ms))
