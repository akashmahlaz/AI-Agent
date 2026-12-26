// Sample analytics for Kirana Labs (design: analytics.html), labelled as
// sample on the page. Numbers are for the last 30 days and scale with the
// range. When the server has analytics, these become queries of the same
// shape. People are the board's, so names and avatar colours agree.

export type Range = 7 | 30 | 90

export type GroupStats = {
  /** Pull requests opened and merged, in 30 days. */
  o: number
  m: number
  /** Hours saved, in 30 days. */
  h: number
  /** Review outcomes in %: merged first time, merged after a change, closed. */
  pass: [number, number, number]
  /** Median minutes: planning, coding, testing, agent review, waiting for a person. */
  flow: [number, number, number, number, number]
  repos: string[]
}

export const G: Record<string, GroupStats> = {
  Payments: { o: 48, m: 41, h: 320, pass: [81, 15, 4], flow: [4, 18, 10, 3, 150], repos: ['billing-api', 'kirana-app'] },
  Storefront: { o: 52, m: 44, h: 350, pass: [79, 17, 4], flow: [3, 21, 8, 3, 140], repos: ['kirana-app', 'dukaan-web', 'design-system'] },
  Platform: { o: 24, m: 19, h: 170, pass: [74, 20, 6], flow: [6, 24, 11, 4, 205], repos: ['ride-share-server', 'kirana-app'] },
  Mobile: { o: 31, m: 24, h: 210, pass: [71, 22, 7], flow: [4, 22, 13, 3, 190], repos: ['kirana-app'] },
  Data: { o: 18, m: 15, h: 110, pass: [83, 13, 4], flow: [5, 16, 12, 2, 120], repos: ['data-pipelines'] },
  Security: { o: 13, m: 8, h: 80, pass: [62, 30, 8], flow: [7, 15, 9, 6, 260], repos: ['billing-api', 'ride-share-server'] },
}
export let GROUP_NAMES = Object.keys(G)

/** [repository, merged in 30 days, pass rate %, minutes to merged]. */
export const REPO_STATS: [string, number, number, number][] = [
  ['kirana-app', 62, 80, 150],
  ['billing-api', 38, 77, 170],
  ['dukaan-web', 21, 82, 130],
  ['design-system', 12, 86, 95],
  ['data-pipelines', 11, 84, 125],
  ['ride-share-server', 7, 69, 240],
]

/** A person's card: a key of the board's PEOPLE, and their 30-day numbers. */
export type PersonStats = { who: string; group: string; merged: number; hours: number; reviews: number; shipped: string[] }

export const PEOPLE_STATS: PersonStats[] = [
  { who: 'akash', group: 'Platform', merged: 14, hours: 118, reviews: 9, shipped: ['Add UPI payments at checkout', 'Faster search index', 'Dark mode for the dashboard'] },
  { who: 'aiko', group: 'Security', merged: 5, hours: 52, reviews: 11, shipped: ['Audit log for admin actions', 'Rotate the payment gateway keys'] },
  { who: 'chen', group: 'Storefront', merged: 9, hours: 71, reviews: 6, shipped: ['Button focus rings', 'Add a tokens page to the design system'] },
  { who: 'daniel', group: 'Platform', merged: 6, hours: 49, reviews: 8, shipped: ['Driver ETA in the ride tracker', 'Trip receipts by email'] },
  { who: 'leila', group: 'Security', merged: 3, hours: 28, reviews: 7, shipped: ['Audit log for admin actions'] },
  { who: 'meera', group: 'Payments', merged: 12, hours: 96, reviews: 14, shipped: ['Invoice GST rounding', 'Refund status page'] },
  { who: 'noah', group: 'Mobile', merged: 7, hours: 58, reviews: 4, shipped: ['Push notification settings', 'Crash on empty search results'] },
  { who: 'priya', group: 'Payments', merged: 11, hours: 90, reviews: 5, shipped: ['Fraud score on new orders', 'Retry failed webhooks with backoff'] },
  { who: 'rohan', group: 'Storefront', merged: 8, hours: 63, reviews: 6, shipped: ['Dark mode for seller settings', 'Hindi language menu'] },
  { who: 'sara', group: 'Mobile', merged: 9, hours: 74, reviews: 5, shipped: ['Offline cart for the Android app', 'App size down by 3 MB'] },
  { who: 'tomas', group: 'Data', merged: 10, hours: 81, reviews: 9, shipped: ['Nightly sales rollup', 'Partition the orders table by month'] },
]

