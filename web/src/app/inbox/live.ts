// The inbox's server data: the person's open items and what they answered
// today, mapped into the design's item shape (inbox.data.ts), and the calls
// behind answer, pass, snooze and undo.
import { api, post } from '@/lib/api'
import { AG, PEOPLE, type AgentKey, type Person } from '@/app/board/board.data'
import type { Act, Ctx, Item, Kind } from './inbox.data'

export interface ApiItem {
  id: string
  kind: Kind
  a: string | null
  p: string | null
  who: string | null
  task: string
  taskId: string | null
  questionId: string | null
  repo: string
  when: string
  unread: boolean
  wait: number
  text: string
  ctx: Ctx[] | null
  acts: Act[] | null
  reply: string | null
  open: { label: string; to: string }
  state: string
  answeredWith: string | null
  answeredAt: string | null
}

export interface InboxResponse {
  items: ApiItem[]
  me: string
  people: Record<string, Person>
}

export const inboxQuery = (ws: string, done = false) => ({
  queryKey: ['inbox', ws, done ? 'done' : 'open'] as const,
  queryFn: () => api<InboxResponse>(`/workspaces/${ws}/inbox${done ? '?state=done' : ''}`),
})


const KEYS = Object.keys(AG) as AgentKey[]
const LEAD: Record<string, Item['lead']> = {
  review: { tone: 'pr', cls: 'sys pr' },
  approval: { tone: 'net', cls: 'sys' },
  alert: { tone: 'budget', cls: 'sys warn' },
}
const WHO: Record<string, string> = { review: 'Ready for review', approval: 'Approval', alert: 'Alert' }

/** The server's item in the design's shape. */
export function toItem(a: ApiItem): Item {
  const agent = a.kind === 'agent'
  const p = a.p && PEOPLE[a.p] ? a.p : undefined
  return {
    id: a.id,
    kind: a.kind,
    a: agent ? (KEYS.includes(a.a as AgentKey) ? (a.a as AgentKey) : 'C') : undefined,
    p,
    lead: agent || p ? undefined : LEAD[a.kind],
    who: a.who ?? WHO[a.kind],
    task: a.task,
    repo: a.repo,
    when: a.when,
    unread: a.unread,
    wait: agent ? a.wait : undefined,
    text: a.text,
    ctx: Array.isArray(a.ctx) ? a.ctx : [],
    acts: (a.acts ?? []).map((x) => ({ label: x.label, say: x.say ?? null, to: x.to, ask: x.ask })),
    // A review's primary button opens the pull request, as designed.
    pri: a.kind === 'review' && (a.acts ?? []).some((x) => x.label === 'Open pull request') ? (a.acts ?? []).findIndex((x) => x.label === 'Open pull request') : undefined,
    reply: a.reply ?? undefined,
    open: { label: a.open.label, to: a.open.to },
  }
}

export const inboxApi = {
  answer: (id: string, answer: string) => post<{ ok: boolean; undoSeconds: number }>(`/inbox/${id}/answer`, { answer }),
  pass: (id: string, to: string) => post<{ ok: boolean }>(`/inbox/${id}/pass`, { to_user: to }),
  snooze: (id: string, until: string) => post<{ ok: boolean; until: string }>(`/inbox/${id}/snooze`, { until }),
  dismiss: (id: string) => post<{ ok: boolean }>(`/inbox/${id}/dismiss`, {}),
  undo: (id: string) => post<{ ok: boolean }>(`/inbox/${id}/undo`, {}),
  read: (id: string) => post<{ ok: boolean }>(`/inbox/${id}/read`, {}),
}
