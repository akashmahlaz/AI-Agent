// The live workspace's support from the server: tickets and their threads,
// who replies by when for each severity, the tasks a ticket can point at
// and the case file each brings (secrets sealed on the server). While the
// live state shows, the page's module-level sample lists hold the
// workspace's own; the sample comes back for the other preview states.
import { useQuery } from '@tanstack/react-query'
import { api, post } from '@/lib/api'
import { AFFECTED, PROMISES, SUPPORT, SUPPORT_REPOS, TARGETS, type Affected, type CaseFile, type CaseItem, type ItemIcon, type LogPart, type Msg, type Para, type ReplyPromise, type Sev, type Ticket } from './support.data'

export interface ApiTicket {
  id: string
  number: string
  sev: number
  subject: string
  status: 'waiting_us' | 'waiting_you' | 'solved'
  repo: string | null
  task: string | null
  openedBy: string | null
  openedAt: string
  due: string
  firstReplyAt: string | null
  solvedAt: string | null
  updatedAt: string
  messages?: ApiMessage[]
}
export interface ApiMessage {
  id: string
  author: string
  kind: 'customer' | 'support' | 'system'
  body: string
  attachment: { name: string; ref: string | null; items: number } | null
  via: 'app' | 'email'
  at: string
}
export interface ApiPromise {
  sev: number
  who: string | null
  due: string
  target: string
  local: string
}
export interface ApiSupport {
  tickets: ApiTicket[]
  promises: ApiPromise[]
  engineer: string | null
  oncall: string | null
  staffed: boolean
  hours: { open: number; close: number; utcOffsetMinutes: number }
  record: { answered: number; onTime: number }
  tasks: { id: string; title: string; repo: string | null; state: string; since: string | null }[]
  repos: string[]
}
interface ApiCase {
  items: { key: string; label: string; value: string; title?: string; log?: string; sealed?: number; agents?: unknown }[]
  sealed: number
}

export const supportQuery = (ws: string) => ({ queryKey: ['workspace', ws, 'support'] as const, queryFn: () => api<ApiSupport>(`/workspaces/${ws}/support`) })
export const useLiveSupport = (ws: string | undefined, on: boolean) => useQuery({ ...supportQuery(ws ?? ''), enabled: on && !!ws, refetchOnWindowFocus: false })

const replace = <T,>(a: T[], items: T[]) => void a.splice(0, a.length, ...items)
const SAMPLE = { affected: AFFECTED.map((a) => [...a] as [Affected, string]), repos: [...SUPPORT_REPOS], promises: JSON.parse(JSON.stringify(PROMISES)) as Record<Sev, ReplyPromise> }

export function applySample() {
  replace(AFFECTED, SAMPLE.affected)
  replace(SUPPORT_REPOS, SAMPLE.repos)
  Object.assign(PROMISES, JSON.parse(JSON.stringify(SAMPLE.promises)))
}

const initials = (n: string) =>
  n
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || 'S'
const time = new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', hour12: false })
const dayTime = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'long' })
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString()
const at = (s: string) => {
  const d = new Date(s)
  return sameDay(d, new Date()) ? time.format(d) : dayTime.format(d)
}
const ago = (s: string) => {
  const d = new Date(s)
  const m = Math.round((Date.now() - d.getTime()) / 6e4)
  if (m < 2) return 'just now'
  if (m < 60) return `${m} min ago`
  if (m < 60 * 24 && sameDay(d, new Date())) return `${Math.round(m / 60)}h ago`
  const y = new Date(Date.now() - 864e5)
  if (sameDay(d, y)) return 'Yesterday'
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}
/** When a reply is due, in words: "by 14:40 today", "by Monday, 10:40". */
const by = (s: string) => {
  const d = new Date(s)
  const now = new Date()
  if (sameDay(d, now)) return `by ${time.format(d)} today`
  if (sameDay(d, new Date(now.getTime() + 864e5))) return `by tomorrow, ${time.format(d)}`
  return `by ${weekday.format(d)}, ${time.format(d)}`
}

const ST: Record<ApiTicket['status'], Ticket['st']> = { waiting_us: 'Waiting on us', waiting_you: 'Waiting on you', solved: 'Solved' }

const para = (text: string): Para[] => text.split(/\n{2,}/).map((p) => p.split('\n').flatMap((l, i) => (i ? [{ br: true } as const, l] : [l])))

export function toMsg(m: ApiMessage): Msg {
  if (m.kind === 'system') return { who: 'sys', at: at(m.at), text: m.body }
  // Support's people get the support mark in the thread.
  if (m.kind === 'support' && !SUPPORT[m.author]) SUPPORT[m.author] = { ini: initials(m.author), bg: '' }
  return { who: m.author, at: at(m.at), body: para(m.body), att: m.attachment ? `case-file · ${m.attachment.ref ?? 'task'} · ${m.attachment.items} items` : undefined }
}