/** The agents' stages: [stage, agent, tone, letter]. */
export const AGC = [
  ['Planning', 'Planner', 'p1', 'P'],
  ['Coding', 'Coder', 'p2', 'C'],
  ['Testing', 'Tester', 'p3', 'T'],
  ['Agent review', 'Reviewer', 'p4', 'R'],
] as const

/** How a range scales the 30-day numbers, and its name in a sentence. */
export const RF: Record<Range, number> = { 7: 0.24, 30: 1, 90: 2.9 }
export const RNAME: Record<Range, string> = { 7: 'the last 7 days', 30: 'the last 30 days', 90: 'this quarter' }

export const fmtN = (n: number) => Math.round(n).toLocaleString('en-US')
export const fmtM = (m: number) => {
  m = Math.round(m)
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? ' ' + (m % 60) + 'm' : ''}`
}

/** A small seeded random generator, so the sample series stay the same between visits. */
export function rng(seed: number) {
  return () => {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export type Totals = {
  o: number
  m: number
  h: number
  pass: number[]
  flow: number[]
  /** Real numbers: change against the period before (% for counts, points for the pass rate). */
  d?: { o: number; m: number; pass: number; ttm: number }
  live?: boolean
  /** Live: h is the estimate of hand-made hours saved (else the agents' own hours, for lack of history). */
  est?: boolean
}

/** The headline numbers for a group (or 'all') and range. */
export function totals(grp: string, r: Range): Totals {
  if (LIVE.totals) return LIVE.totals
  const keys = grp === 'all' ? GROUP_NAMES : [grp]
  const f = RF[r]
  const t: Totals = { o: 0, m: 0, h: 0, pass: [0, 0, 0], flow: [0, 0, 0, 0, 0] }
  keys.forEach((k) => {
    const g = G[k]!
    t.o += g.o * f
    t.m += g.m * f
    t.h += g.h * f
    g.pass.forEach((v, i) => (t.pass[i]! += v * g.m))
    g.flow.forEach((v, i) => (t.flow[i]! += v * g.m))
  })
  const w = keys.reduce((a, k) => a + G[k]!.m, 0)
  t.pass = t.pass.map((v) => v / w)
  t.flow = t.flow.map((v) => v / w)
  // A quiet week: Security opened one pull request and merged none.
  if (grp === 'Security' && r === 7) {
    t.o = 1
    t.m = 0
    t.h = 0
  }
  t.o = Math.round(t.o)
  t.m = Math.round(t.m)
  t.h = Math.round(t.h / 10) * 10
  return t
}

export type Point = { d: Date; v: number }

/** Pull requests opened and merged per day (per week for a quarter), adding up to the totals. */
export function series(t: Totals, grp: string, r: Range) {
  if (LIVE.series) return LIVE.series
  const n = r === 90 ? 13 : r
  const R = rng(r * 31 + grp.length * 7)
  const o: Point[] = []
  const m: Point[] = []
  const today = new Date(2026, 11, 25)
  for (let i = 0; i < n; i++) {
    const d = new Date(today)
    d.setDate(today.getDate() - (r === 90 ? (n - 1 - i) * 7 : n - 1 - i))
    const wk = r !== 90 && (d.getDay() === 0 || d.getDay() === 6) ? 0.35 : 1
    const grow = 0.8 + (0.4 * i) / n
    o.push({ d, v: wk * grow * (0.7 + R() * 0.6) })
    m.push({ d, v: wk * grow * (0.65 + R() * 0.6) })
  }
  const so = o.reduce((a, x) => a + x.v, 0)
  const sm = m.reduce((a, x) => a + x.v, 0)
  o.forEach((x) => (x.v = Math.round((x.v / so) * t.o)))
  m.forEach((x) => (x.v = Math.round((x.v / sm) * t.m)))
  return { o, m }
}

export const dlabel = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

// ---------- the server's numbers ----------

/** What GET /workspaces/{id}/analytics answers. */
export interface ApiTot {
  o: number
  m: number
  h: number
  pass: [number, number, number]
  toMerge: number
  wait: number
  /** Estimated hand-made hours saved, in tens; null until the workspace has history. */
  saved?: number | null
}
export interface ApiAnalytics {
  range: number
  totals: ApiTot
  prev: ApiTot
  series: { d: string; o: number; m: number }[]
  groups: Record<string, ApiTot>
  /** [repository, merged, hours, opened, pass rate %, minutes to merged] */
  repos: [string, number, number, number, number, number][]
  agents: Record<string, { ms: number; runs: number }>
  people: { id: string; who: string; group: string; merged: number; hours: number; saved?: number | null; reviews: number; shipped: string[] }[]
  names: Record<string, { name: string; initial: string; tone: string; group: string }>
  tasks: number
}

/** The real view, when the page shows the server's numbers. */
export const LIVE: { totals?: Totals; series?: { o: Point[]; m: Point[] } } = {}

const SAMPLE = { G: structuredClone(G), names: [...GROUP_NAMES], repos: structuredClone(REPO_STATS), people: structuredClone(PEOPLE_STATS), rf: { ...RF } }

const pct = (p: [number, number, number]): [number, number, number] => {
  const n = p[0] + p[1] + p[2]
  return n ? [(p[0] / n) * 100, (p[1] / n) * 100, (p[2] / n) * 100] : [0, 0, 0]
}
const change = (now: number, before: number) => (before ? Math.round(((now - before) / before) * 100) : 0)

/**
 * Puts the server's numbers on the page: `all` is the whole workspace (the
 * groups card), `view` the group shown (the same answer when it's everyone).
 * With no argument, the sample comes back.
 */
export function setLive(d?: { all: ApiAnalytics; view: ApiAnalytics; grp: string }) {
  if (!d) {
    delete LIVE.totals
    delete LIVE.series
    for (const k of Object.keys(G)) delete G[k]
    Object.assign(G, structuredClone(SAMPLE.G))
    GROUP_NAMES = [...SAMPLE.names]
    REPO_STATS.splice(0, REPO_STATS.length, ...structuredClone(SAMPLE.repos))
    PEOPLE_STATS.splice(0, PEOPLE_STATS.length, ...structuredClone(SAMPLE.people))
    Object.assign(RF, SAMPLE.rf)
    return
  }
  // Average minutes per agent step, from the agents' runs.
  const mins = (k: string) => {
    const a = d.view.agents[k]
    return a && a.runs ? a.ms / a.runs / 60000 : 0
  }
  const agentFlow: [number, number, number, number] = [mins('P'), mins('C'), mins('T'), mins('R')]
  const stats = (t: ApiTot, repos: string[]): GroupStats => ({ o: t.o, m: t.m, h: t.h, pass: pct(t.pass), flow: [agentFlow[0], agentFlow[1], agentFlow[2], agentFlow[3], t.wait], repos })
  for (const k of Object.keys(G)) delete G[k]
  for (const [k, t] of Object.entries(d.all.groups)) G[k] = stats(t, [])
  if (d.grp !== 'all' && G[d.grp]) G[d.grp]!.repos = d.view.repos.map((r) => r[0])
  GROUP_NAMES = Object.keys(G).sort()
  for (const k of Object.keys(RF) as unknown as Range[]) RF[k] = 1
  REPO_STATS.splice(0, REPO_STATS.length, ...d.view.repos.map((r): [string, number, number, number] => [r[0], r[1], r[4], r[5]]))
  PEOPLE_STATS.splice(0, PEOPLE_STATS.length, ...d.view.people.map((p) => ({ who: p.id, group: p.group, merged: p.merged, hours: p.saved ?? p.hours, reviews: p.reviews, shipped: p.shipped })))
  const t = d.view.totals
  const now = pct(t.pass)
  const before = pct(d.view.prev.pass)
  LIVE.totals = {
    o: t.o,
    m: t.m,
    h: t.saved ?? Math.round(t.h),
    est: t.saved != null,
    pass: now,
    // The agents' part, then waiting for a person, so they add up to request-to-merged.
    flow: [...agentFlow, Math.max(t.wait, t.toMerge - agentFlow.reduce((a, b) => a + b, 0))],
    d: { o: change(t.o, d.view.prev.o), m: change(t.m, d.view.prev.m), pass: Math.round(now[0] - before[0]), ttm: change(t.toMerge, d.view.prev.toMerge) },
    live: true,
  }
  LIVE.series = {
    o: d.view.series.map((x) => ({ d: new Date(x.d), v: x.o })),
    m: d.view.series.map((x) => ({ d: new Date(x.d), v: x.m })),
  }
}
