// Sample billing for Kirana Labs (design: org-billing.html): group budgets,
// the month run forward, daily usage, extra-hour history, invoices and tax
// formats. Seats, hours and groups come from the shared workspace sample;
// billing.api.ts swaps in the live workspace's figures through `setMonth`
// and in-place list updates while the live state shows.
import { EXTRA, G, GROUPS, HOURS_POOL, HOURS_USED, MEMBERS, POOL, PRICE, groupHours, type Group, type GroupId } from '@/app/org/data'

export { EXTRA, POOL, PRICE }
export let SEATS = MEMBERS.length
export let POOLH = HOURS_POOL
export let USED = HOURS_USED
/** Today is December 25; the month has 31 days. */
export let TODAY = 25
export let DAYS = 31
/** The month's short and long names. */
export let MON = ['Dec', 'December']
/** The 1st of the next month, when invoices come: "Jan 1" or "January 1". */
export const nextFirst = (month: 'short' | 'long' = 'short') => `${new Intl.DateTimeFormat('en-US', { month, timeZone: 'UTC' }).format(new Date(Date.parse(`${MON[1]} 15, 2026 UTC`) + 31 * 864e5))} 1`
/** Swap the month's figures (the live workspace's, or the sample's again). */
export function setMonth(m: { seats: number; pool: number; used: number; today: number; days: number; mon?: string[] }) {
  SEATS = m.seats
  POOLH = m.pool
  USED = m.used
  TODAY = m.today
  DAYS = m.days
  MON = m.mon ?? ['Dec', 'December']
}
export const SAMPLE_MONTH = { seats: SEATS, pool: POOLH, used: USED, today: TODAY, days: DAYS }
/** Series colours, from the page's categorical palette. */
export const COL = ['var(--g1)', 'var(--g2)', 'var(--g3)', 'var(--g4)', 'var(--g5)', 'var(--g6)']

export type Rule = 'ask' | 'keep' | 'pause'
export interface Budget {
  budget: number
  alerts: number[]
  rule: Rule
}
export type Budgets = Record<GroupId, Budget>
export const DEF_B: Budgets = {
  payments: { budget: 2600, alerts: [80, 100], rule: 'ask' },
  storefront: { budget: 1800, alerts: [80, 100], rule: 'ask' },
  platform: { budget: 2200, alerts: [80, 100], rule: 'keep' },
  mobile: { budget: 1400, alerts: [80, 100], rule: 'ask' },
  data: { budget: 1100, alerts: [50, 80, 100], rule: 'pause' },
  security: { budget: 1000, alerts: [100], rule: 'keep' },
}
/** Hours approved on top of a group's budget this month (live workspace). */
export const GRANTED: Partial<Record<GroupId, number>> = {}
export const cloneB = (b: Budgets): Budgets => JSON.parse(JSON.stringify(b))
export const RULE: Record<Rule, string> = { ask: 'Asks an admin', keep: 'Keeps going', pause: 'Pauses new tasks' }
export const RULES: { id: Rule; n: string; d: string }[] = [
  { id: 'ask', n: 'Ask an admin', d: 'New tasks wait in the inbox until an admin approves more hours. Running tasks finish.' },
  { id: 'keep', n: 'Keep going', d: 'Draw from hours other groups haven’t used. Extra hours bill only if the whole pool runs out.' },
  { id: 'pause', n: 'Pause new tasks', d: 'Nothing new starts until the 1st. Running tasks finish.' },
]

/** A group with this month's hours and its colour. */
export interface BGroup extends Group {
  used: number
  col: string
}
export const G2: BGroup[] = GROUPS.map((g, i) => ({ ...g, used: groupHours(g.id), col: COL[i]! }))

