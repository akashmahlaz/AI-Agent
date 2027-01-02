// The live workspace's billing from the server: seats, credits, group budgets,
// credits by day, old invoices and the billing details. While the live state shows, the page's module-level sample lists hold the workspace's
// own figures; the sample comes back for the other preview states.
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import type { Credits } from '@/lib/usage'
import type { GroupId } from '@/app/org/data'
import { COL, COUNTRIES, DEF_B, G2, GRANTED, INV, LIVE_SERIES, SAMPLE_MONTH, TAX0, setMonth, type BGroup, type Budget, type Budgets, type Country, type Dim, type Invoice, type Rule, type Series, type TaxForm } from './billing.data'

export interface ApiBudget {
  group: string
  name: string
  colour: string
  leadId: string | null
  lead: string | null
  budget: number | null
  alerts: number[] | null
  rule: Rule | null
  granted: number
  used: number
  waiting: boolean
}
export interface ApiInvoice {
  id: string
  number: string
  period: string
  issuedOn: string
  seats: number
  seatCents: number
  extraHours: number
  extraCents: number
  totalCents: number
  status: string
}
export interface ApiBilling {
  workspace: string
  plan: string
  interval: 'month' | 'year'
  price: number
  priceMonthly: number
  priceYearly: number
  seats: number
  invited: number
  /** Credits each member brings a month. */
  creditsPerSeat: number
  credits: Credits
  today: number
  daysInMonth: number
  /** What the seats cost a month; 0 when nothing is charged for them. */
  seatsMonth: number
  budgets: ApiBudget[]
  invoices: ApiInvoice[]
}
export interface ApiDaily {
  by: Dim
  days: number
  today: number
  series: { name: string; days: number[]; credits: number; tasks: number }[]
}
export interface ApiDetails {
  contacts: string[]
  legalName: string | null
  country: string | null
  address: string | null
  taxId: string | null
  poNumber: string | null
  owner: string | null
}
export interface LiveBilling {
  b: ApiBilling
  daily: Partial<Record<Dim, ApiDaily>>
  details: ApiDetails | null
}

const DIMS: Dim[] = ['group', 'person', 'repo']
export const billingQuery = (ws: string) => ({
  queryKey: ['billing', ws],
  queryFn: async (): Promise<LiveBilling> => {
    const [b, details, ...d] = await Promise.all([
      api<ApiBilling>(`/workspaces/${ws}/billing`),
      api<ApiDetails>(`/workspaces/${ws}/billing/details`).catch(() => null),
      ...DIMS.map((by) => api<ApiDaily>(`/workspaces/${ws}/billing/usage/daily?by=${by}`).catch(() => null)),
    ])
    const daily: Partial<Record<Dim, ApiDaily>> = {}
    DIMS.forEach((by, i) => d[i] && (daily[by] = d[i]!))
    return { b, details, daily }
  },
})
export const useLiveBilling = (ws: string | undefined, on: boolean) => useQuery({ ...billingQuery(ws ?? ''), enabled: on && !!ws, refetchOnWindowFocus: false })

const replace = <T,>(a: T[], items: T[]) => void a.splice(0, a.length, ...items)
const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const monthYear = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const mon = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' })
const monLong = new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' })

const SAMPLE = { G2: [...G2], DEF_B: JSON.parse(JSON.stringify(DEF_B)) as Budgets, INV: [...INV], TAX0: { ...TAX0, contacts: [...TAX0.contacts] } }

export function applySample() {
  replace(G2, SAMPLE.G2)
  for (const k of Object.keys(DEF_B)) delete (DEF_B as Record<string, Budget>)[k]
  Object.assign(DEF_B, JSON.parse(JSON.stringify(SAMPLE.DEF_B)))
  replace(INV, SAMPLE.INV)
  Object.assign(TAX0, { ...SAMPLE.TAX0, contacts: [...SAMPLE.TAX0.contacts] })
  for (const k of DIMS) delete LIVE_SERIES[k]
  for (const k of Object.keys(GRANTED)) delete GRANTED[k as GroupId]
  setMonth(SAMPLE_MONTH)
}

