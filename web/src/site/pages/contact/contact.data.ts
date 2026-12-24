/** The three contact paths and what changes with each. */

export type PathKey = 'sales' | 'support' | 'press'
export const PATH_KEYS: PathKey[] = ['sales', 'support', 'press']
export const isPath = (s: string): s is PathKey => (PATH_KEYS as string[]).includes(s)

export type Field = 'name' | 'email' | 'company' | 'size' | 'topic' | 'task' | 'urgency' | 'pub' | 'deadline' | 'msg'

/** Text with links to other pages. */
export type Aside = (string | { to: '/pricing' | '/status'; t: string })[]

export type PathInfo = {
  title: string
  desc: string
  icon: { bg: string; stroke: string }
  team: string
  av: string
  eta: string
  etaLong: string
  btn: string
  email: string
  msg: string
  prefix: string
  aside: Aside
  /** The fields the routing slip counts as ready. */
  need: Field[]
}

export const PATHS: Record<PathKey, PathInfo> = {
  sales: {
    title: 'Sales',
    desc: 'Plans, Enterprise, security reviews, a trial for your team',
    icon: { bg: '#ffd9c7', stroke: '#7a3a1f' },
    team: 'Sales team',
    av: 'S',
    eta: '1 business day',
    etaLong: 'within 1 business day',
    btn: 'Send to sales',
    email: 'Work email',
    msg: 'What are you hoping to hand off to agents?',
    prefix: 'S',
    aside: [
      "Tell us roughly how big your team is and what slows it down. If you need a security review or single sign-on, say so and we'll bring the right people to the first call. You can also compare plans on the ",
      { to: '/pricing', t: 'pricing page' },
      '.',
    ],
    need: ['name', 'email', 'company', 'msg'],
  },
  support: {
    title: 'Support',
    desc: "Something isn't working, billing, your account, security reports",
    icon: { bg: '#cfdcff', stroke: '#25409a' },
    team: 'Support team',
    av: 'H',
    eta: '4 business hours',
    etaLong: 'within 4 business hours',
    btn: 'Send to support',
    email: 'Email on your account',
    msg: 'What happened, and what did you expect?',
    prefix: 'H',
    aside: [
      "Include the task link if it's about a task. Never paste model keys, tokens or passwords into this form: we will never ask for them. Check the ",
      { to: '/status', t: 'status page' },
      ' if many tasks are failing at once.',
    ],
    need: ['name', 'email', 'topic', 'msg'],
  },
  press: {
    title: 'Press',
    desc: 'Stories, interviews, brand assets and fact checks',
    icon: { bg: '#ffd1e2', stroke: '#8a2449' },
    team: 'Press team',
    av: 'M',
    eta: '2 business days',
    etaLong: 'within 2 business days',
    btn: 'Send to press',
    email: 'Email',
    msg: 'What is your story about?',
    prefix: 'M',
    aside: [
      "Tell us your angle and deadline. We can arrange product walkthroughs and answer technical questions in depth. Please don't use this path for support or sales.",
    ],
    need: ['name', 'email', 'pub', 'msg'],
  },
}

export const SIZES = ['1 to 10', '11 to 50', '51 to 200', '201 to 1,000', 'More than 1,000']

export const TOPICS: [string, string][] = [
  ['task', 'A task or an agent'],
  ['github', 'GitHub connection'],
  ['keys', 'Model keys and providers'],
  ['billing', 'Billing'],
  ['account', 'Account and sign-in'],
  ['security', 'Security report'],
]

export const URGENCY: [string, string, string][] = [
  ['blocking', 'Blocking', "I can't work"],
  ['slowing', 'Slowing me', "There's a workaround"],
  ['question', 'Question', 'No rush'],
]

export const BEFORE: { to: '/status' | '/docs' | '/security' | '/careers'; title: string; text: string; status?: boolean }[] = [
  { to: '/status', title: 'Status', text: 'Live health of tasks, workspaces and the GitHub connection.', status: true },
  { to: '/docs', title: 'Docs', text: 'Guides for connecting GitHub, adding model keys and steering a task.' },
  { to: '/security', title: 'Trust center', text: 'How workspaces are isolated, our policies, and how to report a vulnerability.' },
  { to: '/careers', title: 'Careers', text: 'Applying for a role? Use the form on the careers page instead.' },
]

export const HOURS: { path: string; note?: string; first: string; hours: string }[] = [
  { path: 'Sales', first: 'Within 1 business day', hours: 'Mon to Fri' },
  { path: 'Support', note: 'Free and Pro plans', first: 'Within 4 business hours', hours: 'Mon to Fri, 06:00 to 22:00 UTC' },
  { path: 'Support', note: 'Enterprise, blocking issues', first: 'Within 1 hour', hours: 'Every day, all day' },
  { path: 'Security reports', first: 'Acknowledged within 2 business days', hours: 'Mon to Fri' },
  { path: 'Press', first: 'Within 2 business days', hours: 'Mon to Fri' },
]
