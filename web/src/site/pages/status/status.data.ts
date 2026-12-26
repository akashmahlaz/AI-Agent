/**
 * The status page's data: the shapes the server answers with (GET /status/*), helpers that turn
 * them into what the page draws, and the design's sample data, shown only while the live data
 * can't be reached.
 */

export type Level = 'ok' | 'deg' | 'part' | 'maj' | 'mnt'

/** A day can also have no data, before the checker started counting. */
export type DayLevel = Level | 'none'
export const LEVEL_LABEL: Record<DayLevel, string> = { ok: 'No incidents', deg: 'Degraded', part: 'Partial outage', maj: 'Major outage', mnt: 'Maintenance', none: 'Not checked yet' }
export const LEVEL_COLOR: Record<DayLevel, string> = { ok: 'var(--ok)', deg: 'var(--deg)', part: 'var(--part)', maj: 'var(--maj)', mnt: 'var(--mnt)', none: 'var(--line)' }
export const LEGEND: { level: Level; label: string }[] = [
  { level: 'ok', label: 'Working' },
  { level: 'deg', label: 'Degraded' },
  { level: 'part', label: 'Partial outage' },
  { level: 'maj', label: 'Major outage' },
  { level: 'mnt', label: 'Maintenance' },
]

/** An incident on one day: level, minutes, title. */
type DayEvent = [Level, number, string]
export type Component = {
  name: string
  about: string
  events: Record<string, DayEvent>
  /** Live only: the state now, the first day with data, the server's uptime and the last day (UTC ms). */
  state?: Level
  since?: string | null
  uptime?: string | null
  end?: number
}

export const GROUPS: { title: string; components: Component[] }[] = [
  {
    title: 'Product',
    components: [
      { name: 'Web app', about: 'Sign-in, tasks, review', events: {} },
      { name: 'Phone apps and notifications', about: 'Push, replies from the lock screen', events: { '2026-10-21': ['deg', 47, 'Phone notifications delayed'] } },
    ],
  },
  {
    title: 'Agents',
    components: [
      { name: 'Agent runtime', about: 'Planner, Coder, Tester, Reviewer', events: {} },
      { name: 'Model provider gateway', about: 'Routing to your providers', events: { '2026-10-03': ['part', 24, 'Errors reaching one model provider'] } },
    ],
  },
  {
    title: 'Workspaces',
    components: [
      { name: 'Workspace start-up', about: 'Preparing new workspaces', events: { '2026-11-14': ['part', 112, 'Slow workspace start-up in one region'] } },
      { name: 'Snapshots and storage', about: 'Saving and restoring state', events: {} },
    ],
  },
  {
    title: 'Integrations',
    components: [
      { name: 'GitHub App and webhooks', about: 'Repositories, branches, pull requests', events: { '2026-12-09': ['deg', 38, 'Delayed GitHub webhooks'] } },
      { name: 'Tasks API', about: 'REST and event streams', events: { '2026-11-30': ['mnt', 20, 'Planned maintenance'] } },
    ],
  },
]

/** 90 days ending 24 Dec 2026. */
export const DAYS = 90
const END = Date.UTC(2026, 11, 24)
export const dayDate = (i: number, end = END) => new Date(end - (DAYS - 1 - i) * 864e5)
export const dayLabel = (i: number, end = END) => dayDate(i, end).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const dayIndex = (iso: string, end = END) => Math.round((new Date(`${iso}T00:00:00Z`).getTime() - dayDate(0, end).getTime()) / 864e5)

export type Day = { level: DayLevel; minutes: number; title: string }

/** One entry per day, oldest first, and the uptime over the 90 days (maintenance does not count). */
export function history(c: Component) {
  const end = c.end ?? END
  const first = c.since === undefined ? 0 : c.since === null ? DAYS : Math.max(0, dayIndex(c.since, end))
  const days: Day[] = Array.from({ length: DAYS }, (_, i) => ({ level: i < first ? 'none' : 'ok', minutes: 0, title: '' }))
  for (const [iso, [level, minutes, title]] of Object.entries(c.events)) {
    const i = dayIndex(iso, end)
    if (days[i]) days[i] = { level, minutes, title }
  }
  const down = Object.values(c.events)
    .filter((e) => e[0] !== 'mnt')
    .reduce((a, e) => a + e[1], 0)
  const uptime = c.uptime !== undefined ? c.uptime : (100 - (down / (DAYS * 1440)) * 100).toFixed(2)
  return { days, uptime }
}

