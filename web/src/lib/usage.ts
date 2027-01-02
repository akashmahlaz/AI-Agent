// Credits and what they went on (server/src/http/credits.rs, settings.rs).
// One credit is one cent of what a model's provider charges.
import { api } from './api'

/** Where the current workspace stands. Amounts are credits. */
export interface Credits {
  /** Off: use is counted and nothing is refused. */
  on: boolean
  plan: string
  planName: string
  /** What the plan brings a month, and what last month left of it. */
  limit: number
  carried: number
  used: number
  /** Left in packs, and when the first of them ends. */
  packs: number
  packEnds: string | null
  left: number
  percent: number
  since: string
  /** Null: a trial's credits come once. */
  resets: string | null
  /** A model that takes no credits, and works when none are left. */
  free: string | null
  perDay: number
  /** When they end at the last week's pace, if that is before new ones come. */
  runsOut: string | null
}

/** One calendar month of the workspace. */
export interface LiveUsage {
  month: string
  /** Credits on each day so far. */
  days: number[]
  daysInMonth: number
  tasks: number
  prs: number
  tokens: number
  hours: number
  byRepo: [string, number][]
  byAgent: [string, number][]
  byTask: { id: string; title: string; credits: number }[]
}

// Asked again each minute while the tab is in view, so a running task is seen to use them.
export const creditsQuery = { queryKey: ['credits'] as const, queryFn: () => api<Credits>('/me/credits'), staleTime: 15_000, refetchInterval: 60_000, retry: 0 }

/** `2027-01`: this month, or `back` months ago. */
export const currentMonth = (back = 0) => {
  const d = new Date()
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - back, 1)).toISOString().slice(0, 7)
}

export const usageQuery = (month: string) => ({ queryKey: ['usage', month] as const, queryFn: () => api<LiveUsage>(`/me/usage?month=${month}`), staleTime: 60_000, retry: 0 })

/** `1,240`, `3.4`, `<0.1`: whole credits once there are ten. */
export const credits = (n: number) => (n > 0 && n < 0.05 ? '<0.1' : n.toLocaleString('en-US', { maximumFractionDigits: n < 10 ? 1 : 0 }))
/** `3.4 credits`. */
export const creditsOf = (n: number) => `${credits(n)} ${n === 1 ? 'credit' : 'credits'}`
/** "Feb 1", with the year when it is another one. */
export const shortDay = (iso: string) => {
  const d = new Date(iso)
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })
}
/** For a chart's lines: a round step (1, 2 or 5 times a power of ten) that puts at most five under `max`. */
export const roundStep = (max: number) => {
  const p = 10 ** Math.floor(Math.log10(max / 4))
  return [1, 2, 5, 10].map((n) => n * p).find((n) => max / n <= 4.5)!
}
