// The live workspace's audit log from the server: events in the page's
// shape, the window the timeline draws, the live stream, the CSV export
// and the streaming destinations.
import { API_URL, api, apiFetch, getToken, post } from '@/lib/api'
import { short } from '@/app/org/api'
import { H, START, type Actor, type AuditEvent, type Change, type ColId, type DestId, type Seg, type TypeId } from './audit.data'
import type { Filters } from './audit.logic'

/**
 * The company audit log (?scope=enterprise, from the enterprise account's
 * "Company audit log"): the same page over every workspace of the company
 * account, read from /enterprise/audit.
 */
export const companyScope = () => typeof location !== 'undefined' && new URLSearchParams(location.search).get('scope') === 'enterprise'
const base = (ws: string) => (companyScope() ? '/enterprise/audit' : `/workspaces/${ws}/audit`)

export interface ApiAudit {
  id: string
  at: string
  type: TypeId
  action: string
  text: string
  actor: { kind: 'person' | 'agent' | 'system' | 'service_account'; id: string | null; name: string; email: string | null; role: string | null }
  onBehalfOf: string | null
  target: { type: string | null; id: string | null; label: string | null }
  repo: string | null
  ip: string | null
  device: string | null
  requestId: string | null
  outcome: 'success' | 'failure'
  reason: string | null
  threadId: string | null
  changes: { field: string; before: string | null; after: string | null }[]
}

const ROLE: Record<string, string> = { owner: 'Owner', admin: 'Admin', member: 'Member', viewer: 'Viewer' }
const val = (v: string | null) => (v === '[redacted]' ? 'hidden' : v)

/** The sentence with the thing it touched in bold, as the stream writes it. */
function segs(text: string, label: string | null): Seg[] {
  if (!label || !text.includes(label)) return [text]
  const i = text.indexOf(label)
  const quoted = text[i - 1] === '\u201c'
  const out: Seg[] = []
  const pre = text.slice(0, quoted ? i - 1 : i)
  if (pre) out.push(pre)
  out.push({ b: label })
  const post = text.slice(i + label.length + (quoted ? 1 : 0))
  if (post) out.push(post)
  return out
}

/** One server event in the page's shape; `groupsOf` gives a person's group ids. */
export function toEvent(e: ApiAudit, groupsOf: (id: string | null) => string[]): AuditEvent {
  const a = e.actor
  const actor: Actor =
    a.kind === 'person'
      ? { kind: 'person', n: a.name, e: a.email ?? '', role: ROLE[a.role ?? ''] ?? '', groups: groupsOf(a.id) }
      : a.kind === 'agent'
        ? { kind: 'agent', n: a.name, cls: 'p4', l: a.name.slice(0, 1).toUpperCase() || 'A' }
        : a.kind === 'service_account'
          ? { kind: 'sys', n: a.name, tag: 'API', sub: 'Service account token' }
          : { kind: 'sys', n: a.name, tag: 'SYS', sub: 'Done by lovecode itself' }
  const ch: Change[] = e.changes.map((c) => [c.field, val(c.before), val(c.after) ?? ''])
  return {
    id: e.id,
    t: Date.parse(e.at),
    type: e.type,
    actor,
    on: e.onBehalfOf ?? undefined,
    s: segs(e.text, e.target.label),
    repo: e.repo ? short(e.repo) : undefined,
    th: e.threadId ?? undefined,
    ip: e.ip ?? undefined,
    dev: e.device ?? undefined,
    fail: e.outcome === 'failure' || undefined,
    why: e.reason ?? undefined,
    ch,
  }
}

interface Page {
  events: ApiAudit[]
  next: string | null
}

/** Every event of the last `days` days, newest first (at most 5,000). */
export async function loadWindow(ws: string, days: number): Promise<ApiAudit[]> {
  const out: ApiAudit[] = []
  let cursor: string | null = null
  for (let i = 0; i < 10; i++) {
    const p: Page = await api<Page>(`${base(ws)}/events?days=${days}&limit=500${cursor ? '&cursor=' + cursor : ''}`)
    out.push(...p.events)
    cursor = p.next
    if (!cursor) break
  }
  return out
}

export const loadEvent = (ws: string, id: string) => api<{ event: ApiAudit; thread: ApiAudit[] }>(`${base(ws)}/events/${id}`)

/**
 * New events as they're written. Calls `onEvent` for each; resolves when
 * the stream ends (`onDrop` says it ended by itself) or `signal` aborts.
 */
