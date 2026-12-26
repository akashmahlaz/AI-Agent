// The API tokens page's sample content (design: tokens.html): the five
// service accounts with their tokens, where each is used and what it did
// lately, and the personal API tokens people made. The live workspace's
// come from the server in these shapes (tokens.api.ts); the other preview
// states keep this sample.
import type { GroupId } from '@/app/org/data'

export type Scope = 'start' | 'read' | 'comment' | 'prstatus' | 'usage' | 'audit'

/** What a token may do, in the design's order and words. */
export const SCOPES: Record<Scope, string> = {
  start: 'Start tasks',
  read: 'Read tasks and transcripts',
  comment: 'Comment on tasks',
  prstatus: 'Read pull request status',
  usage: 'Read usage',
  audit: 'Read the audit log',
}
export const SCOPE_KEYS = Object.keys(SCOPES) as Scope[]

/** Text with a few bold and code runs, as the activity lines use. */
export type Rich = (string | { b: string } | { code: string })[]

export type UseIcon = 'gh' | 'auto' | 'term' | 'cal'
/** Where a service account is used: [icon, kind, place, count, next run]. */
export type Use = [UseIcon, string, string, string, string]

export interface Token {
  /** The token's name on the account (main, previous, laptop). */
  n: string
  /** Its last four characters; the rest is sealed. */
  end: string
  created: string
  used: string
  /** live, or grace: the old token in a rotation overlap. */
  st: 'live' | 'grace'
  /** Hours left in the overlap (grace only). */
  h?: number
}

/** '' is active, warn ends soon, idle is quiet lately, off has gone silent. */
export type AccountState = '' | 'warn' | 'idle' | 'off'

export interface ServiceAccount {
  /** Its name, which the page uses to tell accounts apart. */
  id: string
  /** The server's id (live data only). */
  sid?: string
  /** Two letters on its badge. */
  ab: string
  desc: string
  /** The owning group: a sample GroupId, or the server's group id with its name and colour. */
  g: GroupId | (string & {})
  gn?: string
  gc?: string
  owner: string
  created: string
  role: string
  repos: string[]
  scopes: Scope[]
  ends: string
  /** Days left before it ends, out of `total`. */
  left: number
  total: number
  last: string
  from: string
  calls: number
  /** Calls a day for the last 14 days, today last. */
  spark: number[]
  st: AccountState
  /** Days since its last call, and that day (live data; the sample says 41 days, Nov 14). */
  quiet?: number
  silent?: string
  tokens: Token[]
  uses: Use[]
  /** [time, what it did, from] */
  log: [string, Rich, string][]
}

