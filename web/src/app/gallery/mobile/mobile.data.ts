// Sample content for the phone storyboard (site/mobile.html). Names, repos
// and numbers agree with the team designs (@/app/org/data). Nothing here
// comes from the server yet.
import type { Agent } from './parts'

/** The seven screens, in story order, with their captions. */
export interface Shot {
  n: string
  title: string
  text: string
}
export const SHOTS: Shot[] = [
  { n: '01 · 08:41 · on the train', title: 'A decision arrives on the lock screen', text: "The Coder hit something it shouldn't guess at. The question comes with its answers, so a long press is enough." },
  { n: '02 · 08:42', title: 'Home shows what needs you first', text: 'Two things wait on you, six run without you. The coloured dots are the agents working on each task right now.' },
  { n: '03 · 08:44', title: 'Watch the team work, live', text: 'Planner, Coder, Tester and Reviewer report in the same thread you see on the desktop. New steps stream in as they happen.' },
  { n: '04 · 08:46', title: 'Answer in a tap, or in your own words', text: 'The task paused and saved itself. Your answer resumes it from the same checkpoint, not from the start.' },
  { n: '05 · 08:52', title: 'Read the change, then slide to open the pull request', text: "The diff and the Reviewer's note fit the phone. Nothing reaches GitHub until your thumb gets to the end." },
  { n: '06 · 08:58', title: "Clear what's left before you arrive", text: "Approvals, review requests and budget alerts, each settled in one tap, until there's nothing left." },
  { n: '07 · any time', title: "Decide what's allowed to reach you", text: 'Only what needs a person makes noise. The preview shows exactly what your lock screen will get.' },
]

/* 1 lock screen */
export const LOCK_QUESTION = {
  title: 'The Coder needs you · Upgrade to React 19',
  text: "Test library 13 doesn't work with React 19. Move dukaan-web to version 16?",
  answers: [
    { v: 'Move to version 16', label: 'Move to version 16', rec: true },
    { v: 'Keep 13 and patch', label: 'Keep 13 and patch the tests' },
  ],
  sent: "The Coder resumed from checkpoint 3. We'll tell you when it's ready for review.",
}

/* 2 home */
export interface HomeRow {
  title: string
  repo: string
  /** Who else, or "scheduled". */
  by?: string
  /** Agents on it now, `on` blinking. */
  dots?: { b: 1 | 2 | 3 | 4; on?: boolean }[]
  note?: string
  /** Seconds since it started (the minutes count up live). */
  secs: number
  /** Spinner phase. */
  delay?: string
  /** Screen it opens. */
  goto?: number
}
export const HOME_ROWS: HomeRow[] = [
  { title: 'Add UPI payments at checkout', repo: 'kirana-app', dots: [{ b: 1 }, { b: 2, on: true }, { b: 3, on: true }, { b: 4 }], secs: 742, goto: 3 },
  { title: 'Fix the flaky login test', repo: 'kirana-app', dots: [{ b: 3, on: true }], note: 'run 31 of 50', secs: 251, delay: '-.3s' },
  { title: 'Write tests for checkout', repo: 'kirana-app', by: 'Meera', dots: [{ b: 2, on: true }, { b: 3 }], secs: 370, delay: '-.6s' },
  { title: 'Speed up the deploy pipeline', repo: 'ride-share-server', by: 'Tomás', secs: 1030, delay: '-.2s' },
  { title: 'Nightly dependency updates', repo: 'data-pipelines', by: 'scheduled', secs: 122, delay: '-.8s' },
]

/* 3 live thread: the steps that keep arriving */
export type FeedStep =
  | { a: Agent; kind: 'review-read' }
  | { a: Agent; kind: 'edit' }
  | { a: Agent; kind: 'test' }
  | { a: Agent; kind: 'done'; end: true }
export const THREAD_FEED: FeedStep[] = [
  { a: 'r', kind: 'review-read' },
  { a: 'c', kind: 'edit' },
  { a: 't', kind: 'test' },
  { a: 'r', kind: 'done', end: true },
]
/** What the live line says after each step. */
export const THREAD_LIVE = ['Reading the diff against the payment rules…', 'The Coder is trimming the input…', 'The Tester is running checkout tests…', 'The Reviewer is checking the fix…']

/* 4 answer */
export const ANSWER_OPTIONS = [
  { v: 'Move to version 16', label: 'Yes, move to version 16', rec: true, note: "One package change. I'll rerun all 421 tests." },
  { v: 'Keep 13 and patch the three tests', label: 'Keep 13 and patch the tests', note: 'Faster today, but it breaks again on the next upgrade.' },
]

