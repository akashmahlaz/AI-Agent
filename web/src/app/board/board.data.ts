// The board's sample data, as the design has it: everyone's tasks in
// Kirana Labs this week, the people who own them, and the comments and
// activity on a few. Groups and repositories come from the shared org data
// so names agree across pages. When the server has team tasks, replace
// TASKS (and the comments) with a query of the same shape.
import { GROUPS, REPOS } from '@/app/org/data'

export type Col = 'run' | 'need' | 'rev' | 'done'

export interface Person {
  name: string
  initial: string
  /** Avatar tone class ('' is the default gradient). */
  tone: string
  group: string
}

export let ME = 'akash'

export const PEOPLE: Record<string, Person> = {
  akash: { name: 'Akashdeep', initial: 'A', tone: '', group: 'Platform' },
  meera: { name: 'Meera Iyer', initial: 'M', tone: 'g2', group: 'Payments' },
  priya: { name: 'Priya Raman', initial: 'P', tone: 'g3', group: 'Payments' },
  rohan: { name: 'Rohan Das', initial: 'R', tone: 'g3', group: 'Storefront' },
  chen: { name: 'Chen Wei', initial: 'C', tone: 'g5', group: 'Storefront' },
  sara: { name: 'Sara Lindqvist', initial: 'S', tone: 'g4', group: 'Mobile' },
  noah: { name: 'Noah Fischer', initial: 'N', tone: 'g6', group: 'Mobile' },
  tomas: { name: 'Tomás Okafor', initial: 'T', tone: 'g5', group: 'Data' },
  daniel: { name: 'Daniel Mensah', initial: 'D', tone: 'g2', group: 'Platform' },
  aiko: { name: 'Aiko Tanaka', initial: 'A', tone: 'g6', group: 'Security' },
  leila: { name: 'Leila Haddad', initial: 'L', tone: 'g4', group: 'Security' },
}

export const COLS: { k: Col; label: string; desc: string }[] = [
  { k: 'run', label: 'Running', desc: 'Work in progress' },
  { k: 'need', label: 'Needs you', desc: 'An agent is waiting on a person' },
  { k: 'rev', label: 'Ready for review', desc: 'Tests passed. Waiting on a person' },
  { k: 'done', label: 'Merged', desc: 'Last 7 days' },
]

export let GROUP_NAMES = GROUPS.map((g) => g.n)
export let REPO_NAMES: readonly string[] = REPOS

// The live board swaps in the workspace's people, groups and repositories
// (the components read these names), and puts the sample back when it closes.
const SAMPLE_DIR = { me: ME, people: { ...PEOPLE }, groups: GROUP_NAMES, repos: REPO_NAMES }
/** The design's sample people, for the galleries and preview states. */
export const SAMPLE_PEOPLE: Readonly<Record<string, Person>> = SAMPLE_DIR.people
/** Outside development nobody is invented: just you, until the workspace's people load. */
const EMPTY_DIR = { me: 'me', people: { me: { name: 'You', initial: '', tone: '', group: '' } }, groups: [] as string[], repos: [] as readonly string[] }
export function setDirectory(d?: { me: string; people: Record<string, Person>; groups: string[]; repos: readonly string[] }) {
  const x = d ?? (import.meta.env.DEV ? SAMPLE_DIR : EMPTY_DIR)
  ME = x.me
  for (const k of Object.keys(PEOPLE)) delete PEOPLE[k]
  Object.assign(PEOPLE, x.people)
  GROUP_NAMES = [...x.groups]
  REPO_NAMES = x.repos
}

export interface Task {
  id: number
  s: Col
  t: string
  repo: string
  br: string
  own: string
  g: string
  add: number
  del: number
  /** Minutes since it last moved. */
  min: number
  /** What the agents are doing now, in turn (running tasks). */
  steps?: string[]
  /** Which step shows. */
  si?: number
  /** The question waiting on a person: who asks, the question, the answers. */
  q?: [string, string, string[]]
  pr?: number
  /** The ready-for-review line. */
  ok?: string
  sum: string[]
  files: [string, number, number][]
}

