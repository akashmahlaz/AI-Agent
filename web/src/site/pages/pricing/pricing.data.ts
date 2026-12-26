/** Plans, the estimator's prices and the comparison table. */

export type Billing = 'm' | 'y'
export type AgentLetter = 'P' | 'C' | 'T' | 'R'

export type Plan = {
  name: string
  hot?: boolean
  for: string
  /** Monthly and yearly price per month; null for a custom price. */
  price: { m: number; y: number } | null
  per?: string[]
  billed: { m: string; y: string }
  cta: { label: string; to: '/signup' | '/contact' | '/workspace/new'; ghost: boolean; trial?: boolean }
  team: AgentLetter[]
  teamLabel: string
  leadIn?: string
  features: string[]
}

export const PLANS: readonly Plan[] = [
  {
    name: 'Free',
    for: 'For trying the team on a side project.',
    price: { m: 0, y: 0 },
    per: ['forever'],
    billed: { m: 'No card needed', y: 'No card needed' },
    cta: { label: 'Start for free', to: '/signup', ghost: true },
    team: ['P', 'C'],
    teamLabel: 'Agents included: Planner and Coder',
    features: ['1 task at a time', 'Planner and Coder', '20 workspace hours a month', 'Public and private repositories', '7 days of task history'],
  },
  {
    name: 'Pro',
    hot: true,
    for: 'For a developer who wants the full team.',
    price: { m: 24, y: 20 },
    per: ['per month'],
    billed: { m: 'Billed monthly', y: '$240 billed yearly' },
    cta: { label: 'Start with Pro', to: '/signup', ghost: false },
    team: ['P', 'C', 'T', 'R'],
    teamLabel: 'Agents included: the full team',
    leadIn: 'Everything in Free, plus',
    features: ['3 tasks in parallel', 'The full team: Tester and Reviewer', '150 workspace hours a month', 'Phone and Mac apps', '30 days of task history'],
  },
  {
    name: 'Team',
    for: 'For engineering teams sharing repositories.',
    price: { m: 40, y: 32 },
    per: ['per member', 'per month'],
    billed: { m: 'Billed monthly', y: '$384 per member, billed yearly' },
    cta: { label: 'Start a 14-day trial', to: '/workspace/new', ghost: true, trial: true },
    team: ['P', 'C', 'T', 'R'],
    teamLabel: 'Agents included: the full team',
    leadIn: 'Everything in Pro, plus',
    features: ['6 tasks in parallel per member', '250 hours per member, pooled', 'Shared instructions and repositories', 'Roles, policies and one invoice', '90 days of task history'],
  },
  {
    name: 'Enterprise',
    for: 'For organizations with security and scale needs.',
    price: null,
    billed: { m: 'Annual agreement', y: 'Annual agreement' },
    cta: { label: 'Talk to sales', to: '/contact', ghost: true },
    team: ['P', 'C', 'T', 'R'],
    teamLabel: 'Agents included: the full team',
    leadIn: 'Everything in Team, plus',
    features: ['Single sign-on and SCIM', 'Audit log streaming', 'Data residency: US, EU or India', 'Up to 500 parallel workspaces', '99.9% uptime terms'],
  },
]

/** Prices and included hours the estimator works from. */
export const PRICES = { pro: { m: 24, y: 20, hrs: 150, extra: 0.3 }, team: { m: 40, y: 32, hrs: 250, extra: 0.25 } } as const

export type Estimate = { plan: string; cost: number | null; incl: number; hours: number; why: string }

/** Suggests a plan and a monthly cost for a team's week. */
export function estimate(people: number, tasksPerPerson: number, minutes: number, yearly: boolean): Estimate {
  const tasksWeek = people * tasksPerPerson
  const hours = Math.round((tasksWeek * 4.33 * minutes) / 60)
  const price = (k: 'pro' | 'team') => (yearly ? PRICES[k].y : PRICES[k].m)
  const n = (x: number) => x.toLocaleString('en-US')
  if (people >= 50)
    return {
      plan: 'Enterprise',
      cost: null,
      incl: hours,
      hours,
      why: `With ${people} people, an annual agreement usually costs less per member and adds single sign-on, audit streaming and a data region of your choice.`,
    }
  if (people === 1 && hours <= 20 && tasksPerPerson <= 3)
    return {
      plan: 'Free',
      cost: 0,
      incl: 20,
      hours,
      why: 'A few tasks a week fits inside the free hours. Upgrade when you want the Tester and Reviewer, or more than one task at a time.',
    }
  if (people === 1) {
    const incl = PRICES.pro.hrs
    return {
      plan: 'Pro',
      cost: price('pro') + Math.max(0, hours - incl) * PRICES.pro.extra,
      incl,
      hours,
      why:
        hours > incl
          ? `Includes ${incl} hours. About ${hours - incl} extra hours at $0.30 each are added.`
          : 'The full team, three tasks in parallel, and room to grow inside the included hours.',
    }
  }
  const incl = PRICES.team.hrs * people
  return {
    plan: 'Team',
    cost: price('team') * people + Math.max(0, hours - incl) * PRICES.team.extra,
    incl,
    hours,
    why:
      hours > incl
        ? `${people} members share ${n(incl)} hours. About ${n(hours - incl)} extra hours at $0.25 each are added.`
        : `${people} members share a pool of ${n(incl)} hours, so a busy week for one person is covered by a quiet week for another.`,
  }
}

