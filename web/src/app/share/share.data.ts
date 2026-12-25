// Sample content of a shared task (design: share.html), until the server
// can share a task. Names and the pull request agree with the board's
// "Add UPI payments at checkout" card.

/** Who acts in a step: an agent (P C T R) or the person who asked (U). */
export type Actor = 'P' | 'C' | 'T' | 'R' | 'U'

export const ACTOR: Record<Actor, { name: string; cls: string }> = {
  P: { name: 'Planner', cls: 'p1' },
  C: { name: 'Coder', cls: 'p2' },
  T: { name: 'Tester', cls: 'p3' },
  R: { name: 'Reviewer', cls: 'p4' },
  U: { name: 'Akashdeep', cls: 'u' },
}

/** A piece of text: plain, inline code, or a coloured run in a terminal ('p' passed, 'f' failed). */
export type Run = string | { code: string } | { p: string } | { f: string }

export type Step = {
  /** Seconds from the request. */
  t: number
  a: Actor
  /** The chapter name under the replay. */
  ch: string
  h: string
  p: Run[]
  /** Terminal lines, if the step shows one. */
  term?: Run[][]
}

// The story of the task, in seconds from the request.
export const STEPS: Step[] = [
  { t: 0, a: 'U', ch: 'Request', h: 'asked the team', p: ['Add UPI as a payment option at checkout. Show it first for customers in India, keep cards first everywhere else.'] },
  {
    t: 6, a: 'P', ch: 'Plan', h: 'read 23 files and split the work',
    p: ['The country is already on the session from the shipping step, so method order can follow it instead of the visitor’s IP. Three parts: checkout UI, the order API, and country edge cases.'],
    term: [
      [{ p: '✓' }, ' Order methods by shipping country'],
      [{ p: '✓' }, ' Add a UPI field with UPI ID validation'],
      [{ p: '✓' }, ' Accept UPI in the order API'],
      [{ p: '✓' }, ' Tests for India, the US and returning customers'],
    ],
  },
  {
    t: 100, a: 'C', ch: 'Build', h: 'made the change in a private sandbox',
    p: ['Added UPI with UPI ID validation in ', { code: 'upi.ts' }, ', ordered methods by shipping country, and moved the order API to a provider table instead of an if-chain.'],
  },
  {
    t: 430, a: 'T', ch: 'Break it', h: 'tried six ways to break it, and one worked',
    p: ['With no shipping country, customers in India lost UPI completely. That happens when someone skips the address step.'],
    term: [
      [{ p: '✓' }, ' India, address filled          UPI first'],
      [{ p: '✓' }, ' US customer                    cards first'],
      [{ p: '✓' }, ' Returning customer, saved card  card first'],
      [{ f: '✗' }, ' India, no shipping country     UPI missing'],
    ],
  },
  { t: 570, a: 'C', ch: 'Fix', h: 'fixed what the Tester found', p: ['An empty shipping country now falls back to the billing country. The case that broke is pinned by a new test, so it can’t come back quietly.'] },
  { t: 645, a: 'T', ch: 'Tests', h: 'ran the whole suite', p: ['Every test passes, including the six break attempts.'], term: [[{ p: 'Tests  212 passed' }, ' (212) · Duration 36.2s']] },
  { t: 740, a: 'R', ch: 'Review', h: 'read every line of all 9 files', p: ['One note fixed by the Coder: the UPI ID pattern accepted a leading dot. One note left for a person: whether to show UPI to business accounts.'] },
  { t: 832, a: 'U', ch: 'Pull request', h: 'opened pull request #251', p: ['Reviewed the changes and opened the pull request on kirana-app. Meera Iyer is asked to review.'] },
]
export const END = 832

/** The step on screen at a replay position. */
export function stepAt(t: number) {
  let k = 0
  STEPS.forEach((s, i) => {
    if (s.t <= t) k = i
  })
  return k
}

/** The wall clock at a replay position (the task started at 12:02). */
export const clock = (s: number) => `${String(12 + Math.floor((2 * 60 + s) / 3600)).padStart(2, '0')}:${String(Math.floor((2 * 60 + s) / 60) % 60).padStart(2, '0')}`

/** A diff line: [line number, ' ' | '+' | '-', text], or a reviewer's note on the line above. */
export type DiffLine = { n: number; k: ' ' | '+' | '-'; text: string } | { note: Actor; text: string }
export type ChangedFile = { name: string; add: number; del: number; lines: DiffLine[] | null }

const L = (n: number, k: ' ' | '+' | '-', text: string): DiffLine => ({ n, k, text })

export const FILES: ChangedFile[] = [
  {
    name: 'src/checkout/PaymentMethods.tsx', add: 118, del: 22,
    lines: [
      L(40, ' ', 'export function PaymentMethods({ country }) {'),
      L(41, '-', '  const methods = [card, netbanking]'),
      L(41, '+', "  const inIndia = country === 'IN'"),
      L(42, '+', '  const methods = inIndia'),
      L(43, '+', '    ? [upi, card, netbanking]'),
      L(44, '+', '    : [card, netbanking, upi]'),
      { note: 'R', text: 'Looks right. Saved cards still show first for returning customers outside India.' },
      L(45, ' ', ''),
      L(46, ' ', '  return <MethodList key={country} methods={methods} />'),
    ],
  },
  {
    name: 'src/checkout/upi.ts', add: 96, del: 0,
    lines: [
      L(1, '+', 'const UPI_ID = /^[a-z0-9][a-z0-9._-]{1,255}@[a-z]{2,64}$/i'),
      L(2, '+', ''),
      L(3, '+', 'export function isUpiId(value: string) {'),
      L(4, '+', '  return UPI_ID.test(value.trim())'),
      L(5, '+', '}'),
      { note: 'C', text: 'Fixed after review: the first character can no longer be a dot.' },
    ],
  },
  { name: 'src/session/country.ts', add: 12, del: 28, lines: null },
  { name: 'api/orders/create.ts', add: 41, del: 17, lines: null },
  { name: 'tests/checkout/methods.test.ts', add: 88, del: 0, lines: null },
  { name: '+4 more files', add: 57, del: 21, lines: null },
]

/** The test log behind "Show test log". */
export const TEST_LOG: Run[][] = [
  ['> kirana-app@2.4.0 test'],
  ['> vitest run checkout'],
  [''],
  [' ', { p: '✓' }, ' tests/checkout/methods.test.ts (14)'],
  [' ', { p: '✓' }, ' tests/checkout/summary.test.ts (31)'],
  [' ', { p: '✓' }, ' tests/orders/create.test.ts (22)'],
  [' …'],
  [' ', { p: 'Tests  212 passed (212)' }],
  [' Duration  36.2s'],
]

/** How the link is shared (sample: shared by Akashdeep on Dec 24 for 7 days). */
export const LINK = {
  by: 'Akashdeep',
  on: 'Dec 24',
  workspace: 'Kirana Labs',
  repo: 'kirana-app',
  title: 'Add UPI payments at checkout',
  expiries: [
    [1, 'In 1 day'],
    [6, 'In 7 days'],
    [29, 'In 30 days'],
  ] as const,
  days: 6,
  /** The account shown on the "not in the workspace" state. */
  outsider: 'sam@northwind.example',
}