export function toTicket(t: ApiTicket, old?: Ticket): Ticket {
  return {
    id: t.number,
    key: t.id,
    sev: String(t.sev) as Sev,
    t: t.subject,
    by: t.openedBy ?? 'Someone',
    when: ago(t.openedAt),
    st: ST[t.status],
    open: t.status !== 'solved',
    repo: t.repo ?? undefined,
    msgs: t.messages ? t.messages.map(toMsg) : (old?.msgs ?? []),
  }
}

/** Fills the composer's lists and promises; gives back the tickets. */
export function applyLive(d: ApiSupport): Ticket[] {
  replace(
    AFFECTED,
    [
      ...d.tasks.map((t) => [t.id, [t.title, t.repo, t.state].filter(Boolean).join(' · ')] as [Affected, string]),
      ['repo', 'A repository, not one task'],
      ['none', 'Nothing specific'],
    ] as [Affected, string][],
  )
  replace(SUPPORT_REPOS, d.repos)
  for (const p of d.promises) {
    const sev = String(p.sev) as Sev
    const name = p.who ?? 'Support'
    const first = name.split(' ')[0]!
    const label = TARGETS.find((x) => x[0] === sev)?.[2] ?? p.target
    PROMISES[sev] = {
      who: initials(name),
      t: `${first} will reply ${by(p.due)}`,
      s: p.sev <= 2 ? 'Sev 1 and 2 go to whoever is on call.' : `Business hours, ${d.hours.open}:00 to ${d.hours.close}:00, Monday to Friday.`,
      when: '≤ ' + label,
      whenSub: p.sev === 1 ? 'any day, any hour' : p.sev === 2 ? 'business hours' : p.sev === 3 ? 'business day' : 'business days',
    }
  }
  return d.tickets.map((t) => toTicket(t))
}

const ICON: Record<string, ItemIcon> = { task: 'task', repo: 'repo', sandbox: 'box', agents: 'agents', log: 'log', env: 'box', recent: 'task', policy: 'log' }
/** The server's sealed log as the page's log lines. */
const logLines = (log: string): LogPart[][] => log.split('\n').map((l) => l.split('[sealed]').flatMap((part, i) => (i ? [{ sealed: true } as const, ...(part ? [part] : [])] : part ? [part] : [])))

export function toCase(c: ApiCase, title: string): CaseFile {
  const log = c.items.find((i) => i.key === 'log')?.log
  return {
    t: c.items.find((i) => i.key === 'task')?.title ?? title,
    items: c.items.map(
      (i): CaseItem => ({
        i: ICON[i.key] ?? 'task',
        b: i.key === 'task' ? 'Task' : i.label,
        s: i.key === 'log' ? `${i.value} · ${i.sealed ? `${i.sealed} secret${i.sealed > 1 ? 's' : ''} sealed` : 'nothing sealed'}` : i.value,
        x: i.key === 'log' ? 'show' : i.key === 'agents' ? 'agents' : '',
        k: i.key,
      }),
    ),
    log: log ? logLines(log) : undefined,
  }
}

export const supportApi = {
  caseFile: async (ws: string, aff: string, repo: string): Promise<CaseFile | null> => {
    if (aff === 'none') return null
    const q = aff === 'repo' ? `repo=${encodeURIComponent(repo)}` : `task=${aff}`
    const c = await api<ApiCase>(`/workspaces/${ws}/support/case-file?${q}`)
    return toCase(c, aff === 'repo' ? repo : (AFFECTED.find((a) => a[0] === aff)?.[1].split(' · ')[0] ?? ''))
  },
  open: (ws: string, b: { sev: Sev; subject: string; body: string; task: string | null; repo: string | null; items: string[] }) =>
    post<ApiTicket>(`/workspaces/${ws}/support/tickets`, { sev: Number(b.sev), subject: b.subject, body: b.body, task: b.task, repo: b.repo, items: b.items }),
  ticket: (ws: string, key: string) => api<ApiTicket>(`/workspaces/${ws}/support/tickets/${key}`),
  reply: (ws: string, key: string, body: string) => post<ApiTicket>(`/workspaces/${ws}/support/tickets/${key}/messages`, { body }),
  solve: (ws: string, key: string) => post<ApiTicket>(`/workspaces/${ws}/support/tickets/${key}/solve`, {}),
  reopen: (ws: string, key: string) => post<ApiTicket>(`/workspaces/${ws}/support/tickets/${key}/reopen`, {}),
}
