// The live workspace's compliance records from the server: deletion requests
// with their clocks, legal holds, retention from Policies, the people a hold
// or export can cover (former members too) and the repositories. While the
// live state shows, the page's module-level sample lists hold the
// workspace's own; the sample comes back for the other preview states.
import { useQuery } from '@tanstack/react-query'
import { api, apiFetch, ApiError, API_URL, post } from '@/lib/api'
import { EXPORT_PARTS, EXPORT_PEOPLE, HOLD_REPOS, LIFE, NAMES, PERSON_ID, REVIEW_DATES, TODAY, type DeletionRequest, type Hold } from './compliance.data'

export interface ApiRequest {
  id: string
  who: string
  userId: string | null
  email: string | null
  ask: string
  source: string
  received: string
  days: number
  pausedDays: number
  pausedAt: string | null
  due: string
  status: 'finding' | 'ready' | 'held' | 'deleted'
  found: { profile?: boolean; transcripts?: number; comments?: number; tokens?: number; mentions?: number; reviewed?: boolean; deleted?: Record<string, number> }
  receipt: string | null
  doneAt: string | null
  backupsClear: string | null
  daysLeft: number | null
}
export interface ApiHold {
  id: string
  kind: 'person' | 'repo'
  userId: string | null
  subject: string
  repo: string | null
  matter: string
  reviewOn: string | null
  placedOn: string
  by: string | null
  keeps: { tasks: number; events: number }
}
export interface ApiCompliance {
  requests: ApiRequest[]
  holds: ApiHold[]
  retention: { days: string; groups: { group: string; days: string }[] }
  audit: { kept: string; events: number }
  people: { id: string; name: string; email: string; former: boolean }[]
  repos: string[]
}
export interface ApiExport {
  id: string
  status: 'queued' | 'running' | 'ready' | 'failed' | 'used' | 'expired'
  step: number
  file: string | null
  bytes: number | null
  expiresAt: string | null
  usedAt: string | null
  error: string | null
  link: string | null
}

export const complianceQuery = (ws: string) => ({ queryKey: ['workspace', ws, 'compliance'] as const, queryFn: () => api<ApiCompliance>(`/workspaces/${ws}/compliance`) })
export const useLiveCompliance = (ws: string | undefined, on: boolean) => useQuery({ ...complianceQuery(ws ?? ''), enabled: on && !!ws, refetchOnWindowFocus: false })

const replace = <T,>(a: T[], items: T[]) => void a.splice(0, a.length, ...items)
/** A date the server gives as YYYY-MM-DD, at local midnight like the page's TODAY. */
export const localDay = (s: string) => {
  const [y, m, d] = s.slice(0, 10).split('-').map(Number)
  return new Date(y!, m! - 1, d!)
}
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const n = (v: number | undefined) => (v ?? 0).toLocaleString('en-US')
const long = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
const short = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })

const SAMPLE = { today: TODAY.getTime(), names: [...NAMES], exportPeople: [...EXPORT_PEOPLE], repos: [...HOLD_REPOS], life: LIFE.map((l) => ({ ...l })), parts: EXPORT_PARTS.map((p) => p[2]) }

export function applySample() {
  TODAY.setTime(SAMPLE.today)
  replace(NAMES, SAMPLE.names)
  replace(EXPORT_PEOPLE, SAMPLE.exportPeople)
  replace(HOLD_REPOS, SAMPLE.repos)
  for (const k of Object.keys(PERSON_ID)) delete PERSON_ID[k]
  SAMPLE.life.forEach((l, i) => Object.assign(LIFE[i]!, l))
  SAMPLE.parts.forEach((v, i) => (EXPORT_PARTS[i]![2] = v))
}

const size = (b: number) => (b >= 1e9 ? (b / 1e9).toFixed(1) + ' GB' : b >= 1e6 ? Math.round(b / 1e6) + ' MB' : '<1 MB')
/** Real sizes beside each part of an export. */
export function applyEstimate(sizes: Record<string, number>) {
  for (const p of EXPORT_PARTS) {
    const v = sizes[p[0] === 'autos' ? 'automations' : p[0]]
    if (v != null) p[2] = size(v)
  }
}

export function toHold(h: ApiHold): Hold {
  return {
    id: h.id,
    kind: h.kind,
    who: h.kind === 'repo' ? (h.repo ?? h.subject) : h.subject,
    matter: h.matter,
    by: h.by ?? 'an admin',
    on: short.format(new Date(h.placedOn)),
    review: h.reviewOn ? long.format(localDay(h.reviewOn)) : 'No date, until lifted',
    keeps: `${n(h.keeps.tasks)} transcript${h.keeps.tasks === 1 ? '' : 's'} · ${n(h.keeps.events)} audit event${h.keeps.events === 1 ? '' : 's'}`,
  }
}