// ---------- the month, run forward ----------
export interface LaneSim {
  /** Hours used by the chosen day. */
  h: number
  /** Budget, with any approved extra. */
  b: number
  /** The day it reaches the budget (fractional), or null. */
  hit: number | null
  stopped: boolean
  /** Hours by Dec 31 at this pace (held at the budget when the rule stops work). */
  full: number
  rate: number
}
export function sim(d: number, B: Budgets, approved: Partial<Record<GroupId, number>>, pace: number, capUsd: number) {
  const out = {} as Record<GroupId, LaneSim>
  let total = 0
  for (const g of G2) {
    const b = B[g.id].budget + (approved[g.id] || 0)
    const rate = (g.used / TODAY) * pace
    let h = g.used + rate * Math.max(0, d - TODAY)
    let hit: number | null = null
    let stopped = false
    const full = g.used + rate * (DAYS - TODAY)
    if (g.used >= b) hit = TODAY
    else if (full > b) hit = TODAY + (b - g.used) / rate
    if (hit !== null && d >= hit && B[g.id].rule !== 'keep') {
      h = Math.max(g.used, Math.min(h, b))
      stopped = true
    }
    out[g.id] = { h, b, hit, stopped, full: B[g.id].rule === 'keep' ? full : Math.min(full, Math.max(b, g.used)), rate }
    total += h - g.used
  }
  // The pool, then extra hours up to the cap; past the cap new work waits.
  total += USED
  const capH = capUsd / EXTRA
  let extra = Math.max(0, total - POOLH)
  let capped = false
  if (extra > capH) {
    extra = capH
    capped = true
  }
  return { out, total: Math.min(total, POOLH + capH), extra, capped }
}
export const dayName = (d: number) => MON[0] + ' ' + Math.min(DAYS, Math.floor(d)) + (d % 1 && d < DAYS ? ' ' + ['', 'morning', 'midday', 'evening'][Math.round((d % 1) * 4)] : '')
export const dayShort = (d: number) => dayName(d).replace(/ (morning|midday|evening)/, '')

