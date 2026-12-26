// The board's server data: the workspace's tasks, comments and activity,
// mapped into the shapes the board was built on (board.data.ts), and the
// calls behind reassign, answer and comment. Cards use small numbers as
// ids; the server's task ids stay here.
import { api, post } from '@/lib/api'
import { respondRun } from '@/lib/stream'
import { AG, PEOPLE, ago, type Activity, type AgentKey, type AgentRun, type Col, type Comment, type Person, type Task } from './board.data'

export interface ApiTask {
  id: string
  s: Col
  state: string
  t: string
  repo: string
  fullRepo: string | null
  br: string
  own: string
  starter: string
  g: string
  ag: Record<string, AgentRun>
  add: number
  del: number
  min: number
  steps: string[] | null
  si: number
  q: [string, string, string[]] | null
  qid: string | null
  qrun: string | null
  pr: number | null
  ok: string
  sum: string[]
  files: [string, number, number][]
  updatedAt: string
}

export interface TasksResponse {
  me: string
  people: Record<string, Person>
  tasks: ApiTask[]
  groups: string[]
  repos: string[]
  at: string
}

export const boardQuery = (ws: string) => ({
  queryKey: ['board', ws] as const,
  queryFn: () => api<TasksResponse>(`/workspaces/${ws}/tasks`),
})

const nums = new Map<string, number>()
const uuids = new Map<number, string>()
/** A stable small number for a task id, for the board's components. */
export function numOf(uuid: string): number {
  let n = nums.get(uuid)
  if (n === undefined) {
    n = nums.size + 1000
    nums.set(uuid, n)
    uuids.set(n, uuid)
  }
  return n
}
export const uuidOf = (n: number) => uuids.get(n)

const KEYS = Object.keys(AG) as AgentKey[]
const agentKey = (k: string): AgentKey => (KEYS.includes(k as AgentKey) ? (k as AgentKey) : 'C')

/** Someone who left the workspace still has a name on their old tasks. */
function ensurePerson(id: string) {
  if (!PEOPLE[id]) PEOPLE[id] = { name: 'Former member', initial: '?', tone: '', group: '' }
}

export interface LiveTask extends Task {
  qid?: string
  qrun?: string
}

export function toTask(a: ApiTask): LiveTask {
  ensurePerson(a.own)
  const ag = Object.fromEntries(KEYS.map((k) => [k, a.ag[k] ?? 'off'])) as Record<AgentKey, AgentRun>
  return {
    id: numOf(a.id),
    s: a.s,
    t: a.t,
    repo: a.repo,
    br: a.br,
    own: a.own,
    g: a.g,
    ag,
    add: a.add,
    del: a.del,
    min: a.min,
    steps: a.steps ?? undefined,
    si: 0,
    q: a.q ? [agentKey(a.q[0]), a.q[1], a.q[2]] : undefined,
    qid: a.qid ?? undefined,
    qrun: a.qrun ?? undefined,
    pr: a.pr ?? undefined,
    ok: a.ok || undefined,
    sum: a.sum ?? [],
    files: a.files ?? [],
  }
}

const minutesSince = (at: string) => Math.max(0, Math.round((Date.now() - Date.parse(at)) / 60000))
const when = (at: string) => {
  const m = minutesSince(at)
  return m < 1 ? 'now' : ago(m)
}

interface ApiComment {
  id: string
  who: string | null
  body: string
  at: string
}

export function toComment(c: ApiComment): Comment {
  const who = c.who ?? 'C'
  // A person by id, or an agent by its key (a custom agent reads as the Coder's tag).
  const key = who.length <= 3 ? agentKey(who) : who
  if (key.length > 3) ensurePerson(key)
  return [key, c.body, when(c.at)]
}

export async function commentsOf(ws: string, task: string): Promise<{ comments: Comment[]; activity: Activity[] }> {
  const r = await api<{ comments: ApiComment[]; activity: { kind: string; text: string; at: string }[] }>(`/workspaces/${ws}/tasks/${task}/comments`)
  return {
    comments: r.comments.map(toComment),
    activity: r.activity.map((a): Activity => [a.kind === 'reassign' ? 'reassign' : 'started', a.text, when(a.at)]),
  }
}

export const boardApi = {
  reassign: (ws: string, task: string, owner: string) =>
    api<{ ok: boolean }>(`/workspaces/${ws}/tasks/${task}`, { method: 'PATCH', body: JSON.stringify({ owner_id: owner }) }),
  comment: (ws: string, task: string, body: string) =>
    post<{ comment: ApiComment; mentioned: string[]; agentAsked: { agent: string; runId: string } | null }>(`/workspaces/${ws}/tasks/${task}/comments`, { body }),
  answer: (run: string, answer: string, question?: string) => respondRun(run, answer, question),
  share: (ws: string, task: string, days = 7) => post<{ id: string }>(`/workspaces/${ws}/tasks/${task}/shares`, { expires_in_days: days }),
}
