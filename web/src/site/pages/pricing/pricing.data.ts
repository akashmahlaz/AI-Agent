/** Plans, the estimator and the comparison table. Prices and limits are in lib/plans. */
import { PACKS, PER_DOLLAR, PLANS as FACTS, TRIAL_CREDITS, type PaidPlan } from '@/lib/plans'

export type Billing = 'm' | 'y'
const n = (x: number) => x.toLocaleString('en-US')
const { free, starter, pro, team } = FACTS

export type Plan = {
  name: string
  hot?: boolean
  for: string
  /** Monthly and yearly price per month; null for a custom price. */
  price: { m: number; y: number } | null
  per?: string[]
  billed: { m: string; y: string }
  cta: { label: string; to: '/signup' | '/contact' | '/workspace/new'; ghost: boolean; trial?: boolean; paid?: Exclude<PaidPlan, 'team'> }
  leadIn?: string
  features: string[]
}

export const PLANS: readonly Plan[] = [
  {
    name: free.name,
    for: 'For trying the agent on a side project.',
    price: free,
    per: ['forever'],
    billed: { m: 'No card needed', y: 'No card needed' },
    cta: { label: 'Start for free', to: '/signup', ghost: true },
    leadIn: 'The whole agent, with',
    features: [`${free.credits} credits a month`, '1 task at a time', 'Public and private repositories', '7 days of task history'],
  },
  {
    name: starter.name,
    for: 'For building something of your own.',
    price: starter,
    per: ['per month'],
    billed: { m: 'Billed monthly', y: `$${starter.y * 12} billed yearly` },
    cta: { label: 'Start with Starter', to: '/signup', ghost: true, paid: 'starter' },
    leadIn: 'The whole agent, with',
    features: [`${starter.credits} credits a month`, 'Add credits when you need more', `${starter.tasks} tasks in parallel`, '14 days of task history'],
  },
  {
    name: pro.name,
    hot: true,
    for: 'For a developer who ships with it every day.',
    price: pro,
    per: ['per month'],
    billed: { m: 'Billed monthly', y: `$${pro.y * 12} billed yearly` },
    cta: { label: 'Start with Pro', to: '/signup', ghost: false, paid: 'pro' },
    leadIn: 'Everything in Starter, plus',
    features: [`${n(pro.credits)} credits a month`, `${pro.tasks} tasks in parallel`, 'Agents of your own', '30 days of task history'],
  },
  {
    name: team.name,
    for: 'For engineering teams sharing repositories.',
    price: team,
    per: ['per member', 'per month'],
    billed: { m: 'Billed monthly', y: `$${team.y * 12} per member, billed yearly` },
    cta: { label: 'Start a 14-day trial', to: '/workspace/new', ghost: true, trial: true },
    leadIn: 'Everything in Pro, plus',
    features: [`${n(team.credits)} credits per member, shared`, `${team.tasks} tasks in parallel per member`, 'Budgets, roles and policies', 'Shared instructions and repositories', '90 days of task history'],
  },
  {
    name: 'Enterprise',
    for: 'For organizations with security and scale needs.',
    price: null,
    billed: { m: 'Annual agreement', y: 'Annual agreement' },
    cta: { label: 'Talk to sales', to: '/contact', ghost: true },
    features: ['Single sign-on and SCIM', 'Audit log streaming', 'Data regions, coming soon', 'Up to 500 parallel workspaces', 'Credits sized to your agreement', '99.9% uptime terms'],
  },
]

/** Dollars for credits beyond a plan: packs, from the smallest up. */
const packs = (credits: number) => (credits <= 0 ? 0 : Math.ceil(credits / PER_DOLLAR / PACKS[0]) * PACKS[0])

export type Estimate = { plan: string; cost: number | null; incl: number; used: number; why: string }

/** The cheapest plan for a week of work, with what it costs a month. */
export function estimate(people: number, tasksPerPerson: number, perTask: number, yearly: boolean): Estimate {
  const used = Math.round(people * tasksPerPerson * 4.33 * perTask)
  if (people >= 50) return { plan: 'Enterprise', cost: null, incl: used, used, why: `With ${people} people, an annual agreement usually costs less per member and adds single sign-on and audit streaming.` }
  const of = (p: (typeof FACTS)[PaidPlan], seats: number) => {
    const incl = p.credits * seats
    return { plan: p.name, incl, used, more: packs(used - incl), cost: (yearly ? p.y : p.m) * seats + packs(used - incl) }
  }
  if (people === 1 && used <= free.credits) return { plan: free.name, cost: 0, incl: free.credits, used, why: 'This fits in the free credits. Move up when you want more of them, or more than one task at a time.' }
  const [small, big] = [of(starter, 1), of(pro, 1)]
  const e = people > 1 ? of(team, people) : small.cost < big.cost ? small : big
  const why = e.more
    ? `The plan brings ${n(e.incl)} credits. About $${n(e.more)} of added credits a month covers the rest, and what you don’t use stays yours for a year.`
    : people > 1
      ? `${people} members share ${n(e.incl)} credits, so a busy week for one person is covered by a quiet week for another.`
      : `The plan brings ${n(e.incl)} credits a month, and this fits inside them.`
  return { ...e, why }
}