/** `text` may hold `code` in backticks. */
export type Update = { label: string; time: string; text: string; link?: { text: string; hash: string; after: string } }
export type Incident = { title: string; when: string; level: Level; open?: boolean; updates: Update[] }

/** Incident history, grouped by month, newest first. A month with no incidents carries `none`. */
export const INCIDENTS: { month: string; none?: string; incidents: Incident[] }[] = [
  {
    month: 'December 2026',
    incidents: [
      {
        title: 'Delayed GitHub webhooks',
        when: '9 Dec 2026 · 14:06 to 14:44 · 38 minutes',
        level: 'deg',
        open: true,
        updates: [
          { label: 'Resolved', time: '14:44', text: 'All queued webhook events have been processed. New pushes and pull request events arrive within normal time. No events were lost.' },
          { label: 'Monitoring', time: '14:31', text: 'A worker that processes webhook events had stopped picking up work after a deploy. We restarted it and added capacity; the backlog is draining.' },
          { label: 'Investigating', time: '14:09', text: 'Branch lists and pull request status can lag by up to 20 minutes. Running tasks are not affected. Opening a pull request still works.' },
        ],
      },
      {
        title: 'Tasks API maintenance',
        when: '30 Nov 2026 · 02:00 to 02:20 · 20 minutes',
        level: 'mnt',
        updates: [
          { label: 'Completed', time: '02:20', text: 'Maintenance finished ahead of schedule. Creating tasks through the API works again.' },
          { label: 'Started', time: '02:00', text: "Planned maintenance on the API's queue. Creating tasks returns `503` with `Retry-After`; reads keep working." },
        ],
      },
    ],
  },
  {
    month: 'November 2026',
    incidents: [
      {
        title: 'Slow workspace start-up in one region',
        when: '14 Nov 2026 · 08:12 to 10:04 · 1 hour 52 minutes',
        level: 'part',
        updates: [
          { label: 'Resolved', time: '10:04', text: 'Start-up times are back to normal in all regions. Tasks that waited were started in order, with nothing lost. The longer-term fix, cached dependency layers, shipped in ', link: { text: 'version 2.2', hash: 'v2-2', after: '.' } },
          { label: 'Identified', time: '09:02', text: 'A storage volume holding dependency caches in one region was running at its throughput limit, so new workspaces took up to 9 minutes to prepare. We are moving caches to fresh volumes.' },
          { label: 'Investigating', time: '08:20', text: 'Some new tasks are waiting several minutes before agents start. Running workspaces are not affected.' },
        ],
      },
    ],
  },
  {
    month: 'October 2026',
    incidents: [
      {
        title: 'Phone notifications delayed',
        when: '21 Oct 2026 · 19:30 to 20:17 · 47 minutes',
        level: 'deg',
        updates: [
          { label: 'Resolved', time: '20:17', text: 'Notifications are delivered on time again. Delayed notifications were sent once, not duplicated.' },
          { label: 'Investigating', time: '19:41', text: 'Notifications that a task is ready for review are arriving up to 30 minutes late. The tasks themselves are finishing normally and show up in the app.' },
        ],
      },
      {
        title: 'Errors reaching one model provider',
        when: '3 Oct 2026 · 11:48 to 12:12 · 24 minutes',
        level: 'part',
        updates: [
          { label: 'Resolved', time: '12:12', text: 'The provider recovered. Agents on Auto had already moved to another provider where one was configured; tasks with only this provider resumed on their own.' },
          { label: 'Identified', time: '11:55', text: 'One upstream model provider is returning errors. Tasks using only that provider are paused, not failed, and will continue when it recovers.' },
        ],
      },
    ],
  },
  { month: 'September 2026', none: 'No incidents from 26 to 30 September.', incidents: [] },
]