/** A group with no budget yet gets an even slice of the plan's credits. */
const evenSlice = (b: ApiBilling) => Math.max(100, Math.round(b.credits.limit / Math.max(1, b.budgets.length) / 100) * 100)

export function applyLive({ b, daily, details }: LiveBilling) {
  const now = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1))
  const resets = b.credits.resets ? new Date(b.credits.resets) : null
  const reset = resets && resets.getUTCMonth() === now.getUTCMonth() ? resets.getUTCDate() : b.daysInMonth + 1
  // The simulator runs from today to the month's end, so the last day keeps one step.
  setMonth({ seats: b.seats, plan: b.credits.limit, left: b.credits.left, reset, used: b.budgets.reduce((a, g) => a + g.used, 0), today: Math.min(b.today, b.daysInMonth - 1), days: b.daysInMonth, mon: [mon.format(now), monLong.format(now)] })
  const groups: BGroup[] = b.budgets.map((g, i) => ({ id: g.group as GroupId, n: g.name, c: COL[i % COL.length]!, col: COL[i % COL.length]!, lead: g.lead ?? 'No lead', repos: [], d: '', used: g.used }))
  replace(G2, groups)
  for (const k of Object.keys(DEF_B)) delete (DEF_B as Record<string, Budget>)[k]
  for (const k of Object.keys(GRANTED)) delete GRANTED[k as GroupId]
  for (const g of b.budgets) {
    ;(DEF_B as Record<string, Budget>)[g.group] = { budget: g.budget ?? evenSlice(b), alerts: g.alerts ?? [80, 100], rule: g.rule ?? 'ask' }
    if (g.granted) GRANTED[g.group as GroupId] = g.granted
  }
  replace(
    INV,
    b.invoices.map(
      (i): Invoice => ({
        id: i.number,
        key: i.id,
        date: day.format(new Date(i.issuedOn)),
        period: monthYear.format(new Date(i.period)),
        seats: i.seats,
        extra: Math.round(i.extraHours),
        st: i.status === 'paid' ? 'paid' : 'issued',
        total: i.totalCents / 100,
        seatTotal: i.seatCents / 100,
        extraTotal: i.extraCents / 100,
      }),
    ),
  )
  for (const by of DIMS) {
    const d = daily[by]
    if (!d) {
      delete LIVE_SERIES[by]
      continue
    }
    LIVE_SERIES[by] = d.series.slice(0, 6).map(
      (s, i): Series => ({
        n: s.name,
        v: s.credits,
        col: COL[i % COL.length]!,
        mono: by === 'repo',
        sub: by === 'group' ? (b.budgets.find((g) => g.name === s.name)?.lead ?? '') : '',
        extra: s.tasks + (s.tasks === 1 ? ' task' : ' tasks'),
        d: s.days,
      }),
    )
  }
  if (details) {
    const country = (COUNTRIES as string[]).includes(details.country ?? '') ? (details.country as Country) : TAX0.country
    const f: TaxForm = { contacts: details.contacts, legal: details.legalName ?? '', country, addr: details.address ?? '', taxid: details.taxId ?? '', po: details.poNumber ?? '' }
    Object.assign(TAX0, f)
  }
}

export const billingApi = {
  budget: (ws: string, gid: string, b: Budget) => api<{ ok: true }>(`/workspaces/${ws}/billing/budgets/${gid}`, { method: 'PUT', body: JSON.stringify({ credits: b.budget, alerts: b.alerts, atBudget: b.rule }) }),
  grant: (ws: string, gid: string, credits: number) => api<{ ok: true }>(`/workspaces/${ws}/billing/budgets/${gid}/grants`, { method: 'POST', body: JSON.stringify({ credits }) }),
  details: (ws: string, f: TaxForm) =>
    api<{ ok: true }>(`/workspaces/${ws}/billing/details`, { method: 'PUT', body: JSON.stringify({ contacts: f.contacts, legalName: f.legal, country: f.country, address: f.addr, taxId: f.taxid, poNumber: f.po }) }),
}