// ---------- usage by day ----------
export type Dim = 'group' | 'person' | 'repo'
export interface Series {
  n: string
  v: number
  col: string
  sub: string
  extra: string
  mono?: boolean
  /** Hours per day, Dec 1 to today. */
  d: number[]
}
const weekday = (d: number) => new Date(Date.UTC(2026, 11, d)).getUTCDay()
function daily(total: number, seed: number) {
  let rs = seed
  const rnd = () => {
    rs |= 0
    rs = (rs + 0x6d2b79f5) | 0
    let t = Math.imul(rs ^ (rs >>> 15), 1 | rs)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const w: number[] = []
  for (let d = 1; d <= TODAY; d++) {
    const wd = weekday(d)
    let k = wd === 0 || wd === 6 ? 0.32 : 1
    if (d === 24) k = 0.7
    if (d === 25) k = 0.45
    w.push(k * (0.75 + rnd() * 0.5) * (1 + d / 60))
  }
  const s = w.reduce((a, b) => a + b, 0)
  return w.map((x) => (x / s) * total)
}
const SPLIT: Record<GroupId, Record<string, number>> = {
  payments: { 'billing-api': 0.6, 'kirana-app': 0.4 },
  storefront: { 'dukaan-web': 0.7, 'design-system': 0.3 },
  platform: { 'ride-share-server': 0.65, 'kirana-app': 0.15, 'data-pipelines': 0.2 },
  mobile: { 'kirana-app': 0.85, 'design-system': 0.15 },
  data: { 'data-pipelines': 1 },
  security: { 'billing-api': 0.5, 'ride-share-server': 0.5 },
}
/** The live workspace's hours by day, when the live state shows. */
export const LIVE_SERIES: Partial<Record<Dim, Series[]>> = {}
export function series(dim: Dim, B: Budgets): Series[] {
  const live = LIVE_SERIES[dim]
  if (live) return dim === 'group' ? live.map((s, i) => ({ ...s, extra: G2[i] && B[G2[i].id] ? `${Math.round((s.v / B[G2[i].id].budget) * 100)}% of budget` : s.extra })) : live
  let S: Omit<Series, 'd'>[]
  if (dim === 'group') S = G2.map((g, i) => ({ n: g.n, v: g.used, col: COL[i]!, sub: g.lead, extra: `${Math.round((g.used / B[g.id].budget) * 100)}% of budget` }))
  else if (dim === 'person') {
    const top = MEMBERS.slice()
      .sort((a, b) => b.hrs - a.hrs)
      .slice(0, 5)
    const rest = USED - top.reduce((a, m) => a + m.hrs, 0)
    S = [
      ...top.map((m, i) => ({ n: m.n, v: m.hrs, col: COL[i]!, sub: m.groups.map((x) => G[x].n).join(', '), extra: m.tasks + ' tasks' })),
      { n: `Everyone else (${MEMBERS.length - 5})`, v: rest, col: COL[5]!, sub: 'All groups', extra: 'about ' + Math.round(rest / (MEMBERS.length - 5)) + ' h each' },
    ]
  } else {
    const R: Record<string, number> = {}
    G2.forEach((g) => Object.entries(SPLIT[g.id]).forEach(([r, k]) => (R[r] = (R[r] || 0) + g.used * k)))
    S = Object.entries(R)
      .sort((a, b) => b[1] - a[1])
      .map(([r, v], i) => ({ n: r, v: Math.round(v), col: COL[i]!, mono: true, sub: G2.filter((g) => SPLIT[g.id][r]).map((g) => g.n).join(', '), extra: Math.round(v / 6.5) + ' tasks' }))
  }
  return S.map((s, i) => ({ ...s, d: daily(s.v, 100 + i * 7 + (dim === 'person' ? 50 : dim === 'repo' ? 90 : 0)) }))
}

// ---------- extra hours by month ----------
export const XH0: [string, number, string][] = [
  ['Sep', 0, 'Sep 2026: 30 seats, no extra hours'],
  ['Oct', 0, 'Oct 2026: 41 seats, no extra hours'],
  ['Nov', 153, 'Nov 2026: 612 extra hours during the Diwali sale'],
  ['Dec', 0, 'Dec 2026 so far'],
]
export const XH_NEW: [string, number, string][] = [['Dec', 0, 'Dec 2026 so far']]

// ---------- invoices ----------
export interface Invoice {
  id: string
  date: string
  period: string
  seats: number
  extra: number
  st: 'paid' | 'issued'
  /** Prorated share of the month. */
  pro?: number
  /** The server's id and total, for a live invoice. */
  key?: string
  total?: number
  seatTotal?: number
  extraTotal?: number
}
export const INV: Invoice[] = [
  { id: 'INV-2026-0004', date: 'Dec 1, 2026', period: 'November 2026', seats: 46, extra: 612, st: 'paid' },
  { id: 'INV-2026-0003', date: 'Nov 1, 2026', period: 'October 2026', seats: 41, extra: 0, st: 'paid' },
  { id: 'INV-2026-0002', date: 'Oct 1, 2026', period: 'September 2026', seats: 30, extra: 0, st: 'paid', pro: 0.875 },
  { id: 'INV-2026-0001', date: 'Sep 4, 2026', period: 'Workspace created', seats: 1, extra: 0, st: 'paid', pro: 0.9 },
]
export const invTotal = (i: Invoice) => i.total ?? Math.round(i.seats * PRICE * (i.pro || 1) + i.extra * EXTRA)

// ---------- tax details by country ----------
export type Country = 'India' | 'Singapore' | 'Germany' | 'United States' | 'Kenya'
export const COUNTRIES: Country[] = ['India', 'Singapore', 'Germany', 'United States', 'Kenya']
export const TAX: Record<Country, [label: string, hint: string, re: RegExp, err: string]> = {
  India: ['GSTIN', '15 characters. Shown on every invoice so you can claim input tax credit.', /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, 'A GSTIN has 15 characters, like 29ABCDE1234F1Z5.'],
  Singapore: ['GST registration number', 'Like M90312345A or 201912345K.', /^([MT]\d{8}[A-Z]|\d{9}[A-Z])$/, 'Use the format M90312345A or 201912345K.'],
  Germany: ['VAT ID', 'DE followed by 9 digits.', /^DE\d{9}$/, 'A German VAT ID is DE and 9 digits.'],
  'United States': ['EIN (optional)', 'Only needed if you want it on invoices.', /^(\d{2}-\d{7})?$/, 'Use the format 12-3456789, or leave it empty.'],
  Kenya: ['KRA PIN', 'A letter, 9 digits and a letter.', /^[A-Z]\d{9}[A-Z]$/, 'A KRA PIN looks like P051234567Q.'],
}
export interface TaxForm {
  contacts: string[]
  legal: string
  country: Country
  addr: string
  taxid: string
  po: string
}
export const TAX0: TaxForm = {
  contacts: ['finance@kirana.example', 'akashdeep@kirana.example'],
  legal: 'Kirana Labs Private Limited',
  country: 'India',
  addr: '4th Floor, 80 Feet Road, Indiranagar, Bengaluru, Karnataka 560038',
  taxid: '29ABCDE1234F1Z5',
  po: '',
}
export const OWNER_EMAIL = 'akashdeep@kirana.example'
