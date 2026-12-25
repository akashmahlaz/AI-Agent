// Sample data for the repositories list and each repository's home: the six
// connected repositories, the ones GitHub can see but that aren't connected,
// review rules, the five gates a change passes, and each repository's rules
// file. Groups and people come from the shared org data. Nothing here comes
// from the server yet: when it does, these become queries of the same shape.
//
// In text, `x` marks a monospaced name (rendered by <Mono>).

import type { GroupId } from '@/app/org/data'

export type ReviewRule = 'one' | 'lead' | 'two' | 'none'
export type EnvState = 'ok' | 'fail' | 'none'
export type Viewer = 'me' | 'ishaan'

export const REVIEW: Record<ReviewRule, [string, string]> = {
  one: ['One teammate approves', ''],
  lead: ['A group lead approves', ''],
  two: ['Two people approve', 'one of them a group lead'],
  none: ['No person approves', 'only the Reviewer agent'],
}

export const LANG: Record<string, string> = { TypeScript: '#3178c6', Go: '#00add8', Rust: '#dea584', Python: '#3572a5' }
export const langColor = (l: string) => LANG[l] || '#8a8b94'

/** The two ways to see the page: as the owner, or as a Payments member. */
export const VIEW: Record<Viewer, { n: string; groups: GroupId[]; owner: boolean }> = {
  me: { n: 'Akashdeep', groups: ['platform', 'security'], owner: true },
  ishaan: { n: 'Ishaan Mehta', groups: ['payments'], owner: false },
}

/** Task: [title, who, time or +lines, state or −lines]. */
export type TaskRow = [string, string, string, string?]
/** Pull request: [number, title, state, note]. */
export type PrRow = [string, string, 'open' | 'merged' | 'closed', string]
/** Access request: [who, group, why, when]. */
export type AccessReq = [string, string, string, string]

export interface RepoInfo {
  lang: string
  d: string
  groups: GroupId[]
  review: ReviewRule
  rnote?: string
  env: EnvState
  envWhen: string
  size: string
  hit: number
  stack: string
  tasks: number
  last: string
  lastWhat: string
  /** Protected branches: [branch, set by]. */
  prot: [string, string][]
  seed: number
  running: TaskRow[]
  ready: TaskRow[]
  done: TaskRow[]
  prs: PrRow[]
  reqs: AccessReq[]
  /** Tasks a day over the last 30 days. */
  sp: number[]
}

/** A stable 30-day series that adds up to `total`, busier in the last week. */
export function spark(seed: number, total: number) {
  let x = seed
  const a: number[] = []
  for (let i = 0; i < 30; i++) {
    x = (x * 9301 + 49297) % 233280
    a.push(0.2 + (x / 233280) * (i > 21 ? 1.6 : 1))
  }
  const s = a.reduce((p, c) => p + c, 0)
  return a.map((v) => (v / s) * total)
}

