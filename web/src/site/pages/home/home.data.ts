/** Content for the home page. Text in backticks renders as inline code. */

export type Step = 'Read' | 'Write' | 'Test' | 'Check'

/** Each step's colour in the live trace. */
export const STEP_COLOR: Record<Step, string> = {
  Read: '#ffd0b5',
  Write: '#c9d6ff',
  Test: '#ffc7da',
  Check: '#d2f0e4',
}

/** The work as the agent does it, one line at a time, in the hero window. */
export const TRACE: readonly (readonly [Step, string])[] = [
  ['Read', 'Three parts to this: `upi.ts`, checkout order, tests.'],
  ['Write', 'Added `upi.ts`. A VPA looks like name@bank, validating that.'],
  ['Test', 'Writing cases for India, the US and returning users.'],
  ['Write', 'Checkout now sorts methods by shipping country.'],
  ['Test', '1 failed: an empty country hides UPI.'],
  ['Write', 'Fixed. Empty country falls back to cards first.'],
  ['Test', '48 passed, 0 failed.'],
  ['Check', 'Read all 9 files again. Renamed one function.'],
  ['Check', 'Done. Ready for your review.'],
]

export type SideTask = { title: string; spin?: string; time?: string; live?: boolean }

export const RUNNING: readonly SideTask[] = [
  { title: 'Add UPI payments', live: true },
  { title: 'Fix flaky login test', spin: '#7a8cff', time: '4m' },
  { title: 'Upgrade to React 19', spin: '#ff5c8a', time: '21m' },
]

export const READY: readonly string[] = ['Hindi language menu', 'Invoice GST rounding', 'Faster search index']

export const STACK: readonly string[] = ['TypeScript', 'Python', 'Rust', 'Go', 'Swift', 'Kotlin', 'Java', 'Ruby']

export type StepCard = { color: string; name: string; doing: string; state: 'done' | 'working' | 'next' }

export const STEP_CARDS: readonly StepCard[] = [
  { color: '#ffd0b5', name: 'Read', doing: 'Read 23 files and made a plan', state: 'done' },
  { color: '#c9d6ff', name: 'Write', doing: 'Adding the VPA field and validation', state: 'working' },
  { color: '#ffc7da', name: 'Test', doing: '14 new tests, 2 edge cases to cover', state: 'next' },
  { color: '#d2f0e4', name: 'Check', doing: 'Reads the whole change again', state: 'next' },
]

export type PhoneTask = { title: string; spin?: string; small: string; done?: boolean }

export const PHONE_TASKS: readonly PhoneTask[] = [
  { title: 'Upgrade to React 19', spin: '', small: '21m' },
  { title: 'Fix flaky login test', spin: '#7a8cff', small: '4m' },
  { title: 'Add UPI payments', small: 'done', done: true },
  { title: 'Hindi language menu', small: 'done', done: true },
  { title: 'Invoice GST rounding', small: 'done', done: true },
]

export type CodeLine = { n: string; text: string; kind?: 'a' | 'd' }

export const CODE_BEFORE: readonly CodeLine[] = [
  { n: '41', text: 'export function PaymentMethods({ country }) {' },
  { n: '42', text: '-  const methods = [card, netbanking]', kind: 'd' },
  { n: '42', text: "+  const methods = country === 'IN'", kind: 'a' },
  { n: '43', text: '+    ? [upi, card, netbanking]', kind: 'a' },
  { n: '44', text: '+    : [card, netbanking, upi]', kind: 'a' },
]

export const CODE_AFTER: readonly CodeLine[] = [
  { n: '45', text: '   return <MethodList methods={methods} />' },
  { n: '46', text: ' }' },
]