export const TASKS: Task[] = [
  { id: 1, s: 'run', t: 'Add UPI payments at checkout', repo: 'kirana-app', br: 'lc/upi-checkout', own: 'akash', g: 'Payments', add: 412, del: 88, min: 12,
    steps: ['Editing src/order/Success.tsx', 'Running pnpm test checkout', 'Returning upiRef from api/orders/get.ts', '212 of 214 tests passed so far'],
    sum: ['Split the work into UI, API and country edge cases.', 'Added UPI with VPA validation and ordered methods by shipping country.', 'Found that an empty shipping country hid UPI, and added a fallback to the billing country.'],
    files: [['src/checkout/PaymentMethods.tsx', 118, 22], ['src/checkout/upi.ts', 96, 0], ['api/orders/create.ts', 41, 17], ['+6 more files', 157, 49]] },
  { id: 2, s: 'run', t: 'Fix the flaky login test', repo: 'kirana-app', br: 'lc/login-flake', own: 'akash', g: 'Storefront', add: 18, del: 6, min: 4,
    steps: ['Running pnpm test auth, pass 3 of 5', 'Running pnpm test auth, pass 4 of 5', 'Running pnpm test auth, pass 5 of 5'],
    sum: ['Traced the flake to a shared session cookie between two tests.', 'Gave each test its own session and removed a fixed 500 ms wait.', 'Running the suite five times in a row to prove it is stable.'],
    files: [['tests/auth/login.test.ts', 14, 6], ['tests/helpers/session.ts', 4, 0]] },
  { id: 3, s: 'run', t: 'Upgrade to React 19', repo: 'dukaan-web', br: 'lc/react-19', own: 'akash', g: 'Storefront', add: 1204, del: 960, min: 21,
    steps: ['Fixing 7 type errors in src/forms', 'Replacing forwardRef in 12 components', 'Fixing 3 type errors in src/forms'],
    sum: ['Listed 41 breaking changes that touch this codebase.', 'Moving components off forwardRef and fixing types as it goes.'],
    files: [['package.json', 6, 6], ['src/forms/Field.tsx', 88, 104], ['+63 more files', 1110, 850]] },
  { id: 4, s: 'run', t: 'Retry failed webhooks with backoff', repo: 'billing-api', br: 'lc/webhook-retry', own: 'priya', g: 'Payments', add: 0, del: 0, min: 2,
    steps: ['Reading 31 files in src/webhooks', 'Comparing two retry queues', 'Writing the plan'],
    sum: ['Reading how webhooks are delivered today before proposing a plan.'], files: [] },
  { id: 5, s: 'run', t: 'Offline cart for the Android app', repo: 'kirana-app', br: 'lc/offline-cart', own: 'sara', g: 'Mobile', add: 290, del: 41, min: 34,
    steps: ['Storing the cart in local storage', 'Simulating a dropped connection', 'Merging the local cart on reconnect'],
    sum: ['Chose to keep the cart on the device and merge it when the phone is back online.', 'Added local storage and a merge step. Simulating dropped connections.'],
    files: [['android/cart/CartStore.kt', 160, 12], ['android/cart/Sync.kt', 98, 20], ['+3 more files', 32, 9]] },
  { id: 6, s: 'run', t: 'Partition the orders table by month', repo: 'data-pipelines', br: 'lc/orders-partition', own: 'tomas', g: 'Data', add: 156, del: 12, min: 18,
    steps: ['Writing the migration for 2024 to 2026', 'Updating 4 queries to use the partition key'],
    sum: ['Proposed monthly partitions and a backfill in batches of 50,000 rows.', 'Writing the migration.'], files: [['migrations/0042_partition_orders.sql', 120, 0], ['jobs/rollup.py', 36, 12]] },
  { id: 7, s: 'need', t: 'Rotate the payment gateway keys', repo: 'billing-api', br: 'lc/rotate-keys', own: 'aiko', g: 'Security', add: 64, del: 22, min: 25,
    q: ['main', 'The old key is still used by the refunds job. Revoke it now, or after the job moves to the new key?', ['Revoke after the job moves', 'Revoke it now']],
    sum: ['Moved checkout and payouts to the new key, read from the secrets vault.', 'Confirmed payments and payouts work with the new key.', 'Found the refunds job still reads the old key.'], files: [['src/gateway/client.ts', 30, 14], ['src/jobs/payouts.ts', 34, 8]] },
  { id: 8, s: 'need', t: 'Driver ETA in the ride tracker', repo: 'ride-share-server', br: 'lc/driver-eta', own: 'daniel', g: 'Platform', add: 0, del: 0, min: 62,
    q: ['main', 'Two ETA sources disagree by up to 4 minutes. Which one should the tracker trust?', ['The routing service', 'The driver app GPS']],
    sum: ['Found two ETA sources: the routing service and the driver app GPS.', 'It needs a decision before it writes a plan.'], files: [] },
  { id: 9, s: 'need', t: 'Add a tokens page to the design system', repo: 'design-system', br: 'lc/tokens-page', own: 'chen', g: 'Storefront', add: 230, del: 4, min: 8,
    q: ['main', 'Visual tests need to download the web fonts, and this sandbox has no network. Allow fonts.googleapis.com for this task only?', ['Allow for this task', 'Skip visual tests']],
    sum: ['Built a page that lists every colour, space and type token.', 'Wants to run visual tests, which need the fonts.'], files: [['docs/tokens.mdx', 180, 0], ['scripts/tokens.ts', 50, 4]] },
  { id: 10, s: 'rev', t: 'Hindi language menu', repo: 'kirana-app', br: 'lc/hindi-menu', own: 'akash', g: 'Storefront', add: 186, del: 12, min: 140, pr: 248, ok: '212 tests · Review passed',
    sum: ['Added Hindi strings for the menu and a language switch.', 'Checked long words do not break the layout.', 'Review passed with no changes.'], files: [['src/i18n/hi.json', 140, 0], ['src/menu/LanguageSwitch.tsx', 46, 12]] },
  { id: 11, s: 'rev', t: 'Invoice GST rounding', repo: 'billing-api', br: 'lc/gst-rounding', own: 'meera', g: 'Payments', add: 41, del: 9, min: 190, pr: 247, ok: '96 tests · review requested from you',
    sum: ['Rounds GST per line instead of on the total, as the tax rules require.', 'Added cases for 0.5 paise boundaries.'], files: [['src/invoice/tax.ts', 29, 9], ['tests/invoice/tax.test.ts', 12, 0]] },
  { id: 12, s: 'rev', t: 'Dark mode for seller settings', repo: 'dukaan-web', br: 'lc/seller-dark', own: 'rohan', g: 'Storefront', add: 322, del: 140, min: 300, pr: 245, ok: '148 tests · 2 review notes',
    sum: ['Moved seller settings to the shared colour tokens.', 'Left two notes about contrast on disabled buttons.'], files: [['src/seller/Settings.tsx', 210, 120], ['+5 more files', 112, 20]] },
  { id: 13, s: 'rev', t: 'Crash on empty search results', repo: 'kirana-app', br: 'lc/empty-search-crash', own: 'noah', g: 'Mobile', add: 12, del: 3, min: 420, pr: 244, ok: '61 tests · Review passed',
    sum: ['Guarded the empty result list and added an empty state.', 'Reproduced the crash first, then proved the fix.'], files: [['android/search/Results.kt', 12, 3]] },
  { id: 14, s: 'done', t: 'Faster search index', repo: 'kirana-app', br: 'lc/search-index', own: 'akash', g: 'Platform', add: 540, del: 210, min: 2880, pr: 239, sum: ['Search now answers in 40 ms instead of 310 ms at the 95th percentile.'], files: [] },
  { id: 15, s: 'done', t: 'Dark mode for the dashboard', repo: 'dukaan-web', br: 'lc/dashboard-dark', own: 'akash', g: 'Storefront', add: 880, del: 301, min: 4320, pr: 236, sum: ['The seller dashboard follows the system theme.'], files: [] },
  { id: 16, s: 'done', t: 'Fraud score on new orders', repo: 'billing-api', br: 'lc/fraud-score', own: 'priya', g: 'Payments', add: 304, del: 18, min: 4400, pr: 235, sum: ['New orders get a fraud score before payment is captured.'], files: [] },
  { id: 17, s: 'done', t: 'Nightly sales rollup', repo: 'data-pipelines', br: 'lc/sales-rollup', own: 'tomas', g: 'Data', add: 210, del: 40, min: 5800, pr: 233, sum: ['Sales totals per store are ready by 6 a.m.'], files: [] },
  { id: 18, s: 'done', t: 'Audit log for admin actions', repo: 'ride-share-server', br: 'lc/admin-audit', own: 'leila', g: 'Security', add: 420, del: 33, min: 7200, pr: 231, sum: ['Every admin action is written to an append-only log.'], files: [] },
  { id: 19, s: 'done', t: 'Button focus rings', repo: 'design-system', br: 'lc/focus-rings', own: 'chen', g: 'Storefront', add: 48, del: 20, min: 8600, pr: 229, sum: ['Every button shows a visible focus ring.'], files: [] },
]

