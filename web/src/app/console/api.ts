// The console's data (server/src/http/console.rs, /platform/…). Only people
// whose account has the role "admin" get an answer; anyone else gets a 404.
import type { Post } from '@/site/pages/blog/blog.data'
import type { Role } from '@/site/pages/careers/careers.data'
import { api, apiFetch, post } from '@/lib/api'

export interface Overview {
  users: number; newUsers: number; activeUsers: number; teams: number; paying: number; mrrCents: number; takenCents: number
  tasksToday: number; failedToday: number; running: number; modelCostMicros: number; openTickets: number
  days: { day: string; users: number; tasks: number }[]
  checks: { name: string; ok: boolean; say: string }[]
}
export interface Person {
  id: string; email: string; name: string | null; role: 'user' | 'admin'; joinedAt: string; activeAt: string | null; verified: boolean
  suspendedAt: string | null; suspendedReason: string | null; workspaceId: string | null; plan: string | null; planUntil: string | null
  tasks: number; costMicros: number; paidCostMicros: number; teams: number
}
export interface Team {
  id: string; name: string; slug: string | null; plan: string; planUntil: string | null; trialEndsAt: string | null; createdAt: string
  company: boolean; members: number; owner: string | null; tasks: number; pays: boolean
}
export interface Coupon {
  id: string; code: string; kind: 'free' | 'percent'; percent: number | null; months: number | null; plan: 'starter' | 'pro' | 'team' | null
  maxUses: number | null; maxSeats: number; expiresAt: string | null; active: boolean; note: string; createdAt: string; used: number
  people: { email: string; at: string }[]
}
export interface Payment {
  id: string; cents: number; currency: string; status: string; at: string; workspace: string | null; email: string | null; plan: string | null; invoice: string | null; test: boolean
  /** Bought credits, when it paid for those. */
  credits: number | null
}
/** Credits each plan brings a month; a trial, once. Off: nothing is counted against anyone. */
export interface Allowance { on: boolean; free: number; starter: number; pro: number; team: number; trial: number }
export interface Subscription {
  id: string | null; plan: string; period: string; seats: number; unitCents: number; couponCents: number | null; status: string; test: boolean
  paidUntil: string | null; startedAt: string; workspace: string | null; email: string | null; coupon: string | null
}
export type ApiStyle = 'openai' | 'responses' | 'anthropic'
export interface Provider {
  id: string; name: string; baseUrl: string; apiStyle: ApiStyle; authHeader: string | null; hasKey: boolean; enabled: boolean
  /** Everyone may use it without credits. */
  unlimited: boolean
  /** When its models were last read, and why not if that failed. */
  syncedAt: string | null; syncError: string | null
}
export interface Model {
  id: string; providerId: string; slug: string; model: string; name: string; description: string; minPlan: 'free' | 'pro' | 'team'
  priceIn: number | null; priceOut: number | null; priceCached: number | null; ownPrice: boolean; /** What others usually ask: the provider names no price. */ aboutPrice: boolean; byHand: boolean; listed: boolean; contextTokens: number | null; enabled: boolean; isDefault: boolean; sort: number
  requests: number; costMicros: number
  /** The admin's pick among its providers, and where it stands with them: 0 is asked first. */
  preferred: boolean; group: { slug: string; name: string; place: number } | null
  /** The admin's word for its shelf in people's list, and the one it is on. */
  tier: Shelf | null; shelf: Shelf | null
  /** Why it stands there when no one set it. */
  why?: string | null
}
export type Shelf = 'frontier' | 'best' | 'fast'
/** What people used this month on one plan. `unpriced`: requests nobody named a price for. */
export interface Used { plan: string; people: number; requests: number; tokens: number; costMicros: number; unpriced: number }
export interface Models { providers: Provider[]; models: Model[]; default: string | null; usage: Used[] }
/** What people consumed in the last days, and in as many days before. */
export interface Sums {
  costMicros: number; packMicros: number; requests: number; ownRequests: number; failedRequests: number; unpriced: number
  tokensIn: number; tokensOut: number; tokensCached: number; people: number; tasks: number; failedTasks: number; stoppedTasks: number
}
export interface Consumer {
  id: string; email: string; name: string | null; plan: string | null; workspaceId: string | null; costMicros: number; requests: number; ownRequests: number; failed: number
  tokens: number; tasks: number; model: string | null; lastAt: string
  /** How much of this month's credits are gone, in percent. */
  creditsUsed: number | null
}
export interface Consumption {
  days: number; now: Sums; before: Sums; paidCents: number | null
  byDay: { day: string; costMicros: number; requests: number; people: number }[]
  people: Consumer[]; peopleTotal: number
  models: { model: string; ours: boolean; via: string | null; costMicros: number; requests: number; failed: number; tokens: number; people: number; firstMs: number | null }[]
  errors: { model: string; via: string | null; status: number; error: string; times: number; people: number; lastAt: string }[]
}
/** What saving a provider brought. */
export interface Brought { id: string; models?: number; why?: string }
export interface Change { id: string; what: string; at: string; target: string | null; after: Record<string, unknown> | null; who: string | null }

export interface OwnPost extends Post { id: string; words: number; mail: boolean; mailedAt: string | null; updatedAt: string }
export interface Job extends Role { open: boolean; applied: number; waiting: number }
export type Stage = 'new' | 'talking' | 'answered' | 'closed'
export interface Application {
  id: string; name: string; email: string; job: string; link: string | null; note: string; keep: boolean; status: Stage
  answer: string | null; answeredAt: string | null; answeredBy: string | null; at: string
}

export const put = <T>(path: string, body: unknown) => api<T>(path, { method: 'PUT', body: JSON.stringify(body) })
export const drop = (path: string) => api<unknown>(path, { method: 'DELETE' })
export { api, apiFetch, post }

export const say = (e: unknown) => (e instanceof Error && e.message ? e.message : 'That didn’t work. Try again.')
export const usd = (cents: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100)
/** Model costs come in millionths of a dollar. */
export const cost = (micros: number) => (micros === 0 ? '$0' : micros < 10_000 ? '<$0.01' : usd(Math.round(micros / 10_000)))
export const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
export const when = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
export const PLAN: Record<string, string> = { free: 'Free', starter: 'Starter', pro: 'Pro', trial: 'Trial', team: 'Team', enterprise: 'Enterprise' }