export function toRequest(r: ApiRequest, holds: ApiHold[]): DeletionRequest {
  const f = r.found ?? {}
  const st = r.status === 'deleted' ? 'done' : r.status
  // The clock bar counts from the day it came in; days already paused move that day on.
  const on = localDay(r.received)
  on.setDate(on.getDate() + r.pausedDays)
  const hold = st === 'held' ? holds.find((h) => (h.kind === 'person' && ((r.userId && h.userId === r.userId) || h.subject === r.who)) || h.kind === 'repo') : undefined
  return {
    id: r.id,
    who: r.who,
    what: r.ask,
    sub: r.source,
    on,
    days: r.days,
    st,
    scope: [
      ['Profile and sign-in history', f.profile ? '1' : '0'],
      ['Task transcripts and logs they started', n(f.transcripts)],
      ['Comments on other people’s tasks', n(f.comments)],
      ['Personal API tokens', n(f.tokens)],
      ...(f.mentions ? ([['Mentions in other tasks', n(f.mentions)]] as [string, string][]) : []),
    ],
    note: 'Pull requests already in GitHub stay there. Ask GitHub separately if they must go.',
    found: st === 'finding' ? (f.mentions ? `${n(f.mentions)} task transcript${f.mentions === 1 ? '' : 's'} mention it` : 'searching transcripts, comments and audit events…') : undefined,
    hold: hold?.id,
    holdOn: r.pausedAt ? localDay(r.pausedAt) : undefined,
    doneOn: r.doneAt ? localDay(r.doneAt) : undefined,
    receipt: r.receipt ?? undefined,
    backupsClear: r.backupsClear ? localDay(r.backupsClear) : undefined,
  }
}

export function applyLive(d: ApiCompliance) {
  const now = new Date()
  TODAY.setTime(new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime())
  for (const k of Object.keys(PERSON_ID)) delete PERSON_ID[k]
  for (const p of d.people) PERSON_ID[p.name] = p.id
  replace(NAMES, d.people.map((p) => p.name))
  replace(EXPORT_PEOPLE, d.people.filter((p) => !p.former).map((p) => p.name))
  replace(HOLD_REPOS, d.repos)
  const days = Number(d.retention.days)
  Object.assign(LIFE[0]!, {
    days,
    v: `${days} days`,
    note: d.retention.groups.length ? d.retention.groups.map((g) => `${g.group} group: ${g.days} days`).join(' · ') : 'The same for every group',
  })
  return { reqs: d.requests.map((r) => toRequest(r, d.holds)), holds: d.holds.map(toHold) }
}

/** Save a file the server builds (a receipt or a report) to the computer. */
async function save(path: string, name: string) {
  const res = await apiFetch(path)
  if (!res.ok) throw new ApiError(res.status, (await res.text().catch(() => '')) || res.statusText)
  const a = document.createElement('a')
  a.href = URL.createObjectURL(await res.blob())
  a.download = name
  document.body.append(a)
  a.click()
  setTimeout(() => {
    URL.revokeObjectURL(a.href)
    a.remove()
  }, 500)
}

const REPORT_NAMES = ['access-review', 'audit-summary', 'data-inventory', 'deletion-log']
/** The review choices in the hold dialog, as dates the server keeps. */
const reviewOn = (r: string) => (r === REVIEW_DATES[REVIEW_DATES.length - 1] ? null : Number.isNaN(Date.parse(r)) ? null : iso(new Date(r)))

export const complianceApi = {
  log: (ws: string, q: { who: string; what: string; ago: number; days: number }) => {
    const d = new Date(TODAY)
    d.setDate(d.getDate() - q.ago)
    return post<ApiRequest>(`/workspaces/${ws}/compliance/requests`, { who: q.who, ask: q.what, received: iso(d), days: q.days })
  },
  review: (ws: string, id: string) => post<ApiRequest>(`/workspaces/${ws}/compliance/requests/${id}/review`, {}),
  run: (ws: string, id: string) => post<ApiRequest>(`/workspaces/${ws}/compliance/requests/${id}/run`, { confirm: 'delete' }),
  receipt: (ws: string, id: string, who: string) => save(`/workspaces/${ws}/compliance/requests/${id}/receipt.csv`, `deletion-receipt-${who.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.csv`),
  hold: (ws: string, h: { kind: 'person' | 'repo'; who: string; matter: string; review: string }) =>
    post<{ id: string; frozen: string[] }>(`/workspaces/${ws}/compliance/holds`, {
      kind: h.kind,
      person: h.kind === 'person' ? (PERSON_ID[h.who] ?? null) : null,
      name: h.kind === 'person' && !PERSON_ID[h.who] ? h.who : null,
      repo: h.kind === 'repo' ? h.who : null,
      matter: h.matter,
      reviewOn: reviewOn(h.review),
    }),
  lift: (ws: string, hid: string) => api<{ ok: true; thawed: string[] }>(`/workspaces/${ws}/compliance/holds/${hid}`, { method: 'DELETE' }),
  report: (ws: string, i: number, file: string) => save(`/workspaces/${ws}/compliance/reports/${REPORT_NAMES[i]}`, `${file}-${iso(TODAY)}.csv`),
  estimate: (ws: string, person?: string) => api<{ sizes: Record<string, number>; total: number }>(`/workspaces/${ws}/compliance/export/estimate${person ? `?person=${person}` : ''}`),
  startExport: (ws: string, b: { person: string | null; include: string[]; csvOnly: boolean }) =>
    post<{ id: string }>(`/workspaces/${ws}/compliance/exports`, { scope: b.person ? 'person' : 'workspace', person: b.person ? (PERSON_ID[b.person] ?? null) : null, include: b.include, format: b.csvOnly ? 'csv' : 'json' }),
  exportStatus: (ws: string, id: string) => api<ApiExport>(`/workspaces/${ws}/compliance/exports/${id}`),
  /** The one-time link, opened straight from the server. */
  download: (link: string) => {
    const a = document.createElement('a')
    a.href = API_URL + link
    a.rel = 'noopener'
    document.body.append(a)
    a.click()
    a.remove()
  },
}
