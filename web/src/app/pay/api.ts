// A workspace's plan and how it is paid (server/src/http/checkout.rs).
import { api, post } from '@/lib/api'
import type { Credits } from '@/lib/usage'

export interface Pay {
  status: 'none' | 'not_set_up' | 'active' | 'suspended' | 'cancelled' | 'expired'
  /** The plan the workspace has now. */
  current: string
  trialEndsAt: string | null
  planUntil: string | null
  testMoney: boolean
  /** The free coupon the plan is on. */
  gift: string | null
  payments: { cents: number; currency: string; status: string; at: string; invoice: string | null; credits: number | null }[]
  plan?: string
  period?: 'monthly' | 'yearly'
  seats?: number
  regularCents?: number
  couponCents?: number | null
  coupon?: string | null
  paidUntil?: string | null
}
export interface Quote {
  regularCents: number
  nowCents: number
  /** How many payments the coupon's price lasts; null while the plan runs. */
  payments: number | null
  seats: number
  yearly: boolean
  coupon: { code: string; words: string; free: boolean } | null
  ready: boolean
}
export interface Buy { plan: string; period: 'monthly' | 'yearly'; seats?: number; coupon?: string }
type Started = { approveUrl?: string; started?: boolean }

export const payQuery = (ws: string) => ({ queryKey: ['billing-plan', ws] as const, queryFn: () => api<Pay>(`/workspaces/${ws}/billing/plan`) })
export const quote = (ws: string, b: Buy) => post<Quote>(`/workspaces/${ws}/billing/quote`, b)
export const checkout = (ws: string, b: Buy) => post<Started>(`/workspaces/${ws}/billing/checkout`, b)
export const refresh = (ws: string) => post<Pay>(`/workspaces/${ws}/billing/refresh`, {})
export const cancel = (ws: string) => post<Pay>(`/workspaces/${ws}/billing/cancel`, {})
export const setSeats = (ws: string, seats: number) => post<Started>(`/workspaces/${ws}/billing/seats`, { seats })
export const payInvoice = async (ws: string, id: string) => location.assign((await post<{ approveUrl: string }>(`/workspaces/${ws}/billing/invoices/${id}/pay`, {})).approveUrl)
export const invoicePaid = (ws: string, id: string) => post<{ paid: boolean }>(`/workspaces/${ws}/billing/invoices/${id}/paid`, {})

/** Opens PayPal for a pack of credits, and takes the payment once back from there. */
export const buyCredits = async (ws: string, dollars: number) => location.assign((await post<{ approveUrl: string }>(`/workspaces/${ws}/billing/credits`, { dollars })).approveUrl)
export const creditsPaid = (ws: string, id: string) => post<{ paid: boolean; credits: Credits }>(`/workspaces/${ws}/billing/credits/${id}/paid`, {})

export const usd = (cents: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100)
export const longDay = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
export const errText = (e: unknown) => (e instanceof Error && e.message ? e.message : 'That didn’t work. Try again.')