/** A cell in the comparison table: included, not included, or a value. */
export type Cell = true | false | string
export type PlanCol = 'free' | 'starter' | 'pro' | 'team' | 'ent'

export const COMPARE: readonly [string, readonly [string, Cell, Cell, Cell, Cell, Cell][]][] = [
  [
    'Agents and tasks',
    [
      ['Tasks in parallel', '1', '2', '3', '6 per member', 'Set by you'],
      ['Auto, Fast and Deep modes', true, true, true, true, true],
      ['Steer from the phone app', false, false, true, true, true],
    ],
  ],
  [
    'Credits and workspaces',
    [
      ['Credits each month', n(free.credits), n(starter.credits), n(pro.credits), `${n(team.credits)} per member, shared`, 'Sized to your agreement'],
      ['Unused credits', false, 'Stay one more month', 'Stay one more month', 'Stay one more month', 'Stay one more month'],
      ['Add credits', '$5 for 300', '$5 for 300', '$5 for 300', '$5 for 300', '$5 for 300'],
      ['Keeps running with your laptop closed', true, true, true, true, true],
      ['Task history kept', '7 days', '14 days', '30 days', '90 days', 'Up to 1 year or more'],
    ],
  ],
  [
    'GitHub',
    [
      ['GitHub App with selected repositories', true, true, true, true, true],
      ['Create a new branch per task', true, true, true, true, true],
      ['Shared repositories and instructions', false, false, false, true, true],
      ['Group-based repository access', false, false, false, false, true],
    ],
  ],
  [
    'Models',
    [
      ['Bring your own keys, no markup', true, true, true, true, true],
      ['Your own compatible endpoint', false, false, true, true, true],
      ['Approved providers only, set by admins', false, false, false, true, true],
    ],
  ],
  [
    'Admin and security',
    [
      ['Roles: owner, admin, member, viewer', false, false, false, true, true],
      ['Policies and parallel limits', false, false, false, true, true],
      ['Single sign-on (SAML, OIDC) and SCIM', false, false, false, false, true],
      ['Audit log', false, false, false, '30 days in app', 'Streaming and export'],
      ['Data regions: US, EU or India', false, false, false, false, 'Coming soon'],
    ],
  ],
  [
    'Support',
    [
      ['Help', 'Docs and community', 'Docs and community', 'Email', 'Priority email', 'Named contact'],
      ['Uptime terms', false, false, false, false, '99.9%'],
      ['Urgent response', false, false, false, false, '1 hour, around the clock'],
    ],
  ],
]

export const FAQ: readonly { q: string; a: string }[] = [
  {
    q: 'What is a credit?',
    a: `One credit is one cent of what a model costs its provider. Each step of a task takes exactly what it cost, and Settings shows it for every task. In our own runs a typical task took 2 to 5 credits on a fast model and 40 to 100 on the largest ones. You choose the model.`,
  },
  {
    q: 'What happens when the credits run out?',
    a: 'Your work stays. A running task pauses where it is and goes on by itself once there are credits again; if none come within half an hour, it ends with everything it made kept. You can add credits, move to a bigger plan, or wait for the new month. There is never a bill afterwards.',
  },
  {
    q: 'Can I add credits without changing plans?',
    a: `Yes, on every plan: ${PACKS.map((p) => `$${p} for ${n(p * PER_DOLLAR)}`).join(', ')}. They are used after the plan's own credits and last 12 months. On a paid plan, credits you don't use this month also stay for one more.`,
  },
  {
    q: 'Do I need my own model keys?',
    a: "No. Every plan includes our own models, so you can start right away. If you add a key from a provider you already use, tasks on it take no credits: the provider bills you directly and we never add a markup.",
  },
  {
    q: 'Can I change plans or cancel?',
    a: "Yes, any time from Settings. A plan starts as soon as the payment goes through, and what your old plan had left comes with you. If you cancel, you keep your plan until the end of the time you've paid for, then move to Free.",
  },
  {
    q: 'Is there a trial for Team?',
    a: `Team starts with a 14-day trial for up to 10 members with ${TRIAL_CREDITS} credits, and no card needed. At the end, choose monthly or yearly billing, or the workspace moves to Free.`,
  },
]