type Raw = Omit<RepoInfo, 'sp'>
const RAW: Record<string, Raw> = {
  'kirana-app': { lang: 'TypeScript', d: 'The Android and iPhone app', groups: ['payments', 'platform', 'mobile'], review: 'one', rnote: 'Payments asks for two', env: 'ok', envWhen: 'today 10:42', size: '1.4 GB', hit: 96, stack: 'Node, pnpm', tasks: 64, last: '4 min ago', lastWhat: 'Fix the flaky login test', prot: [['main', 'Workspace'], ['release/*', 'Workspace'], ['hotfix/*', 'Payments'], ['production', 'Platform']], seed: 7,
    running: [['Add UPI payments at checkout', 'Akashdeep', '12m', 'run'], ['Fix the flaky login test', 'Akashdeep', '4m', 'run']], ready: [['Hindi language menu', 'Akashdeep', '+186', '−12']], done: [['Faster search index', 'Akashdeep', '2d']],
    prs: [['#1208', 'Hindi language menu', 'open', 'Waiting for one approval · +186 −12'], ['#1201', 'Faster search index', 'merged', 'Merged by Kenji Watanabe · Dec 23'], ['#1194', 'Cache product images offline', 'merged', 'Merged by Arjun Nair · Dec 21']], reqs: [] },
  'dukaan-web': { lang: 'TypeScript', d: 'The storefront for shop owners', groups: ['storefront'], review: 'one', env: 'ok', envWhen: 'today 09:15', size: '860 MB', hit: 92, stack: 'Node, pnpm', tasks: 38, last: '21 min ago', lastWhat: 'Upgrade to React 19', prot: [['main', 'Workspace'], ['release/*', 'Workspace']], seed: 19,
    running: [['Upgrade to React 19', 'Akashdeep', '21m', 'run']], ready: [], done: [['Dark mode for the dashboard', 'Akashdeep', '3d']],
    prs: [['#644', 'Dark mode for the dashboard', 'merged', 'Merged by Daniel Okafor · Dec 22'], ['#639', 'Fix layout shift on the home page', 'merged', 'Merged by Lucía Fernández · Dec 20']], reqs: [] },
  'billing-api': { lang: 'Go', d: 'Invoices, GST and payouts', groups: ['payments', 'security'], review: 'two', env: 'fail', envWhen: 'since today 08:03', size: '610 MB', hit: 88, stack: 'Go 1.23, Postgres 16', tasks: 29, last: '38 min ago', lastWhat: 'Invoice GST rounding is ready', prot: [['main', 'Workspace'], ['release/*', 'Workspace'], ['hotfix/*', 'Payments']], seed: 3,
    running: [['Payout retry with backoff', 'Ishaan Mehta', '18m', 'run'], ['Mask PAN in payout logs', 'Aisha Bello', '6m', 'run']], ready: [['Invoice GST rounding', 'Fatima Zahra', '+41', '−9']], done: [['Idempotency keys for refunds', 'Meera Iyer', 'Dec 23'], ['Upgrade pgx to v5', 'Rohan Das', 'Dec 19']],
    prs: [['#482', 'Invoice GST rounding', 'open', '1 of 2 approvals · Meera Iyer approved · +41 −9'], ['#479', 'Idempotency keys for refunds', 'merged', 'Merged by Meera Iyer · Dec 23 · +212 −30'], ['#476', 'Retry webhook delivery', 'closed', 'Closed by Aisha Bello · changes asked for'], ['#471', 'Upgrade pgx to v5', 'merged', 'Merged by Rohan Das · Dec 19 · +96 −88']],
    reqs: [['Rahul Verma', 'Platform', 'Wants to fix the payout timeout from the ride-share side.', '2h ago']] },
  'ride-share-server': { lang: 'Rust', d: 'Drivers, rides and live location', groups: ['platform', 'security'], review: 'lead', env: 'ok', envWhen: 'yesterday 18:20', size: '2.9 GB', hit: 94, stack: 'Rust, Postgres 16 + PostGIS, Redis 7', tasks: 17, last: 'Yesterday', lastWhat: 'Faster nearby-driver query', prot: [['main', 'Workspace'], ['release/*', 'Workspace'], ['production', 'Platform']], seed: 11,
    running: [], ready: [], done: [['Faster nearby-driver query', 'Wei Chen', 'Yesterday']], prs: [['#318', 'Faster nearby-driver query', 'merged', 'Merged by Wei Chen · Dec 24']], reqs: [] },
  'design-system': { lang: 'TypeScript', d: 'Shared components and tokens', groups: ['storefront', 'mobile'], review: 'none', env: 'ok', envWhen: 'Dec 22', size: '420 MB', hit: 98, stack: 'Node, slim image', tasks: 11, last: 'Dec 22', lastWhat: 'Token names for dark mode', prot: [['main', 'Workspace'], ['release/*', 'Workspace']], seed: 23,
    running: [], ready: [], done: [['Token names for dark mode', 'Yuki Tanaka', 'Dec 22']], prs: [['#97', 'Token names for dark mode', 'merged', 'Opened with no person’s approval · Dec 22']], reqs: [] },
  'data-pipelines': { lang: 'Python', d: 'Pipelines, warehouse and reports', groups: ['platform', 'data'], review: 'none', env: 'none', envWhen: '', size: '—', hit: 0, stack: 'Python', tasks: 6, last: '3 days ago', lastWhat: 'Daily sales rollup', prot: [['main', 'Workspace'], ['release/*', 'Workspace'], ['production', 'Platform']], seed: 31,
    running: [], ready: [], done: [['Daily sales rollup', 'Priya Raman', '3d']], prs: [['#55', 'Daily sales rollup', 'merged', 'Opened with no person’s approval · Dec 22']], reqs: [] },
}
export const CONNECTED: Record<string, RepoInfo> = Object.fromEntries(Object.entries(RAW).map(([n, r]) => [n, { ...r, sp: spark(r.seed, r.tasks) }]))

