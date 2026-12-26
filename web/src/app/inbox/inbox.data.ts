// Everything waiting on Akashdeep in Kirana Labs (design: inbox.html), until
// the server has an inbox. People and agents are the board's, so names and
// avatar colours agree across the team pages.
import type { AgentKey } from '@/app/board/board.data'

export type Kind = 'agent' | 'review' | 'approval' | 'alert'

/** A coloured run in a code block: faint, removed, or highlighted. */
export type CodeRun = string | { faint: string } | { del: string } | { hl: string }

/** A fact under an item: a check, plain text, or a diff count. */
export type Fact = { ok: string } | { text: string } | { pre?: string; diff: [number, number]; post?: string; mono: 'all' | 'diff' }

/** A value in an approval's grant list. */
export type GrantValue = string | { mono: string } | { select: string[]; label: string }

/** The item's context, shown when it is open. */
export type Ctx =
  | { code: CodeRun[][] }
  | { facts: Fact[] }
  | { grant: [string, GrantValue][] }
  | { meter: { used: number; pace: number; left: string; right: string } }

/**
 * One answer. `say` is what the done row reads (null when the button opens
 * a page instead, at `to`); `ask` opens a reason box or the pass-to picker.
 */
export type Act = { label: string; say: string | null; to?: string; ask?: 'reason' | 'pass' }

export type Item = {
  id: string
  kind: Kind
  /** The agent asking (agent items). */
  a?: AgentKey
  /** The person asking (a key of the board's PEOPLE). */
  p?: string
  /** A system item's mark: its tone and icon. */
  lead?: { tone: 'pr' | 'net' | 'budget'; cls: string }
  who?: string
  task: string
  repo: string
  when: string
  unread?: boolean
  /** Minutes the agent has waited. */
  wait?: number
  text: string
  ctx: Ctx[]
  acts: Act[]
  /** Which answer is the primary button (default the first). */
  pri?: number
  /** The placeholder of the reply box (items that take a reply). */
  reply?: string
  open: { label: string; to: string }
}

const ok = (t: string): Fact => ({ ok: t })

