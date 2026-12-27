// The shared thread's API (server/src/delta): who is in a task's thread,
// their drafts, what waits for the agent, comments, verdicts and steps.
import { api, post } from '@/lib/api'

export type ThreadRole = 'owner' | 'editor' | 'viewer' | 'reader'

export interface Focus {
  path?: string
  line?: number
  message?: string
}

export interface Person {
  userId: string
  name: string
  role: ThreadRole
  /** The owner, or an editor whose messages reach the agent without asking. */
  steers?: boolean
  here: boolean
  focus?: Focus | null
  verdict?: 'approve' | 'changes' | null
  verdictAt?: string | null
  lastSeen?: string | null
}

export interface Draft {
  userId: string
  name: string
  body: string
  at: string
}

export interface Queued {
  seq: number
  userId: string | null
  name: string | null
  text: string
  as: 'steer' | 'suggestion'
  at: string
}

export interface ThreadView {
  workspaceId: string
  me: { userId: string; role: ThreadRole; canSend: boolean; canEdit: boolean; steers: boolean; canJoin: boolean }
  access: 'invited' | 'workspace'
  steer: 'owner' | 'editors'
  people: Person[]
  drafts: Draft[]
  queued: Queued[]
  /** Teammates' suggestions waiting for the owner. */
  suggestions: Queued[]
  seq: number
  running: boolean
}

export interface ThreadComment {
  id: string
  short: string
  parentId: string | null
  userId: string | null
  name: string | null
  agent: string | null
  target: 'file' | 'message'
  path: string | null
  messageId: string | null
  quote: string | null
  body: string
  state: 'open' | 'resolved'
  delivered: boolean
  at: string
  place: {
    line?: number | null
    edited?: boolean
    outdated?: boolean
    code?: string | null
    wasLine?: number
    context?: { before?: string[] | null; after?: string[] | null }
  }
}

export interface ThreadStep {
  id: string
  run: string
  agent: string | null
  agentName: string | null
  step: number
  files: string[]
  at: string
  undoneAt: string | null
  undoneBy: string | null
  /** What the agent said with the step. */
  note: string | null
  /** The people's words the agent had read since its previous step. */
  asked: { userId: string | null; name: string | null; text: string; approvedBy: string | null }[]
}

export interface BlameLine {
  t: string
  /** The step of the file (1-based) whose agent wrote it. */
  step?: number
  /** Or the person who wrote it by hand (id may be unknown). */
  person?: string | null
  name?: string | null
}

export interface BlameStep {
  id: string
  index: number
  agent: string | null
  agentName: string | null
  note: string | null
  asked: ThreadStep['asked']
  at: string
  undone: boolean
}

export interface Blame {
  path: string
  lines: BlameLine[]
  steps: BlameStep[]
  upto: number
}

export interface ThreadEvent {
  seq: number
  kind: string
  userId: string | null
  name: string | null
  agent: string | null
  body: Record<string, unknown>
  pending: boolean
  at: string
}

const base = (id: string) => `/agent/conversations/${id}/thread`

export const threadQuery = (id: string) => ({
  queryKey: ['thread', id] as const,
  queryFn: () => api<ThreadView>(base(id)),
  staleTime: 15_000,
})

export const threadCommentsQuery = (id: string) => ({
  queryKey: ['thread-comments', id] as const,
  queryFn: () => api<{ comments: ThreadComment[] }>(`${base(id)}/comments`).then((r) => r.comments),
  staleTime: 15_000,
})

export const threadStepsQuery = (id: string) => ({
  queryKey: ['thread-steps', id] as const,
  queryFn: () => api<{ steps: ThreadStep[] }>(`${base(id)}/steps`).then((r) => r.steps),
})

export const threadEventsQuery = (id: string) => ({
  queryKey: ['thread-events', id] as const,
  queryFn: () => api<{ events: ThreadEvent[]; more: boolean }>(`${base(id)}/events?after=0&limit=200`),
})