/**
 * The heartbeat line, the sparkline and the running-workspaces counter share one seeded random
 * sequence, so the preview looks the same on every visit.
 */
export function seeded(seed = 7) {
  let s = seed
  return () => (s = (s * 16807) % 2147483647) / 2147483647
}

/** One beat per agent step, with small natural variation; the second half repeats the first so it loops. */
export function heartbeatPath(rnd: () => number) {
  let d = 'M0 60'
  let x = 0
  while (x < 980) {
    const a = 26 + rnd() * 18
    const gap = 46 + rnd() * 50
    d += ` L${(x += gap)} 60 L${(x += 6)} 54 L${(x += 6)} 60 L${(x += 8)} 60 L${(x += 4)} ${60 - a} L${(x += 6)} ${74} L${(x += 5)} 60 L${(x += 14)} 60 L${(x += 10)} 52 L${(x += 10)} 60`
  }
  const shifted = d.replace(/L([\d.]+) /g, (_m, n: string) => `L${(+n + 1000).toFixed(1)} `)
  return d + ' L1000 60 ' + shifted.replace(/^M0 60/, '') + ' L2000 60'
}

/** Median API response time over 24 hours, as a line and an area under it. */
export function sparkPaths(rnd: () => number) {
  const pts: [number, number][] = []
  for (let i = 0; i <= 48; i++) {
    const v = 142 + Math.sin(i / 5) * 12 + (rnd() - 0.5) * 16 + (i > 30 && i < 34 ? 14 : 0)
    pts.push([(i / 48) * 400, 90 - ((v - 100) / 90) * 90])
  }
  const line = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ')
  return { line, area: line + ' L400 90 L0 90 Z' }
}

// ---------------------------------------------------------------------------
// Live data (GET /status/components, /latency, /incidents, /maintenance, /heartbeat)
// ---------------------------------------------------------------------------

export type LiveComponents = {
  end: string
  days: number
  groups: { title: string; components: { key: string; name: string; about: string; state: Level; since: string | null; uptime: string | null; events: Record<string, DayEvent> }[] }[]
}
export type LiveLatency = { p50: number | null; p95: number | null; samples: number; points: (number | null)[] }
export type LiveIncident = {
  id: string
  kind: 'incident' | 'maintenance'
  title: string
  level: Exclude<Level, 'ok'>
  components: string[]
  startsAt: string
  plannedEnd: string | null
  endsAt: string | null
  impact: string | null
  updates: { label: string; text: string; at: string }[]
}
export type LiveHeartbeat = { now: number; window: number; steps: number[] }

