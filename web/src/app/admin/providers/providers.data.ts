// Sample data for the admin "Model providers" page (design: org-providers.html):
// the company's provider keys, the tasks running on them right now, and 30
// days of health. Nothing here comes from the server yet; when it does, these
// become queries of the same shape.
import { GROUPS, type GroupId } from '@/app/org/data'

export type ProvId = 'an' | 'oa' | 'go' | 'kh'

export const PROVS: Record<ProvId, { n: string; g: string; d: string }> = {
  an: { n: 'Anthropic', g: 'A', d: 'Its own API keys' },
  oa: { n: 'OpenAI', g: 'O', d: 'Its own API keys' },
  go: { n: 'Google', g: 'G', d: 'Its own API keys' },
  // The company endpoint draws a server icon instead of a letter.
  kh: { n: 'Company endpoint', g: '', d: 'Hosted by Kirana Labs' },
}

export const BUDGET_ACTIONS = ['Move tasks to the next provider', 'Pause tasks on this key', 'Only warn admins'] as const
export type BudgetAction = (typeof BUDGET_ACTIONS)[number]

export interface CompanyKey {
  id: string
  p: ProvId
  label: string
  /** The last four characters, the only part that stays visible. */
  tail: string
  by: string
  on: string
  groups: GroupId[]
  spend: number
  /** Monthly budget in dollars; 0 means no limit. */
  bud: number
  req: number
  at: BudgetAction
  /** Typical reply time in ms. */
  lat: number
  up: string
}

export const ALLG: GroupId[] = GROUPS.map((g) => g.id)

export const seedKeys = (): CompanyKey[] => [
  { id: 'k1', p: 'an', label: 'production', tail: '3f9a', by: 'Wei Chen', on: 'Sep 4', groups: ALLG.slice(), spend: 3412, bud: 5000, req: 412300, at: 'Move tasks to the next provider', lat: 840, up: '99.96' },
  { id: 'k2', p: 'oa', label: 'shared', tail: 'k2Lm', by: 'Rohan Das', on: 'Sep 10', groups: ['payments', 'storefront', 'platform', 'mobile'], spend: 1180, bud: 2000, req: 128900, at: 'Move tasks to the next provider', lat: 910, up: '99.90' },
  { id: 'k3', p: 'go', label: 'data team', tail: 'Q7xe', by: 'Priya Raman', on: 'Oct 2', groups: ['data'], spend: 214, bud: 1000, req: 22450, at: 'Pause tasks on this key', lat: 760, up: '100' },
  { id: 'k4', p: 'kh', label: 'inference.kirana.example', tail: 'h1z0', by: 'Aisha Bello', on: 'Nov 18', groups: ['security', 'payments'], spend: 0, bud: 0, req: 38120, at: 'Only warn admins', lat: 1120, up: '99.93' },
]

export const SEED_PINS = ['billing-api', 'ride-share-server']

export interface RunningTask {
  i: number
  t: string
  r: string
  g: GroupId
  /** Pinned to the company endpoint: never falls back outside. */
  pin: boolean
}

/** The 23 tasks running on company keys right now. */
export const TASKS: RunningTask[] = (
  [
    ['Add UPI payments at checkout', 'kirana-app', 'payments'], ['Refund webhook retries', 'kirana-app', 'payments'], ['Split bills between friends', 'kirana-app', 'payments'], ['Wallet top-up limits', 'kirana-app', 'payments'],
    ['Upgrade to React 19', 'dukaan-web', 'storefront'], ['Product page image zoom', 'dukaan-web', 'storefront'], ['Button focus rings', 'design-system', 'storefront'], ['Cart badge count', 'dukaan-web', 'storefront'],
    ['Fix the flaky login test', 'kirana-app', 'platform'], ['Trace IDs in every log', 'ride-share-server', 'platform'], ['Retry budget for the API', 'kirana-app', 'platform'], ['Dependency upgrades', 'data-pipelines', 'platform'],
    ['Offline order queue', 'kirana-app', 'mobile'], ['Dark mode on Android', 'kirana-app', 'mobile'], ['Haptics on add to cart', 'design-system', 'mobile'],
    ['Late events in the orders job', 'data-pipelines', 'data'], ['Daily sales rollup', 'data-pipelines', 'data'], ['Schema check for exports', 'data-pipelines', 'data'],
    ['Rotate the signing secret', 'kirana-app', 'security'],
    ['Invoice GST rounding', 'billing-api', 'payments', 1], ['Ledger reconciliation', 'billing-api', 'payments', 1], ['Driver payout report', 'ride-share-server', 'security', 1], ['Rate limit on refunds', 'billing-api', 'security', 1],
  ] as [string, string, GroupId, number?][]
).map(([t, r, g, pin], i) => ({ i, t, r, g, pin: !!pin }))

/** Days in December with trouble: slow (d), down (x), planned maintenance (m). */
export const HEALTH: Record<ProvId, { d: number[]; x: number[]; m: number[] }> = {
  an: { d: [11], x: [], m: [] },
  oa: { d: [], x: [3], m: [] },
  go: { d: [], x: [], m: [] },
  kh: { d: [], x: [], m: [19] },
}

export const ERRORS: Record<ProvId, string> = { an: '0.08', oa: '0.31', go: '0.02', kh: '0.12' }

export type FailHow = 'credit' | 'timeout' | '5xx'
export const FAIL_HOW: [FailHow, string][] = [
  ['credit', 'runs out of credit'],
  ['timeout', 'stops answering'],
  ['5xx', 'returns errors'],
]
export const FAIL_TEXT: Record<FailHow, string> = { credit: 'Out of credit · 429', timeout: 'Not answering · 30 s timeout', '5xx': 'Returning errors · 503' }
export const FAIL_WHY: Record<FailHow, string> = {
  credit: 'returned 429: credit balance too low',
  timeout: 'didn’t answer within 30 seconds, three times in a row',
  '5xx': 'returned 503 to 5 requests in a row',
}

export const keyName = (k: CompanyKey) => PROVS[k.p].n + (k.p === 'kh' ? '' : ' · ' + k.label)
export const logName = (k: CompanyKey) => (k.p === 'kh' ? 'your company endpoint' : keyName(k))