/** A cell in the comparison table: included, not included, or a value. */
export type Cell = true | false | string
export type PlanCol = 'free' | 'pro' | 'team' | 'ent'

export const COMPARE: readonly [string, readonly [string, Cell, Cell, Cell, Cell][]][] = [
  [
    'Agents and tasks',
    [
      ['Agents on each task', 'Planner, Coder', 'All four', 'All four', 'All four'],
      ['Tasks in parallel', '1', '3', '6 per member', 'Set by you'],
      ['Auto, Fast and Deep modes', true, true, true, true],
      ['Steer from the phone app', false, true, true, true],
    ],
  ],
  [
    'Workspaces',
    [
      ['Workspace hours each month', '20', '150', '250 per member, pooled', 'Sized to your agreement'],
      ['Extra hours', false, '$0.30 per hour', '$0.25 per hour', 'Included'],
      ['Keeps running with your laptop closed', true, true, true, true],
      ['Task history kept', '7 days', '30 days', '90 days', 'Up to 1 year or more'],
    ],
  ],
  [
    'GitHub',
    [
      ['GitHub App with selected repositories', true, true, true, true],
      ['Create a new branch per task', true, true, true, true],
      ['Shared repositories and instructions', false, false, true, true],
      ['Group-based repository access', false, false, false, true],
    ],
  ],
  [
    'Models',
    [
      ['Bring your own keys, no markup', true, true, true, true],
      ['Your own compatible endpoint', false, true, true, true],
      ['Approved providers only, set by admins', false, false, true, true],
    ],
  ],
  [
    'Admin and security',
    [
      ['Roles: owner, admin, member, viewer', false, false, true, true],
      ['Policies and parallel limits', false, false, true, true],
      ['Single sign-on (SAML, OIDC) and SCIM', false, false, false, true],
      ['Audit log', false, false, '30 days in app', 'Streaming and export'],
      ['Data residency: US, EU or India', false, false, false, true],
    ],
  ],
  [
    'Support',
    [
      ['Help', 'Docs and community', 'Email', 'Priority email', 'Named contact'],
      ['Uptime terms', false, false, false, '99.9%'],
      ['Urgent response', false, false, false, '1 hour, around the clock'],
    ],
  ],
]

export const FAQ: readonly { q: string; a: string }[] = [
  {
    q: 'What is a workspace hour?',
    a: "The time a task's private workspace is running, counted by the minute. A task with four agents still runs in one workspace, so it counts once. A typical task takes 10 to 20 minutes. Workspaces stop when a task is waiting for you, so idle time isn't counted.",
  },
  {
    q: 'Why do I bring my own model keys?',
    a: 'So you choose the provider, keep your existing agreement with them, and see exactly what you spend. We never resell model usage or add a markup. Add keys from the providers you already use, or point to your own compatible endpoint.',
  },
  {
    q: 'What happens if we run out of hours?',
    a: 'Nothing stops mid-task. On Pro, extra hours are $0.30 each; on Team, $0.25 each, drawn from the shared pool. You can set a monthly cap in Settings, and we email you at 80% and 100% of your included hours. On Free, new tasks wait until the next month.',
  },
  {
    q: 'Can I change plans or cancel?',
    a: "Yes, any time from Settings. Upgrades start right away and are prorated. If you cancel, you keep your plan until the end of the period you've paid for, then move to Free. Your task history stays for the length your plan keeps it.",
  },
  {
    q: 'Is there a trial for Team?',
    a: 'Team starts with a 14-day trial for up to 10 members, with no card needed. At the end, choose monthly or yearly billing, or the workspace moves to Free.',
  },
]