/** A comment: who (a person's key, or an agent's), the words, when. */
export type Comment = [string, string, string]
/** An activity line: kind, words, when. */
export type Activity = ['started' | 'reassign', string, string]

export const COMMENTS: Record<number, Comment[]> = {
  1: [['meera', 'Can we keep the UPI field above the fold on small phones?', '40m'], ['akash', '@lovecode please check the layout at 360 px wide.', '35m'], ['main', 'Checked. The field sits above the fold down to 340 px. I added a screenshot test for it.', '31m']],
  7: [['aiko', 'Refunds move next sprint. @Leila Haddad can you confirm?', '20m']],
  11: [['meera', '@Akashdeep this one changes invoice totals, so I would like a second pair of eyes.', '3h']],
}
export const ACTIVITY: Record<number, Activity[]> = {
  1: [['started', 'Akashdeep started the task', '12m']],
  7: [['reassign', 'Leila Haddad reassigned it to Aiko Tanaka', '1h']],
}

/** The live script: what happens on its own while the board is open. */
export const SCRIPT: { ms: number; id: number; move: (t: Task) => Task; say: 'flaky' | 'webhooks' }[] = [
  { ms: 6500, id: 2, say: 'flaky', move: (t) => ({ ...t, s: 'rev', pr: 252, ok: '64 tests, 5 runs in a row · Review passed', min: 0, sum: [...t.sum, 'Ran the suite five times with no failures. Review passed.'] }) },
  { ms: 15000, id: 4, say: 'webhooks', move: (t) => ({ ...t, s: 'need', min: 0, q: ['main', 'Some webhooks are retried by the queue and again by the sender. Keep retries in one place, the queue, and drop the sender\u2019s?', ['Keep them in the queue', 'Keep both for now']] }) },
]

export const ago = (m: number) => (m < 60 ? m + 'm' : m < 1440 ? Math.round(m / 60) + 'h' : Math.round(m / 1440) + 'd')
export const n = (x: number) => x.toLocaleString('en-US')
export const first = (k: string) => (PEOPLE[k]?.name ?? '').split(' ')[0]!

if (!import.meta.env.DEV) setDirectory()