export const ACCOUNTS: ServiceAccount[] = [
  {
    id: 'ci-bot', ab: 'ci', desc: 'Nightly fixes and failed-CI retries', g: 'payments', owner: 'Meera Iyer', created: 'Sep 12', role: 'Member',
    repos: ['billing-api'], scopes: ['start', 'read', 'comment', 'prstatus'], ends: 'Mar 12, 2027', left: 77, total: 180, last: '6 min ago',
    from: 'GitHub Actions runner · 203.0.113.20', calls: 214, spark: [9, 12, 11, 14, 10, 4, 3, 13, 15, 12, 16, 14, 5, 8], st: '',
    tokens: [
      { n: 'main', end: 'a91f', created: 'Dec 18', used: '6 min ago', st: 'live' },
      { n: 'previous', end: '3c07', created: 'Sep 12', used: '2 days ago', st: 'grace', h: 18 },
    ],
    uses: [
      ['gh', 'GitHub Actions', 'billing-api/.github/workflows/nightly-fix.yml', '41 runs', 'Next run in 3h 12m'],
      ['auto', 'Automation', 'Failed CI on main → start a fix task', '6 runs', 'Waits for the next red build'],
    ],
    log: [
      ['10:22', ['started ', { b: '“Retry the failed GST migration”' }, ' in ', { code: 'billing-api' }], '203.0.113.20'],
      ['06:14', ['started ', { b: '“Nightly: fix flaky refund test”' }, ' in ', { code: 'billing-api' }], '203.0.113.20'],
      ['06:13', ['read the status of pull request ', { b: '#311' }], '203.0.113.20'],
      ['Yesterday', ['was refused: tried to start a task in ', { code: 'kirana-app' }, ', which it can’t open'], '203.0.113.20'],
    ],
  },
  {
    id: 'release-bot', ab: 'rb', desc: 'Cuts release branches and writes notes', g: 'platform', owner: 'Wei Chen', created: 'Oct 3', role: 'Release manager',
    repos: ['ride-share-server', 'kirana-app'], scopes: ['start', 'read', 'prstatus', 'usage'], ends: 'Oct 3, 2027', left: 282, total: 365, last: '2h ago',
    from: 'Build server · 198.51.100.7', calls: 96, spark: [3, 4, 2, 6, 8, 1, 0, 5, 7, 4, 9, 6, 1, 2], st: '',
    tokens: [{ n: 'main', end: '5e2b', created: 'Oct 3', used: '2h ago', st: 'live' }],
    uses: [
      ['term', 'Release script', 'ride-share-server · scripts/release.sh', '12 runs', 'Runs when a tag is pushed'],
      ['cal', 'Schedule', 'Thursdays 16:00 IST · draft release notes', '1 run', 'Next on Thursday'],
    ],
    log: [
      ['08:40', ['started ', { b: '“Draft notes for v3.14”' }, ' in ', { code: 'ride-share-server' }], '198.51.100.7'],
      ['08:41', ['read usage for Platform'], '198.51.100.7'],
      ['Mon', ['started ', { b: '“Bump app version to 5.2.0”' }, ' in ', { code: 'kirana-app' }], '198.51.100.7'],
    ],
  },
  {
    id: 'storybook-sync', ab: 'sb', desc: 'Keeps component stories in step', g: 'storefront', owner: 'Daniel Okafor', created: 'Sep 30', role: 'Viewer',
    repos: ['design-system'], scopes: ['read', 'prstatus'], ends: 'Jan 3, 2027', left: 9, total: 90, last: '35 min ago',
    from: 'Scheduled job · 198.51.100.24', calls: 58, spark: [4, 4, 5, 4, 4, 2, 2, 4, 5, 4, 4, 5, 2, 3], st: 'warn',
    tokens: [{ n: 'main', end: 'e410', created: 'Oct 5', used: '35 min ago', st: 'live' }],
    uses: [['cal', 'Schedule', 'Every hour · read design-system task status', '58 calls', 'Next in 25 min']],
    log: [
      ['10:05', ['read the status of pull request ', { b: '#77' }, ' in ', { code: 'design-system' }], '198.51.100.24'],
      ['09:05', ['read task ', { b: '“Move button tokens to the design system”' }], '198.51.100.24'],
    ],
  },
  {
    id: 'pipeline-runner', ab: 'pr', desc: 'Starts data checks after each load', g: 'data', owner: 'Priya Raman', created: 'Nov 8', role: 'Member',
    repos: ['data-pipelines'], scopes: ['start', 'read', 'comment'], ends: 'May 8, 2027', left: 134, total: 180, last: 'Yesterday',
    from: 'Airflow worker · 198.51.100.61', calls: 31, spark: [2, 3, 2, 3, 2, 0, 0, 3, 2, 3, 2, 3, 0, 1], st: 'idle',
    tokens: [{ n: 'main', end: '77d0', created: 'Nov 8', used: 'Yesterday', st: 'live' }],
    uses: [['auto', 'Airflow', 'data-pipelines · dags/nightly_load.py', '9 runs', 'Next tonight at 02:00']],
    log: [['Yesterday', ['started ', { b: '“Investigate null spike in orders”' }, ' in ', { code: 'data-pipelines' }], '198.51.100.61']],
  },
  {
    id: 'deploy-preview', ab: 'dp', desc: 'Old preview deploy helper', g: 'storefront', owner: 'Lucía Fernández', created: 'Sep 4', role: 'Member',
    repos: ['dukaan-web'], scopes: ['start', 'read'], ends: 'Sep 4, 2027', left: 253, total: 365, last: '41 days ago',
    from: 'Unknown laptop · 203.0.113.91', calls: 0, spark: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], st: 'off',
    tokens: [
      { n: 'main', end: '0b9c', created: 'Sep 4', used: '41 days ago', st: 'live' },
      { n: 'laptop', end: 'f02a', created: 'Sep 9', used: 'Never', st: 'live' },
    ],
    uses: [],
    log: [['Nov 14', ['started ', { b: '“Preview for PR #201”' }, ' in ', { code: 'dukaan-web' }], '203.0.113.91']],
  },
]

/** The account the stale banner points at. */
export const STALE_ID = 'deploy-preview'

/** A fresh copy of the sample accounts (the page changes its copy). */
export const freshAccounts = (): ServiceAccount[] => structuredClone(ACCOUNTS)

export interface PersonalToken {
  /** Position in the original list, for undo. */
  i: number
  /** The server's id and the person's email (live data only). */
  id?: string
  email?: string
  /** The person. */
  n: string
  /** The token's name. */
  t: string
  s: Scope[]
  /** Last used. */
  u: string
  /** Ends. */
  e: string
  /** 0 in use, 1 unused for 30+ days, 2 already stopped (person suspended). */
  k: 0 | 1 | 2
  /** The token's last four characters. */
  tail: string
}

const PT: [string, string, Scope[], string, string, 0 | 1 | 2][] = [
  ['Rahul Verma', 'local scripts', ['start', 'read'], '2 min ago', 'Mar 2027', 0],
  ['Wei Chen', 'terraform checks', ['read', 'prstatus'], '1h ago', 'Feb 2027', 0],
  ['Meera Iyer', 'refund triage', ['start', 'read', 'comment'], 'Today', 'Jan 2027', 0],
  ['Ishaan Mehta', 'vscode', ['start', 'read'], 'Yesterday', 'Jun 2027', 0],
  ['Kenji Watanabe', 'release notes', ['read'], '3 days ago', 'Apr 2027', 0],
  ['Tomás Novak', 'old laptop', ['start', 'read'], '52 days ago', 'Aug 2027', 1],
  ['Hannah Weiss', 'notebook', ['read', 'usage'], '38 days ago', 'Mar 2027', 1],
  ['Omar Siddiqui', 'cli', ['start', 'read'], '64 days ago', 'Feb 2027', 1],
  ['Gabriel Silva', 'android build', ['start', 'read'], 'Stopped · suspended', '—', 2],
]
const TAILS = ['7a1c', '90fe', '2d4b', 'c1a8', '5f03', 'e772', '1b9d', '4c6e', 'aa20']

export const PERSONAL_TOKENS: PersonalToken[] = PT.map(([n, t, s, u, e, k], i) => ({ i, n, t, s, u, e, k, tail: TAILS[i]! }))

/** The day labels under the 14-day call chart. */
export const CHART_DAYS = ['Dec 12', 'Dec 19', 'Today']

/** "Today" on the sample page: Dec 25, 2026, 10:40. */
export const NOW = () => new Date(2026, 11, 25, 10, 40)
