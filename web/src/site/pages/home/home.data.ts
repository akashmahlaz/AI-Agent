/** Content for the home page. Text in backticks renders as inline code. */

export type Agent = 'planner' | 'coder' | 'tester' | 'reviewer'

/** Each agent's avatar colour in the live team feed. */
export const AGENT_COLOR: Record<Agent, string> = {
  planner: '#ffd0b5',
  coder: '#c9d6ff',
  tester: '#ffc7da',
  reviewer: '#d2f0e4',
}

/** The conversation the team plays out, one line at a time, in the hero window. */
export const TEAM_SCRIPT: readonly (readonly [Agent, string])[] = [
  ['planner', 'Split this into 3 parts: `upi.ts`, checkout order, tests.'],
  ['coder', 'Taking `upi.ts`. VPA looks like name@bank, validating that.'],
  ['tester', 'Writing cases for India, the US and returning users.'],
  ['coder', 'Checkout now sorts methods by shipping country.'],
  ['tester', 'Found one: an empty country hid UPI. Sent it back.'],
  ['coder', 'Fixed. Empty country falls back to cards first.'],
  ['tester', '48 passed, 0 failed.'],
  ['reviewer', 'Read all 9 files. One rename suggested, otherwise ready.'],
  ['planner', 'Done. Ready for your review.'],
]

export type SideTask = { title: string; spin?: string; time?: string; live?: boolean }

export const RUNNING: readonly SideTask[] = [
  { title: 'Add UPI payments', live: true },
  { title: 'Fix flaky login test', spin: '#7a8cff', time: '4m' },
  { title: 'Upgrade to React 19', spin: '#ff5c8a', time: '21m' },
]

export const READY: readonly string[] = ['Hindi language menu', 'Invoice GST rounding', 'Faster search index']

export const STACK: readonly string[] = ['TypeScript', 'Python', 'Rust', 'Go', 'Swift', 'Kotlin', 'Java', 'Ruby']

export type TeamCard = { letter: string; color: string; name: string; doing: string; state: 'done' | 'working' | 'queued' }

export const TEAM_CARDS: readonly TeamCard[] = [
  { letter: 'P', color: '#ffd0b5', name: 'Planner', doing: 'Split UPI work into 3 parts', state: 'done' },
  { letter: 'C', color: '#c9d6ff', name: 'Coder', doing: 'Writing the VPA field and validation', state: 'working' },
  { letter: 'T', color: '#ffc7da', name: 'Tester', doing: '14 new tests, 2 edge cases found', state: 'working' },
  { letter: 'R', color: '#d2f0e4', name: 'Reviewer', doing: 'Waiting for the first draft', state: 'queued' },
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
