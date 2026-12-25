// Sample content for the states (site/states.html). When the real chat flow
// uses these components, these become the task's own data.

/** Hours used per group when the workspace pool ran out: name, hours, colour. */
export const POOL_GROUPS: [string, number, string][] = [
  ['Payments', 3120, '#ff9b73'],
  ['Storefront', 2640, '#ff8fb8'],
  ['Platform', 2410, '#8fa6ff'],
  ['Mobile', 1780, '#6ee0a0'],
  ['Data', 1350, '#c7a6ff'],
  ['Security', 700, '#ffc37a'],
]

/** Tasks shown as resumed once extra hours are on. */
export const RESUMED = ['Fix the flaky login test', 'Add UPI payments at checkout', 'Upgrade to React 19']

/** No tasks yet: how the four agents would split each idea. */
export const IDEAS = ['Fix the flaky login test', 'Add Hindi to the menu', 'Find slow database queries']
export const CREW_BASE = [
  'Reads the code and turns your words into steps.',
  'Writes the change in a private sandbox.',
  'Runs your tests and writes the missing ones.',
  'Checks the whole change before you see it.',
]
export const CREW_SPLIT = [
  [
    'Find where the test waits on time instead of a signal.',
    'Replace the fixed wait with a wait on the session cookie.',
    'Run the test 50 times to prove the flake is gone.',
    'Check nothing else depends on the old timing.',
  ],
  [
    'Find every label in the menu and settings.',
    'Add a Hindi locale and translate 142 labels.',
    "Check long words don't break the menu layout.",
    'Ask a Hindi speaker on your team to confirm wording.',
  ],
  [
    'Read the slow query log from the last week.',
    'Add the 3 missing indexes and rewrite one N+1 query.',
    'Compare query times before and after on seed data.',
    'Flag anything that needs a migration window.',
  ],
]

/** Repositories that appear once the GitHub app is installed. */
export const CONNECTED: [string, string][] = [
  ['kirana-app', 'TypeScript'],
  ['dukaan-web', 'TypeScript'],
  ['billing-api', 'Rust'],
  ['ride-share-server', 'Rust'],
  ['design-system', 'TypeScript'],
  ['data-pipelines', 'Python'],
]

/** Search: the tasks hidden by the filters. `m` is the matched part of the title. */
export type Filter = 'repo' | 'me' | 'days'
export interface Hit {
  pre: string
  m: string
  post: string
  sub: string
  f: Filter[]
  merged: boolean
}
export const HITS: Hit[] = [
  { pre: 'Retry failed ', m: 'refund webhook', post: 's with backoff', sub: 'billing-api · Meera Iyer · 5 days ago', f: ['repo', 'days'], merged: true },
  { pre: 'Log every ', m: 'webhook retry', post: ' attempt', sub: 'billing-api · Tomás Ferreira · 12 days ago', f: ['repo', 'days'], merged: true },
  { pre: 'Alert when ', m: 'refund', post: ' events stop arriving', sub: 'billing-api · Sana Malik · 3 weeks ago', f: ['repo', 'days'], merged: false },
  { pre: 'Add ', m: 'refund webhook', post: ' signing', sub: 'billing-api · you · 2 months ago', f: ['repo', 'me'], merged: true },
]
export const FILTER_WORDS: Record<Filter, string> = { repo: 'billing-api', me: 'started by me', days: 'the last 30 days' }
