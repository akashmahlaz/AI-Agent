// Sample data for the settings sections the server has no data for yet:
// team, billing, usage, API keys, notifications, sessions and the GitHub
// App's permissions. Everything here stays on the page; nothing is sent.

export const SECTIONS = ['account', 'notifications', 'instructions', 'memory', 'team', 'providers', 'github', 'keys', 'billing', 'usage', 'danger'] as const
export type SectionId = (typeof SECTIONS)[number]

export const SECTION_NAMES: Record<SectionId, string> = {
  account: 'Account',
  notifications: 'Notifications',
  instructions: 'Instructions',
  memory: 'Memory',
  team: 'Team and members',
  providers: 'Model providers',
  github: 'GitHub',
  keys: 'API keys',
  billing: 'Billing',
  usage: 'Usage',
  danger: 'Danger zone',
}

export const AVATAR_GRADIENTS = [
  'linear-gradient(135deg,#ffb38a,#ff7aa2)',
  'linear-gradient(135deg,#9db4ff,#7ad3c0)',
  'linear-gradient(135deg,#ffc37a,#ff8a8a)',
  'linear-gradient(135deg,#c7a6ff,#ff9fc2)',
  'linear-gradient(135deg,#8fd3ff,#9db4ff)',
]

export const TIME_ZONES = ['Asia/Kolkata (UTC+5:30)', 'Europe/Berlin (UTC+1)', 'Asia/Dubai (UTC+4)', 'Pacific/Auckland (UTC+13)', 'America/New_York (UTC−5)']

export type Device = 'mac' | 'phone' | 'win'
export interface SignedIn {
  device: Device
  name: string
  where: string
  current?: boolean
}
export const SESSIONS: SignedIn[] = [
  { device: 'mac', name: 'Mac · Chrome', where: 'New Delhi · this device', current: true },
  { device: 'phone', name: 'iPhone · mobile app', where: 'New Delhi · 2 hours ago' },
  { device: 'win', name: 'Windows · Edge', where: 'Gurugram · 6 days ago' },
]

/** [when, detail, email, phone, in app] */
export const EVENTS: [string, string, boolean, boolean, boolean][] = [
  ['Ready for review', 'A task finished and passed its checks', true, true, true],
  ['An agent needs you', 'A question it cannot answer from the code', true, true, true],
  ['Checks failed on a pull request', 'The agents are already on it', false, true, true],
  ['Pull request merged', '', false, false, true],
  ['A task stopped at a limit', 'Hours, spending cap or a paused workspace', true, true, true],
  ['Weekly summary', 'Mondays at 09:00', true, false, false],
  ['Invoices and billing', '', true, false, false],
]

// Plans and prices match the pricing page. The workspace pays monthly;
// yearly prices are shown for reference.
export type PlanName = 'Free' | 'Pro' | 'Team'
export interface Plan {
  m: number
  y: number
  hrs: number
  perMember: boolean
  par: number
  extra: number | null
}
export const PLANS: Record<PlanName, Plan> = {
  Free: { m: 0, y: 0, hrs: 20, perMember: false, par: 1, extra: null },
  Pro: { m: 24, y: 20, hrs: 150, perMember: false, par: 3, extra: 0.3 },
  Team: { m: 40, y: 32, hrs: 250, perMember: true, par: 6, extra: 0.25 },
}
export const PLAN_RANK: Record<PlanName, number> = { Free: 0, Pro: 1, Team: 2 }

export type Role = 'Owner' | 'Admin' | 'Member' | 'Viewer'
export interface Member {
  n: string
  m: string
  r: Role
  a?: string
  g: string
  pending?: boolean
}
/** The first member is replaced by the signed-in user. */
export const MEMBERS: Member[] = [
  { n: 'Akashdeep', m: 'akashdeep@example.com', r: 'Owner', a: 'Now', g: '' },
  { n: 'Meera Iyer', m: 'meera@example.com', r: 'Admin', a: '12 min ago', g: 'g2' },
  { n: 'Rohan Das', m: 'rohan@example.com', r: 'Member', a: 'Yesterday', g: 'g3' },
  { n: 'Sara Lindqvist', m: 'sara@example.com', r: 'Viewer', a: '3 days ago', g: 'g4' },
]

/** [what, owner, admin, member, viewer] */
export const ROLES: [string, boolean, boolean, boolean, boolean][] = [
  ['Start and steer tasks', true, true, true, false],
  ['Open pull requests', true, true, true, false],
  ['Read every task and diff', true, true, true, true],
  ['Connect repositories', true, true, false, false],
  ['Manage providers and API keys', true, true, false, false],
  ['Invite and remove members', true, true, false, false],
  ['Billing and the danger zone', true, false, false, false],
]

export interface AgentRoute {
  k: 'P' | 'C' | 'T' | 'R'
  n: string
  cls: 'p1' | 'p2' | 'p3' | 'p4'
  col: string
  tier: 'Auto' | 'Fast' | 'Deep'
}
export const AGENT_ROUTES: AgentRoute[] = [
  { k: 'P', n: 'Planner', cls: 'p1', col: '#f0936d', tier: 'Deep' },
  { k: 'C', n: 'Coder', cls: 'p2', col: '#6f8cf0', tier: 'Auto' },
  { k: 'T', n: 'Tester', cls: 'p3', col: '#ee7fac', tier: 'Fast' },
  { k: 'R', n: 'Reviewer', cls: 'p4', col: '#4dbb7c', tier: 'Deep' },
]