/** The server's components as the page's groups. */
export function liveGroups(c: LiveComponents): typeof GROUPS {
  const end = new Date(`${c.end}T00:00:00Z`).getTime()
  return c.groups.map((g) => ({ title: g.title, components: g.components.map((x) => ({ name: x.name, about: x.about, events: x.events, state: x.state, since: x.since, uptime: x.uptime, end })) }))
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const hm = (d: Date) => d.toISOString().slice(11, 16)
const dmy = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

/** "1 hour 52 minutes". */
export function duration(mins: number) {
  const h = Math.floor(mins / 60)
  const m = Math.round(mins % 60)
  const p = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
  return h ? (m ? `${p(h, 'hour')} ${p(m, 'minute')}` : p(h, 'hour')) : p(Math.max(1, m), 'minute')
}

/** Incidents grouped by month, newest first, with a line for each month in the window that had none. */
export function liveMonths(list: LiveIncident[], now: Date, days = 90): typeof INCIDENTS {
  const from = new Date(now.getTime() - (days - 1) * 864e5)
  const out: typeof INCIDENTS = []
  let y = now.getUTCFullYear()
  let mo = now.getUTCMonth()
  while (y > from.getUTCFullYear() || (y === from.getUTCFullYear() && mo >= from.getUTCMonth())) {
    const inMonth = list.filter((i) => {
      const d = new Date(i.startsAt)
      return d.getUTCFullYear() === y && d.getUTCMonth() === mo
    })
    const month = `${MONTHS[mo]} ${y}`
    if (inMonth.length) {
      out.push({ month, incidents: inMonth.map((i, n) => toIncident(i, now, out.length === 0 && n === 0)) })
    } else {
      const first = y === from.getUTCFullYear() && mo === from.getUTCMonth() ? from.getUTCDate() : 1
      const last = y === now.getUTCFullYear() && mo === now.getUTCMonth() ? now.getUTCDate() : new Date(Date.UTC(y, mo + 1, 0)).getUTCDate()
      out.push({ month, none: first === last ? `No incidents on ${first} ${MONTHS[mo]}.` : `No incidents from ${first} to ${last} ${MONTHS[mo]}.`, incidents: [] })
    }
    mo -= 1
    if (mo < 0) {
      mo = 11
      y -= 1
    }
  }
  return out
}

function toIncident(i: LiveIncident, now: Date, newest: boolean): Incident {
  const start = new Date(i.startsAt)
  const end = i.endsAt ? new Date(i.endsAt) : null
  const mins = ((end ?? now).getTime() - start.getTime()) / 60000
  const when = end ? `${dmy(start)} · ${hm(start)} to ${hm(end)} · ${duration(mins)}` : `${dmy(start)} · since ${hm(start)} · ${duration(mins)} so far`
  return {
    title: i.title,
    when,
    level: i.kind === 'maintenance' ? 'mnt' : i.level,
    open: newest || !end,
    updates: i.updates.map((u) => ({ label: u.label, time: hm(new Date(u.at)), text: u.text })),
  }
}

/** The maintenance card's words for the next planned window. */
export function maintenanceCard(m: LiveIncident) {
  const s = new Date(m.startsAt)
  const e = m.plannedEnd ? new Date(m.plannedEnd) : null
  const day = s.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
  const window = e ? `${day}, ${hm(s)} to ${hm(e)} UTC.` : `${day}, from ${hm(s)} UTC.`
  return { mon: s.toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' }), day: s.getUTCDate(), title: m.title, text: [window, m.impact ?? m.updates.at(-1)?.text ?? ''].filter(Boolean).join(' ') }
}

/** The sparkline from the live half-hour medians; quiet half hours are skipped. */
export function liveSpark(points: (number | null)[]) {
  const vals = points.filter((v): v is number => v !== null)
  if (!vals.length) return { line: 'M0 90 L400 90', area: 'M0 90 L400 90 Z', lo: 0, hi: 0 }
  const lo = Math.min(...vals)
  const hi = Math.max(...vals)
  const span = Math.max(1, hi - lo)
  const pts = points.flatMap((v, i) => (v === null ? [] : [[(i / 47) * 400, 82 - ((v - lo) / span) * 70] as const]))
  const line = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ')
  const first = pts[0]![0].toFixed(1)
  const last = pts[pts.length - 1]![0].toFixed(1)
  return { line, area: `${line} L${last} 90 L${first} 90 Z`, lo: Math.round(lo), hi: Math.round(hi) }
}

/** One beat for each agent step that finished in the window, at its time; the second half repeats the first so it loops. */
export function liveHeartbeatPath(h: LiveHeartbeat, rnd: () => number) {
  const start = h.now - h.window
  const xs = h.steps.map((t) => ((t - start) / h.window) * 940 + 20).filter((x) => x >= 0 && x <= 980)
  let d = 'M0 60'
  let last = 0
  for (const x0 of xs) {
    const x = Math.max(x0, last + 2)
    if (x > 975) break
    const a = 26 + rnd() * 18
    d += ` L${x.toFixed(1)} 60 L${(x + 4).toFixed(1)} ${(60 - a).toFixed(1)} L${(x + 10).toFixed(1)} 74 L${(x + 15).toFixed(1)} 60`
    last = x + 15
  }
  const shifted = d.replace(/L([\d.]+) /g, (_m, n: string) => `L${(+n + 1000).toFixed(1)} `)
  return d + ' L1000 60 ' + shifted.replace(/^M0 60/, '') + ' L2000 60'
}
