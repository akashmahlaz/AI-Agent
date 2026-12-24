/**
 * Sample data for the status page preview. The incidents below match the incident history,
 * and the uptime bars are built from them.
 */

export type Level = 'ok' | 'deg' | 'part' | 'maj' | 'mnt'

export const LEVEL_LABEL: Record<Level, string> = { ok: 'No incidents', deg: 'Degraded', part: 'Partial outage', maj: 'Major outage', mnt: 'Maintenance' }
export const LEVEL_COLOR: Record<Level, string> = { ok: 'var(--ok)', deg: 'var(--deg)', part: 'var(--part)', maj: 'var(--maj)', mnt: 'var(--mnt)' }
export const LEGEND: { level: Level; label: string }[] = [
  { level: 'ok', label: 'Working' },
  { level: 'deg', label: 'Degraded' },
  { level: 'part', label: 'Partial outage' },
  { level: 'maj', label: 'Major outage' },
  { level: 'mnt', label: 'Maintenance' },
]

/** An incident on one day: level, minutes, title. */
type DayEvent = [Level, number, string]
export type Component = { name: string; about: string; events: Record<string, DayEvent> }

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
export const dayDate = (i: number) => new Date(END - (DAYS - 1 - i) * 864e5)
export const dayLabel = (i: number) => dayDate(i).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const dayIndex = (iso: string) => Math.round((new Date(`${iso}T00:00:00Z`).getTime() - dayDate(0).getTime()) / 864e5)

export type Day = { level: Level; minutes: number; title: string }

/** One entry per day, oldest first, and the uptime over the 90 days (maintenance does not count). */
export function history(c: Component) {
  const days: Day[] = Array.from({ length: DAYS }, () => ({ level: 'ok', minutes: 0, title: '' }))
  for (const [iso, [level, minutes, title]] of Object.entries(c.events)) {
    const i = dayIndex(iso)
    if (days[i]) days[i] = { level, minutes, title }
  }
  const down = Object.values(c.events)
    .filter((e) => e[0] !== 'mnt')
    .reduce((a, e) => a + e[1], 0)
  return { days, uptime: (100 - (down / (DAYS * 1440)) * 100).toFixed(2) }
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