/* 5 review */
export type DiffLine = [n: number, kind: '' | '+' | '-', text: string]
export interface DiffFile {
  tab: string
  path: string
  lines: DiffLine[]
  note: string
}
export const DIFFS: DiffFile[] = [
  {
    tab: 'refunds.ts',
    path: 'src/webhooks/refunds.ts',
    lines: [
      [1, '', "import { verify } from '../payments/signature'"],
      [2, '', "import { markRefunded } from '../orders/status'"],
      [3, '+', ''],
      [4, '+', 'export async function onRefund(req: Request) {'],
      [5, '+', '  const event = await verify(req)'],
      [6, '+', "  if (event.type !== 'refund.settled') return ok()"],
      [7, '+', '  await markRefunded(event.orderId, event.amount)'],
      [8, '+', '  return ok()'],
      [9, '+', '}'],
    ],
    note: 'This retries 3 times. You may want the limit in settings rather than a constant.',
  },
  {
    tab: 'status.ts',
    path: 'src/orders/status.ts',
    lines: [
      [40, '', 'export async function markRefunded(id, amount) {'],
      [41, '-', "  await db.orders.update(id, { status: 'refund_pending' })"],
      [41, '+', '  const order = await db.orders.get(id)'],
      [42, '+', '  if (order.status === "refunded") return'],
      [43, '+', "  await db.orders.update(id, { status: 'refunded', refundedAmount: amount })"],
      [44, '', '}'],
    ],
    note: 'Returning early makes repeated webhooks safe. Good.',
  },
  {
    tab: 'refunds.test.ts',
    path: 'tests/webhooks/refunds.test.ts',
    lines: [
      [1, '+', "test('settles a refund once', async () => {"],
      [2, '+', '  await onRefund(signed(settled))'],
      [3, '+', '  await onRefund(signed(settled))'],
      [4, '+', "  expect(order.status).toBe('refunded')"],
      [5, '+', '  expect(events).toHaveLength(1)'],
      [6, '+', '})'],
    ],
    note: '',
  },
  {
    tab: '+11 more',
    path: '11 more files',
    lines: [
      [0, '', 'src/webhooks/index.ts         +12 −2'],
      [0, '', 'src/payments/signature.ts     +18 −4'],
      [0, '', 'docs/webhooks.md              +26 −0'],
      [0, '', '… 8 more'],
    ],
    note: '',
  },
]

/* 6 inbox */
export interface InboxItem {
  id: string
  icon: 'pol' | 'rev' | 'bud'
  title: string
  time: string
  /** [label, the toast it shows] for the main and the second action. */
  yes: [string, string]
  no: [string, string]
}
export const INBOX: InboxItem[] = [
  { id: 'deploy', icon: 'pol', title: 'Nikhil Rao wants to change deploy files', time: '6m', yes: ['Approve', "Approved. Nikhil's task is starting."], no: ['Decline', 'Declined. Nikhil will see why.'] },
  { id: 'review', icon: 'rev', title: 'Daniel Okafor asked for your review', time: '20m', yes: ['Review later', 'Added to your review queue for the office.'], no: ['Pass to Meera', 'Asked Meera to review instead.'] },
  { id: 'budget', icon: 'bud', title: 'Payments is at 80% of December hours', time: '3d', yes: ['Add 300 hours', 'Payments can use 300 more hours this month.'], no: ['Dismiss', "Alert dismissed. You'll hear again at 100%."] },
]

/* 7 settings */
export type NotifyKind = 'need' | 'review' | 'appr' | 'done'
export const NOTIFY: { k: NotifyKind; label: string; note?: string; on: boolean }[] = [
  { k: 'need', label: 'An agent needs me', note: 'Always, even in quiet hours', on: true },
  { k: 'review', label: 'A task is ready for review', on: true },
  { k: 'appr', label: 'Someone asks for approval', on: true },
  { k: 'done', label: 'A task finishes or merges', note: 'Usually best left in the inbox', on: false },
]
/** The order the preview picks from, and what each kind looks like. */
export const PREVIEW_ORDER: NotifyKind[] = ['need', 'appr', 'review', 'done']
export const PREVIEWS: Record<NotifyKind, [string, string]> = {
  need: ['The Coder needs you · Upgrade to React 19', 'Move dukaan-web to test library 16?'],
  appr: ['Nikhil Rao asks for approval', 'A task wants to change deploy/ in ride-share-server'],
  review: ['Ready for review · Add refund webhooks', 'billing-api · +312 −48 · 46 tests pass'],
  done: ['Merged · Faster search index', 'kirana-app · merged by Meera'],
}