export async function follow(ws: string, onEvent: (e: ApiAudit) => void, signal: AbortSignal): Promise<'aborted' | 'dropped'> {
  // The company log has no live stream of its own: it waits until the page leaves.
  if (companyScope()) return new Promise((done) => signal.addEventListener('abort', () => done('aborted'), { once: true }))
  try {
    const res = await fetch(`${API_URL}/workspaces/${ws}/audit/stream`, { headers: { Authorization: `Bearer ${getToken() ?? ''}`, Accept: 'text/event-stream' }, signal })
    if (!res.ok || !res.body) return 'dropped'
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
    let buf = ''
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return 'dropped'
      buf += value
      let cut: number
      while ((cut = buf.indexOf('\n\n')) >= 0) {
        const frame = buf.slice(0, cut)
        buf = buf.slice(cut + 2)
        const name = /^event: ?(.*)$/m.exec(frame)?.[1]
        const data = frame
          .split('\n')
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.replace(/^data: ?/, ''))
          .join('\n')
        if (name === 'audit' && data) onEvent(JSON.parse(data) as ApiAudit)
      }
    }
  } catch {
    return signal.aborted ? 'aborted' : 'dropped'
  }
}

/** The page's filters as the server's query string. */
export function params(F: Filters, personId: (name: string) => string | undefined, days = F.days) {
  const p = new URLSearchParams()
  p.set('days', String(days))
  if (F.q) p.set('q', F.q)
  if (F.types.size < 7) p.set('types', [...F.types].join(','))
  if (F.person === '@agents') p.set('person', 'agents')
  else if (F.person) {
    const id = personId(F.person)
    if (id) p.set('person', id)
  }
  if (F.group) p.set('group', F.group)
  if (F.repo) p.set('repo', F.repo)
  if (F.range) {
    p.set('from', new Date(START + F.range[0] * H).toISOString())
    p.set('to', new Date(START + (F.range[1] + 1) * H).toISOString())
  }
  return p
}

/** Downloads the server-built CSV; resolves with how many events it holds. */
export async function downloadCsv(ws: string, query: URLSearchParams, cols: ColId[]): Promise<number> {
  query.set('cols', cols.join(','))
  const res = await apiFetch(`/workspaces/${ws}/audit/export.csv?${query}`)
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.message ?? 'The export failed. Try again.')
  const n = Number(res.headers.get('x-event-count') ?? '0')
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'audit.csv'
  const a = document.createElement('a')
  a.href = URL.createObjectURL(await res.blob())
  a.download = name
  document.body.append(a)
  a.click()
  setTimeout(() => {
    URL.revokeObjectURL(a.href)
    a.remove()
  }, 500)
  return n
}

// ---------- streaming destinations

export interface ApiDest {
  id: string
  kind: DestId
  label: string
  config: Record<string, string>
  lastDeliveryAt: string | null
  lastError: string | null
  failingSince: string | null
  dropped: number
  queued: number
}

/** What the dialog's form sends for one destination. */
export interface DestBody {
  kind: DestId
  config: Record<string, string>
  apiKey?: string
  secret?: string
}

const send = <T>(method: string, path: string, body?: unknown) => api<T>(path, { method, body: body === undefined ? undefined : JSON.stringify(body) })

export const destApi = {
  list: (ws: string) => api<{ destinations: ApiDest[] }>(`/workspaces/${ws}/audit/destinations`),
  create: (ws: string, b: DestBody) => post<ApiDest>(`/workspaces/${ws}/audit/destinations`, b),
  update: (ws: string, id: string, b: Partial<DestBody>) => send<ApiDest>('PUT', `/workspaces/${ws}/audit/destinations/${id}`, b),
  stop: (ws: string, id: string) => send('DELETE', `/workspaces/${ws}/audit/destinations/${id}`),
  restore: (ws: string, id: string) => post<ApiDest>(`/workspaces/${ws}/audit/destinations/${id}/restore`, {}),
  test: (ws: string, b: DestBody | { id: string }) => post<{ ok: boolean; ms: number; error?: string }>(`/workspaces/${ws}/audit/destinations/test`, b),
}

/** A signing secret made in the browser, sent once when the endpoint is saved. */
export function newSigningSecret() {
  const b = crypto.getRandomValues(new Uint8Array(32))
  return 'whsec_' + btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