/** In GitHub, not connected: [name, description, language, archived]. */
export type NotConnected = [string, string, string, boolean]
export const NOT_CONNECTED: NotConnected[] = [
  ['kirana-infra', 'Terraform for the shared AWS account', 'HCL', false],
  ['marketing-site', 'The public website', 'TypeScript', false],
  ['android-legacy', 'The old Android app, archived on GitHub', 'Java', true],
]

/** A repository connected from the dialog. */
export function freshRepo(nc: NotConnected, groups: GroupId[]): RepoInfo {
  return {
    lang: nc[2], d: nc[1], groups: groups.length ? groups : ['platform'], review: 'one', env: 'none', envWhen: '', size: '—', hit: 0, stack: nc[2], tasks: 0,
    last: 'Just now', lastWhat: 'Connected by Akashdeep', prot: [['main', 'Workspace'], ['release/*', 'Workspace']], seed: 5, running: [], ready: [], done: [], prs: [], reqs: [],
    sp: new Array(30).fill(0).map((_, i) => (i === 29 ? 0.01 : 0)),
  }
}

export const needsAttention = (r: RepoInfo) => r.env !== 'ok' || r.review === 'none' || r.reqs.length > 0

// ---------- the path to main ----------
export interface Gate {
  t: string
  p: string
  s: ['ok' | 'w' | 'r', string]
  more: string[]
}

export function gatesFor(n: string, r: RepoInfo): Gate[] {
  const rv = REVIEW[r.review]
  const pay = r.groups.includes('payments')
  return [
    { t: 'Agent branch', p: 'Agents write only to their own `lc/` branches, never to yours.', s: ['ok', 'Always on'], more: ['Each task gets a fresh branch named after it.', 'Branches are deleted a week after the pull request closes.'] },
    {
      t: 'Sealed sandbox', p: `Tests run in ${r.stack}, with no network beyond the allowlist.`,
      s: r.env === 'ok' ? ['ok', 'Healthy · built ' + r.envWhen] : r.env === 'fail' ? ['r', 'Setup failing ' + r.envWhen] : ['w', 'Not set up · default image'],
      more:
        r.env === 'fail'
          ? ['Payments narrows the network to registry.npmjs.org and github.com, so proxy.golang.org is blocked and Go modules can’t download.', 'Running tasks use the last good build from Dec 23. New tasks wait until setup works.']
          : r.env === 'none'
            ? ['Tasks start on the default image and install what they need each time.', 'A saved setup makes tasks start faster and test the same way every time.']
            : [`Cache hit ${r.hit}% · ${r.size}.`, 'The sandbox is destroyed when the task ends.'],
    },
    {
      t: 'Agent review',
      p: n === 'billing-api' || n === 'kirana-app' || n === 'ride-share-server' ? 'The Reviewer agent, plus the Security reviewer for auth and payments code.' : 'The Reviewer agent reads every line and checks the rules file.',
      s: ['ok', n === 'billing-api' ? '2 reviewers' : '1 reviewer'],
      more: ['A change can’t go on with an open note from a reviewer.', 'Rules come from this repository’s rules file.'],
    },
    {
      t: 'People', p: rv[0] + (rv[1] ? ', ' + rv[1] : '') + '.',
      s: r.review === 'none' ? ['w', 'Skips human review'] : ['ok', r.review === 'two' ? 'From Payments' : r.review === 'lead' ? 'From Platform' : 'Workspace rule'],
      more:
        r.review === 'none'
          ? ['Set in Kirana Labs before the company baseline. The company asks for at least one teammate.', 'Change it in Policies.']
          : ['A person reads the change before the pull request opens.', pay && r.review !== 'two' ? 'Tasks started by Payments members need two approvals.' : 'Approvals are recorded in the audit log.'],
    },
    {
      t: 'Protected branches', p: `${r.prot.map((x) => '`' + x[0] + '`').join(', ')}. A person merges.`, s: ['ok', 'Agents never push here'],
      more: r.prot.map((x) => `${x[0]}, from ${x[1] === 'Workspace' ? 'workspace policy' : 'the ' + x[1] + ' group'}`),
    },
  ]
}