export const blameQuery = (id: string, path: string, upto: number | null) => ({
  queryKey: ['thread-blame', id, path, upto] as const,
  queryFn: () => api<Blame>(`${base(id)}/blame?path=${encodeURIComponent(path)}${upto == null ? '' : `&upto=${upto}`}`),
  staleTime: 10_000,
})

export const creditsQuery = (id: string) => ({
  queryKey: ['thread-credits', id] as const,
  queryFn: () => api<{ people: { userId: string; name: string }[]; agents: string[]; text: string | null }>(`${base(id)}/credits`),
})

const patch = <T>(path: string, body: unknown) => api<T>(path, { method: 'PATCH', body: JSON.stringify(body) })
const put = <T>(path: string, body: unknown) => api<T>(path, { method: 'PUT', body: JSON.stringify(body) })
const del = <T>(path: string) => api<T>(path, { method: 'DELETE' })

export const thread = {
  settings: (id: string, b: { access?: string; steer?: string }) => patch<{ access: string; steer: string }>(base(id), b),
  people: (id: string, q: string) =>
    api<{ people: { userId: string; name: string; email: string }[] }>(`${base(id)}/people?q=${encodeURIComponent(q)}`).then((r) => r.people),
  add: (id: string, userId: string, role: 'editor' | 'viewer' | 'steer') =>
    post<{ userId: string; name: string; role: string; note: string | null }>(`${base(id)}/members`, { userId, role }),
  role: (id: string, userId: string, role: 'editor' | 'viewer' | 'steer') => patch<{ role: string; note: string | null }>(`${base(id)}/members/${userId}`, { role }),
  remove: (id: string, userId: string) => del<{ ok: true }>(`${base(id)}/members/${userId}`),
  join: (id: string) => post<{ role: ThreadRole }>(`${base(id)}/join`, {}),
  draft: (id: string, body: string) => put<{ ok: true }>(`${base(id)}/draft`, { body }),
  send: (id: string, text: string | null, drafts: boolean) => post<{ queued: number[]; running: boolean }>(`${base(id)}/send`, { text, drafts }),
  withdraw: (id: string, seq: number) => del<{ ok: true }>(`${base(id)}/queue/${seq}`),
  presence: (id: string, focus: Focus | null) => post<{ ok: true }>(`${base(id)}/presence`, { focus }),
  comment: (id: string, b: { target?: 'file' | 'message'; path?: string; line?: number; messageId?: string; quote?: string; parentId?: string; body: string }) =>
    post<{ id: string; short: string }>(`${base(id)}/comments`, b),
  patchComment: (id: string, cid: string, b: { state?: 'open' | 'resolved'; body?: string }) => patch<{ state: string }>(`${base(id)}/comments/${cid}`, b),
  verdict: (id: string, verdict: 'approve' | 'changes', note?: string) => post<{ verdict: string }>(`${base(id)}/verdict`, { verdict, note }),
  undo: (id: string, stepId: string) => post<{ ok: true; files: string[] }>(`${base(id)}/steps/${stepId}/undo`, {}),
  redo: (id: string, stepId: string) => post<{ ok: true; files: string[] }>(`${base(id)}/steps/${stepId}/redo`, {}),
  suggestion: (id: string, seq: number, action: 'steer' | 'dismiss', text?: string) =>
    post<{ ok: true }>(`${base(id)}/suggestions/${seq}`, { action, text }),
}

/** How a transcript row the thread saved reads: who wrote what to the agent. */
export function threadRowText(part: Record<string, unknown>): string {
  const items = Array.isArray(part.items) ? (part.items as { from?: string; as?: string; text?: string }[]) : []
  const comments = Array.isArray(part.comments) ? part.comments.length : 0
  const lines = items.map((i) => `${i.from ?? 'Someone'}${i.as === 'suggestion' ? ' (suggestion)' : ''}: ${i.text ?? ''}`)
  if (comments) lines.push(`${comments} comment${comments === 1 ? '' : 's'} handed to the agent`)
  return lines.join('\n')
}