export const ITEMS: Item[] = [
  {
    id: 'upi', kind: 'agent', a: 'C', task: 'Add UPI payments at checkout', repo: 'kirana-app', when: '2m', unread: true, wait: 2,
    text: 'Orders paid before today have no UPI reference. On the success page, should I hide the row for them or show “Not available”?',
    ctx: [
      { code: [[{ faint: 'src/order/Success.tsx' }], ['  <Row label="UPI reference">', { hl: '{order.upiRef ?? ???}' }, '</Row>']] },
      { facts: [ok('212 tests passing'), ok('9 files, +412 −88 so far'), { text: 'The rest of the task keeps going while it waits' }] },
    ],
    acts: [
      { label: 'Hide the row', say: 'Hide the row for older orders' },
      { label: 'Show “Not available”', say: 'Show “Not available” for older orders' },
    ],
    reply: 'Tell the Coder what to do', open: { label: 'Open task', to: '/chat' },
  },
  {
    id: 'react', kind: 'agent', a: 'T', task: 'Upgrade to React 19', repo: 'dukaan-web', when: '9m', unread: true, wait: 9,
    text: '3 snapshot tests changed because React 19 no longer renders an extra wrapper div. The pages look the same. Update the snapshots, or leave them failing for you to check?',
    ctx: [
      { code: [[{ del: '−   <div class="forward-ref">' }], [{ faint: '      <button class="btn primary">Pay now</button>' }], [{ del: '−   </div>' }]] },
      { facts: [ok('Screenshots match before and after'), { text: 'ProductCard · CartRow · PayButton' }] },
    ],
    acts: [
      { label: 'Update the snapshots', say: 'Update the 3 snapshots' },
      { label: 'Leave for me', say: 'Leave the 3 snapshots for you to check' },
    ],
    reply: 'Tell the Tester what to do', open: { label: 'Open task', to: '/chat' },
  },
  {
    id: 'hindi', kind: 'review', lead: { tone: 'pr', cls: 'sys pr' }, who: 'Ready for review', task: 'Hindi language menu', repo: 'kirana-app', when: '2h',
    text: 'The team finished. 212 tests pass and the Reviewer approved. The pull request is ready for you to open.',
    ctx: [{ facts: [ok('212 tests passed'), ok('Reviewer approved, 1 note'), ok('No conflicts with main'), { diff: [186, 12], post: ' · 7 files', mono: 'all' }] }],
    acts: [
      { label: 'Review changes', say: null, to: '/review/sample' },
      { label: 'Open pull request', say: 'Opened pull request #248 on kirana-app' },
    ],
    pri: 1, open: { label: 'Open task', to: '/review/sample' },
  },
  {
    id: 'gst', kind: 'review', p: 'meera', who: 'Meera Iyer asked you to review', task: 'Invoice GST rounding', repo: 'billing-api', when: '3h',
    text: 'Can you check the rounding on inter-state invoices? I’m not sure about the half-paisa case when IGST splits across lines.',
    ctx: [{ facts: [ok('96 tests passed'), ok('Reviewer approved'), { pre: 'Pull request #247 · ', diff: [41, 9], mono: 'diff' }] }],
    acts: [
      { label: 'Review', say: null, to: '/review/sample' },
      { label: 'Pass to someone', say: null, ask: 'pass' },
    ],
    open: { label: 'Open pull request', to: '/review/sample' },
  },
  {
    id: 'net', kind: 'approval', lead: { tone: 'net', cls: 'sys' }, who: 'Network access', task: 'Add a tokens page to the design system', repo: 'design-system', when: '8m', unread: true,
    text: 'Chen Wei’s task wants to reach fonts.googleapis.com so the Tester can run visual tests with the real fonts.',
    ctx: [{ grant: [
      ['Domain', { mono: 'fonts.googleapis.com, fonts.gstatic.com · 443' }],
      ['For', 'This task only. The sandbox closes when it finishes'],
      ['Asked by', 'Tester, on behalf of Chen Wei'],
      ['Policy', 'New domains need an owner or admin'],
    ] }],
    acts: [
      { label: 'Allow for this task', say: 'Allowed fonts.googleapis.com for this task' },
      { label: 'Decline', say: 'Declined. Chen and the Tester got your reason', ask: 'reason' },
    ],
    pri: 0, open: { label: 'Open task', to: '/chat' },
  },
  {
    id: 'repo', kind: 'approval', p: 'rohan', who: 'Rohan Das requests a repository', task: 'ride-share-server', repo: 'Storefront group', when: '1h',
    text: 'Rohan wants the Storefront group’s agents to work in ride-share-server. “Driver ETA on the order page needs the tracker API.”',
    ctx: [{ grant: [
      ['Grant', { select: ['Storefront group · 9 members', 'Rohan Das only'], label: 'Who gets access' }],
      ['Agents can', 'Read and change code in a private sandbox'],
      ['Still needs a person', 'Opening and merging pull requests'],
    ] }],
    acts: [
      { label: 'Approve', say: 'Approved. Storefront can start tasks in ride-share-server' },
      { label: 'Decline', say: 'Declined. Rohan got your reason', ask: 'reason' },
    ],
    pri: 0, open: { label: 'Open policies', to: '/admin/policies' },
  },
  {
    id: 'prov', kind: 'approval', p: 'priya', who: 'Priya Raman requests a provider', task: 'Company-hosted model endpoint', repo: 'Payments group', when: '5h',
    text: 'Priya wants the Payments group to run agents through Kirana’s own gateway, so card-flow code never leaves the company network.',
    ctx: [{ grant: [
      ['Endpoint', { mono: 'https://llm-gateway.kirana.example' }],
      ['Used by', 'Payments group · 7 members, 2 repositories'],
      ['Checked', 'Reachable, answers in 410 ms, key stored in the vault'],
    ] }],
    acts: [
      { label: 'Approve', say: 'Approved. Payments now runs on the company gateway' },
      { label: 'Decline', say: 'Declined. Priya got your reason', ask: 'reason' },
    ],
    pri: 0, open: { label: 'Open providers', to: '/settings' },
  },
  {
    id: 'budget', kind: 'alert', lead: { tone: 'budget', cls: 'sys warn' }, who: 'Budget', task: 'Mobile group', repo: '82% of monthly hours', when: '1d',
    text: 'Mobile has used 1,640 of its 2,000 hours with 9 days left. At this pace it runs out on December 28, three days before the reset.',
    ctx: [{ meter: { used: 82, pace: 71, left: '1,640 used · even pace would be 1,420 today', right: 'Resets January 1' } }],
    acts: [
      { label: 'Raise to 2,400 hours', say: 'Mobile’s budget is now 2,400 hours. About $100 more this month' },
      { label: 'Keep 2,000', say: 'Kept at 2,000 hours. You’ll hear again at 100%' },
    ],
    open: { label: 'Open billing', to: '/admin/billing' },
  },
]

export const KINDS = [
  ['all', 'All'],
  ['agent', 'Agents'],
  ['review', 'Reviews'],
  ['approval', 'Approvals'],
  ['alert', 'Alerts'],
  ['done', 'Done'],
] as const
export type Tab = (typeof KINDS)[number][0]

export const SECTION: Record<Kind, string> = {
  agent: 'Agents waiting on your answer',
  review: 'Ready for you to review',
  approval: 'Approvals',
  alert: 'Alerts',
}

/** Who a review can be passed to (keys of the board's PEOPLE). */
export let PASS = ['chen', 'sara', 'aiko', 'tomas']

// The live inbox swaps in the person's items and teammates (the components
// read these), and puts the sample back when it closes.
const SAMPLE_ITEMS = [...ITEMS]
const SAMPLE_PASS = [...PASS]
export function setItems(items?: Item[], pass?: string[]) {
  // Outside development nothing is invented: no items until the person's load.
  ITEMS.splice(0, ITEMS.length, ...(items ?? (import.meta.env.DEV ? SAMPLE_ITEMS : [])))
  PASS = pass ?? (import.meta.env.DEV ? SAMPLE_PASS : [])
}
if (!import.meta.env.DEV) setItems()

export const SNOOZED = 'Snoozed until tomorrow, 9:00'

export const SHORTCUTS: [string[], string][] = [
  [['J', 'K'], 'Next and previous item'],
  [['1', '2'], 'Pick the first or second answer'],
  [['R'], 'Reply in your own words'],
  [['O'], 'Open the task or pull request'],
  [['S'], 'Snooze until tomorrow, 9:00'],
  [['Z'], 'Undo the last answer'],
  [['⌘K'], 'Search everything'],
]