/** Tasks on their way to main, as dots above the gate they are at. */
export interface Dot {
  t: string
  w: string
  g: number
  cls: 'run' | 'wait'
  st: string
}
export function dotsFor(n: string, r: RepoInfo): Dot[] {
  const d: Dot[] = []
  r.running.forEach(([t, w], i) =>
    d.push({ t, w, g: n === 'billing-api' ? (i ? 2 : 1) : 1, cls: 'run', st: i === 0 && n === 'billing-api' ? 'Testing on the Dec 23 build' : 'Coder is writing the change' }),
  )
  r.ready.forEach(([t, w]) => d.push({ t, w, g: 3, cls: 'wait', st: n === 'billing-api' ? 'Waiting for a second approval' : 'Waiting for a teammate’s approval' }))
  return d
}

export interface Replay {
  pr: string
  t: string
  steps: [string, string][]
}
export function replayFor(n: string, r: RepoInfo, lead: string): Replay | null {
  if (n === 'billing-api')
    return {
      pr: '#479', t: 'Idempotency keys for refunds',
      steps: [['Dec 23 · 10:02', 'Planner split it into 3 parts on lc/refund-idempotency'], ['10:19', '214 tests passed in the sandbox'], ['10:31', '2 notes from the reviewers, both fixed by the Coder'], ['11:05', 'Meera Iyer and Aisha Bello approved'], ['11:12', 'Meera Iyer merged into main']],
    }
  const d = r.done[0]
  if (!d) return null
  return {
    pr: (r.prs.find((p) => p[2] === 'merged') || ['#'])[0], t: d[0],
    steps: [[d[2] + ' · 09:40', 'Planner split it into parts on a new lc/ branch'], ['10:05', 'All tests passed in the sandbox'], ['10:12', 'Reviewer agent signed off'], ['10:40', r.review === 'none' ? 'Opened with no person’s approval' : 'Approved by ' + lead], ['10:46', 'Merged into main by ' + lead]],
  }
}

const RULES: Record<string, string> = {
  'billing-api': '# billing-api\n\nInvoices, GST and payouts. Go 1.23, Postgres 16.\n\n## All agents\n- Amounts are int64 paise. Round only when printing an invoice.\n- Every handler takes a context and respects its deadline.\n\n## Tests\n- Run `make test`; it starts Postgres from the environment.\n- GST changes need a table test with at least five cases.\n\n## Security\n- Never log a full account number or PAN; mask all but the last four.\n- Payout endpoints need the `payouts:write` scope check.',
  'dukaan-web': '# dukaan-web\n\nThe storefront for shop owners. Next.js 15, Tailwind, design-system components only.\n\n## All agents\n- Use components from `@kirana/design-system`. Don’t write new buttons or inputs.\n- Pages must work at 360 pixels wide.',
  'kirana-app': '# kirana-app\n\nThe Android and iPhone app. React Native, TypeScript.\n\n## Tests\n- Run `pnpm test` and `pnpm typecheck` before handing off.\n- Every bug fix gets a test that fails without the fix.\n- Use the fake gateway in `test/fakes/gateway.ts`. Never call real payment services.',
}
export const rulesFor = (n: string, r: RepoInfo) =>
  RULES[n] || `# ${n}\n\n${r.d}.\n\n## All agents\n- Keep changes small; one idea per pull request.\n- Run the test suite before handing off.`

export const REPOS_STATES = [
  ['filled', 'Filled'],
  ['loading', 'Loading'],
  ['empty', 'No repositories'],
  ['error', 'Error'],
] as const
