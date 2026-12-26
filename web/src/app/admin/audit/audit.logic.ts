// Filtering, time buckets and time formatting for the audit log.
import type { GroupId } from '@/app/org/data'
import { GNAME, H, HOURS, MIN, START, T, TYPES, groupsOfName, plain, type AuditEvent, type TypeId } from './audit.data'

/** UTC or the viewer's own zone (the design's sample is set in India). */
export type Tz = string
export const LOCAL_TZ: Tz = import.meta.env.DEV ? 'Asia/Kolkata' : Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
/** "IST", "CET", "UTC"… */
export const zoneShort = (tz: Tz) =>
  tz === 'UTC' ? 'UTC' : (new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' }).formatToParts(Date.now()).find((p) => p.type === 'timeZoneName')?.value ?? tz)
/** "India (IST)", "Berlin (CET)", "UTC". */
export const zoneLong = (tz: Tz) => (tz === 'UTC' ? 'UTC' : tz === 'Asia/Kolkata' ? 'India (IST)' : `${(tz.split('/').pop() ?? tz).replace(/_/g, ' ')} (${zoneShort(tz)})`)

/** The live workspace's group names, by id (the chips name a group). */
let LIVE_GROUP_NAMES = new Map<string, string>()
export const setGroupNames = (m: Map<string, string>) => void (LIVE_GROUP_NAMES = m)
const groupName = (id: string) => LIVE_GROUP_NAMES.get(id) ?? id

export interface Filters {
  q: string
  /** '' anyone, '@agents' agents and systems, or a person's name. */
  person: string
  group: GroupId | string
  repo: string
  days: number
  types: Set<TypeId>
  /** Hour buckets [from, to], inclusive, picked on the timeline. */
  range: [number, number] | null
}

export const bucket = (t: number) => Math.floor((t - START) / H)

function inGroup(e: AuditEvent, g: GroupId | string) {
  if (e.actor.kind === 'person') return e.actor.groups.includes(g)
  if (e.on) return groupsOfName(e.on).includes(g)
  return false
}

/** Does an event pass the filters? `ignoreRange` for the timeline itself. */
export function match(e: AuditEvent, F: Filters, now: number, ignoreRange = false, types: Set<TypeId> = F.types) {
  if (!types.has(e.type)) return false
  if (F.person === '@agents' ? e.actor.kind === 'person' : F.person && e.actor.n !== F.person) return false
  if (F.group && !inGroup(e, F.group)) return false
  if (F.repo && e.repo !== F.repo) return false
  if (now - e.t > F.days * 24 * H) return false
  if (!ignoreRange && F.range) {
    const i = bucket(e.t)
    if (i < F.range[0] || i > F.range[1]) return false
  }
  if (F.q) {
    const a = e.actor
    const hay = (a.n + ' ' + plain(e.s) + ' ' + (e.ip || '') + ' ' + e.id + ' ' + (e.repo || '') + ' ' + (a.kind === 'person' ? a.e : '') + ' ' + (e.city || '')).toLowerCase()
    if (!F.q.toLowerCase().split(/\s+/).every((w) => hay.includes(w))) return false
  }
  return true
}

/** Per hour, per type, the events that pass every filter but the time range. */
export function hourCounts(ev: AuditEvent[], F: Filters, now: number) {
  const c = Array.from({ length: HOURS }, () => Object.fromEntries(TYPES.map((t) => [t.id, 0])) as Record<TypeId, number>)
  for (const e of ev) {
    if (!match(e, F, now, true)) continue
    const i = bucket(e.t)
    if (i >= 0 && i < HOURS) c[i]![e.type]++
  }
  return c
}

/** The words a search highlights (longer than one letter). */
export function searchWords(q: string): RegExp | null {
  const words = q
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 1)
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return words.length ? new RegExp('(' + words.join('|') + ')', 'gi') : null
}

// ---------- time formatting, in the chosen time zone ----------
export const fmtT = (tz: Tz, t: number, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, ...o }).format(t)
export const hm = (tz: Tz, t: number) => fmtT(tz, t, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
export const dayKey = (tz: Tz, t: number) => fmtT(tz, t, { year: 'numeric', month: '2-digit', day: '2-digit' })
export const dayLabel = (tz: Tz, t: number) => fmtT(tz, t, { weekday: 'long', month: 'long', day: 'numeric' })
export const agoS = (now: number, t: number) => {
  const m = Math.round((now - t) / MIN)
  return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + 'h ago' : Math.round(m / 1440) + 'd ago'
}
export const hourLabel = (tz: Tz, i: number) => fmtT(tz, START + i * H, { weekday: 'short', day: 'numeric', month: 'short' }) + ', ' + hm(tz, START + i * H)
export function rangeLabel(tz: Tz, range: [number, number] | null) {
  if (!range) return ''
  const [a, b] = range
  if (a === b) return hourLabel(tz, a) + '\u2013' + hm(tz, START + (b + 1) * H)
  return hourLabel(tz, a) + ' \u2013 ' + (Math.floor(a / 24) === Math.floor(b / 24) ? hm(tz, START + (b + 1) * H) : hourLabel(tz, b + 1))
}

/** The applied filters as removable chips: [key, label, value]. */
export type ChipKey = 'q' | 'person' | 'group' | 'repo' | 'types' | 'range'
export function chipsOf(F: Filters, tz: Tz): [ChipKey, string, string][] {
  const c: [ChipKey, string, string][] = []
  if (F.q) c.push(['q', 'Search', F.q])
  if (F.person) c.push(['person', 'Person', F.person === '@agents' ? 'Agents and systems' : F.person])
  if (F.group) c.push(['group', 'Group', GNAME[F.group as GroupId] ?? groupName(F.group)])
  if (F.repo) c.push(['repo', 'Repository', F.repo])
  if (F.types.size < TYPES.length) c.push(['types', 'Types', [...F.types].map((t) => T[t].n).join(', ') || 'none'])
  if (F.range) c.push(['range', 'Time', rangeLabel(tz, F.range)])
  return c
}

/** The event as the "Raw event" JSON (secrets redacted). */
export function eventJson(e: AuditEvent) {
  const a = e.actor
  const red = (v: string | null) => (v === 'hidden' ? '[redacted]' : v)
  return {
    id: e.id,
    type: e.type,
    time: new Date(e.t).toISOString(),
    actor: a.kind === 'person' ? { type: 'user', name: a.n, email: a.e, role: a.role } : { type: a.kind === 'agent' ? 'agent' : 'system', name: a.n, ...(e.on ? { on_behalf_of: e.on } : {}) },
    action: plain(e.s),
    ...(e.repo ? { repository: 'kirana-labs/' + e.repo } : {}),
    ...(e.ip ? { ip: e.ip, location: e.city, device: e.dev } : {}),
    outcome: e.fail ? 'failure' : 'success',
    ...(e.ch.length ? { changes: e.ch.map(([f, b, af]) => ({ field: f, before: red(b), after: red(af) })) } : {}),
    ...(e.why ? { reason: e.why } : {}),
  }
}
