// The paid plan someone picked on the pricing page, kept in this browser
// until they reach checkout, so sign-up, the email confirmation and
// onboarding can't lose it. Billing reads it once and drops it.

export type PlanPeriod = 'monthly' | 'yearly'
export type PlanIntent = { plan: 'pro'; period: PlanPeriod }

const KEY = 'lc-plan-intent'
/** A pick older than this is stale: the person went on without paying. */
const KEEP_MS = 7 * 86_400_000

/** What a pricing link's search may carry. */
export function readPlanSearch(search: Record<string, unknown>): Partial<PlanIntent> {
  return {
    plan: search.plan === 'pro' ? 'pro' : undefined,
    period: search.period === 'yearly' || search.period === 'monthly' ? search.period : undefined,
  }
}

export function keepPlan(i: PlanIntent) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...i, at: Date.now() }))
  } catch {
    // Private mode or a full store: checkout is still in Settings → Billing.
  }
}

export function peekPlan(): PlanIntent | null {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    const v = JSON.parse(raw) as Partial<PlanIntent> & { at?: number }
    if (v.plan !== 'pro' || (v.period !== 'monthly' && v.period !== 'yearly') || !v.at || Date.now() - v.at > KEEP_MS) {
      localStorage.removeItem(KEY)
      return null
    }
    return { plan: v.plan, period: v.period }
  } catch {
    return null
  }
}

export function dropPlan() {
  try {
    localStorage.removeItem(KEY)
  } catch {
    // Nothing to do.
  }
}
