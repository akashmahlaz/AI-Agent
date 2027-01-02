// What each plan costs and brings. The same numbers as the server's
// (server/src/http/plans.rs, checkout.rs, credits.rs).

export interface PlanFacts {
  name: string
  /** Dollars a month, paid monthly or yearly; for a team, for each member. */
  m: number
  y: number
  /** Credits a month, and tasks at once; for a team, for each member. */
  credits: number
  tasks: number
  perMember?: boolean
}
export const PLANS = {
  free: { name: 'Free', m: 0, y: 0, credits: 100, tasks: 1 },
  starter: { name: 'Starter', m: 5, y: 4, credits: 300, tasks: 2 },
  pro: { name: 'Pro', m: 24, y: 20, credits: 1500, tasks: 3 },
  team: { name: 'Team', m: 40, y: 32, credits: 2500, tasks: 6, perMember: true },
} satisfies Record<string, PlanFacts>
export type PaidPlan = Exclude<keyof typeof PLANS, 'free'>

/** Credits a dollar buys in a pack, and the packs on sale in dollars. */
export const PER_DOLLAR = 60
export const PACKS = [5, 10, 25] as const
/** Credits of a whole trial. */
export const TRIAL_CREDITS = 500