/** [permission, what it is for, access] */
export const GITHUB_PERMISSIONS: [string, string, string][] = [
  ['Contents', 'Read files and push to task branches', 'Read and write'],
  ['Pull requests', 'Open the pull request when you press the button', 'Read and write'],
  ['Checks', 'See CI results so agents can fix failures', 'Read'],
  ['Issues', 'Read linked issues for context', 'Read'],
  ['Metadata', 'Repository names and default branches', 'Read'],
  ['Workflows', 'Change GitHub Actions files', 'No access'],
  ['Administration', 'Settings, branch protection, deploy keys', 'No access'],
]

export type Scope = 'Read only' | 'Start tasks' | 'Full access'
export interface ApiKey {
  n: string
  s: Scope
  p: string
  c: string
  u: string
}
export const API_KEYS: ApiKey[] = [
  { n: 'GitHub Actions nightly', s: 'Start tasks', p: 'lc_live_…4d2e', c: 'Nov 18', u: '6 hours ago' },
  { n: 'Raycast script', s: 'Start tasks', p: 'lc_live_…91af', c: 'Dec 2', u: 'Yesterday' },
  { n: 'Usage dashboard', s: 'Read only', p: 'lc_live_…07bc', c: 'Dec 9', u: 'Never' },
]
export const SCOPES: [Scope, string][] = [
  ['Read only', 'List tasks, read diffs and usage'],
  ['Start tasks', 'Everything above, plus start and steer tasks. Cannot open pull requests.'],
  ['Full access', 'Also open pull requests and change settings'],
]

export interface Invoice {
  date: string
  id: string
  members: number
  extraHours: number
  extraMonth?: string
}
export const INVOICES: Invoice[] = [
  { date: 'Dec 1, 2026', id: 'INV-2026-0112', members: 4, extraHours: 0 },
  { date: 'Nov 1, 2026', id: 'INV-2026-0098', members: 4, extraHours: 0 },
  { date: 'Oct 1, 2026', id: 'INV-2026-0081', members: 3, extraHours: 46, extraMonth: 'September' },
  { date: 'Sep 1, 2026', id: 'INV-2026-0064', members: 3, extraHours: 0 },
]
export const invoiceTotal = (i: Invoice) => i.members * PLANS.Team.m + i.extraHours * (PLANS.Team.extra ?? 0)

export const COUNTRIES = ['India', 'Germany', 'United Arab Emirates', 'New Zealand', 'United States']

// Usage: workspace hours per day. A task with four agents still counts once.
const DEC = [12.4, 14.1, 13.2, 11.8, 3.1, 2.4, 13.9, 15.6, 16.2, 14.8, 12.5, 4.2, 1.9, 14.4, 17.1, 18.4, 15.9, 13.0, 3.6, 2.2, 12.7, 11.3, 9.6, 3.2].map((v) => +(v * 2.6).toFixed(1))
const NOV = Array.from({ length: 30 }, (_, i) => {
  const wd = (i + 6) % 7
  const weekend = wd === 0 || wd === 6
  return +(((weekend ? 2.4 : 10.2) + ((i * 37) % 11) / (weekend ? 5 : 2.2)) * 2.6).toFixed(1)
})
/** A typical task here runs about 17 minutes. */
export const tasksOn = (v: number) => Math.round((v * 60) / 17)
export const sum = (a: number[]) => a.reduce((x, y) => x + y, 0)

export type PeriodId = 'dec' | 'nov'
export interface Period {
  name: string
  month: number
  days: number
  data: number[]
  note: string
  prs: number
  tokens: string
  /** A closed month keeps the pool and price it was billed with. */
  incl?: number
  extra?: number
  tasks: number
}
export const PERIODS: Record<PeriodId, Period> = {
  dec: { name: 'December', month: 11, days: 31, data: DEC, note: 'Dec 1 to today · resets January 1', prs: 604, tokens: '412.6M', tasks: sum(DEC.map(tasksOn)) },
  nov: {
    name: 'November',
    month: 10,
    days: 30,
    data: NOV,
    note: 'Nov 1 to Nov 30 · closed',
    incl: 4 * PLANS.Team.hrs,
    extra: PLANS.Team.extra ?? 0,
    prs: 662,
    tokens: '455.3M',
    tasks: sum(NOV.map(tasksOn)),
  },
}
export const AGENT_SHARES: [string, string, string, number][] = [
  ['P', 'Planner', 'p1', 0.09],
  ['C', 'Coder', 'p2', 0.54],
  ['T', 'Tester', 'p3', 0.24],
  ['R', 'Reviewer', 'p4', 0.13],
]
export const REPO_SHARES: [string, number][] = [
  ['kirana-app', 0.577],
  ['dukaan-web', 0.271],
  ['billing-api', 0.12],
  ['ride-share-server', 0.032],
]
