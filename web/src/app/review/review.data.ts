// Sample data for the review screen, kept in one place. /review/sample shows
// all of it, exactly as designed, and nothing there is sent anywhere. Real
// tasks never show any of it: they use the task's own messages and diff.
import type { Who } from './model'

// The design's diff source, verbatim.
const SAMPLE_DIFF = "=== api/orders/create.ts | 41 | 17 |\n@@ 1 1 | imports\n import { parse, error } from '../http'\n-import { card } from '../payments/card'\n+import { providers } from '../payments/providers'\n+import { validateVpa } from '../../src/checkout/upi'\n import { OrderInput } from './schema'\n@@ 12 13 | export async function createOrder(req: Request)\n   const body = await parse(req, OrderInput)\n-  if (body.method !== 'card' && body.method !== 'netbanking') {\n-    return error(400, 'Unsupported payment method')\n-  }\n+  const provider = providers[body.method]\n+  if (!provider) return error(400, 'Unsupported payment method')\n+\n+  if (body.method === 'upi') {\n+    const problem = validateVpa(body.vpa ?? '')\n+    if (problem) return error(422, problem)\n+  }\n\n-  const charge = await card.charge(body)\n+  const charge = await provider.charge(body)\n   const order = await db.orders.insert({\n     ...body,\n+    vpa: body.method === 'upi' ? body.vpa : null,\n+    upiRef: charge.reference ?? null,\n     status: charge.ok ? 'paid' : 'failed',\n   })\n=== api/orders/get.ts | 3 | 0 |\n@@ 8 8 | export async function getOrder(id: string)\n   return {\n     id: order.id,\n     status: order.status,\n+    method: order.method,\n+    vpa: order.vpa,\n+    upiRef: order.upiRef,\n   }\n=== api/orders/schema.ts | 16 | 8 |\n@@ 1 1 | imports\n import { z } from 'zod'\n\n-export const Method = z.enum(['card', 'netbanking'])\n+export const Method = z.enum(['card', 'netbanking', 'upi'])\n\n export const OrderInput = z.object({\n   items: z.array(Item).min(1),\n   method: Method,\n+  vpa: z.string().max(320).optional(),\n })\n=== src/checkout/PaymentMethods.tsx | 118 | 22 |\n@@ 1 1 | imports\n import { MethodList } from './MethodList'\n import { card, netbanking } from './methods'\n+import { upi } from './upi'\n+import { track } from '../analytics'\n\n type Props = { country: string | null; billingCountry?: string }\n@@ 38 40 | export function PaymentMethods\n-export function PaymentMethods({ country }: Props) {\n-  const methods = [card, netbanking]\n+export function PaymentMethods({ country, billingCountry }: Props) {\n+  // Shipping country wins; billing covers a skipped address step\n+  const where = country ?? billingCountry ?? null\n+  const inIndia = where === 'IN'\n+  const methods = inIndia\n+    ? [upi, card, netbanking]\n+    : [card, netbanking, upi]\n\n   return (\n     <MethodList\n+      key={where ?? 'none'}\n       methods={methods}\n-      onSelect={setMethod}\n+      onSelect={(m) => { setMethod(m); track('method', m.id) }}\n     />\n   )\n }\n=== src/checkout/Summary.tsx | 24 | 11 |\n@@ 20 20 | export function Summary({ order }: { order: Order })\n     <Row label=\"Subtotal\">{money(order.subtotal)}</Row>\n     <Row label=\"Delivery\">{money(order.delivery)}</Row>\n-    <Row label=\"Paid with\">{order.cardBrand} \u00b7\u00b7\u00b7\u00b7 {order.last4}</Row>\n+    <Row label=\"Paid with\">{paidWith(order)}</Row>\n   </Card>\n@@ 41 41 | helpers\n+\n+function paidWith(order: Order) {\n+  if (order.method === 'upi') return `UPI \u00b7 ${order.vpa}`\n+  return `${order.cardBrand} \u00b7\u00b7\u00b7\u00b7 ${order.last4}`\n+}\n=== src/checkout/upi.ts | 96 | 0 | new\n@@ 0 1 | new file\n+// A UPI ID (virtual payment address) looks like handle@bank\n+const VPA = /^[a-z0-9.\\-_]{2,256}@[a-z]{2,64}$/i\n+\n+export const upi = {\n+  id: 'upi',\n+  label: 'UPI',\n+  hint: 'Pay from any UPI app',\n+  fields: [{ name: 'vpa', label: 'UPI ID', placeholder: 'name@bank' }],\n+}\n+\n+export function validateVpa(input: string): string | null {\n+  const vpa = input.trim().toLowerCase()\n+  if (!vpa) return 'Enter your UPI ID'\n+  if (!vpa.includes('@')) return 'A UPI ID looks like name@bank'\n+  if (!VPA.test(vpa)) return 'Check your UPI ID and try again'\n+  return null\n+}\n=== src/order/Success.tsx | 14 | 2 |\n@@ 30 30 | export function Success({ order }: { order: Order })\n       <h1>Thank you, your order is placed</h1>\n       <Row label=\"Order\">{order.id}</Row>\n-      <Row label=\"Paid with\">{order.cardBrand}</Row>\n+      <Row label=\"Paid with\">{paidWith(order)}</Row>\n+      {order.upiRef && (\n+        <Row label=\"UPI reference\" hint=\"Match this in your UPI app\">\n+          {order.upiRef}\n+        </Row>\n+      )}\n=== src/session/country.ts | 12 | 28 |\n@@ 1 1 | imports\n-import { lookupIp } from './geoip'\n+import type { Session } from './types'\n\n-export async function countryFor(req: Request): Promise<string | null> {\n-  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]\n-  if (!ip) return null\n-  const geo = await lookupIp(ip)\n-  return geo?.country ?? null\n-}\n+// The country comes from the checkout session, not the visitor's IP\n+export function countryFor(session: Session): string | null {\n+  return session.shipping?.country ?? session.billing?.country ?? null\n+}\n=== tests/checkout/methods.test.ts | 88 | 0 | new\n@@ 0 1 | new file\n+describe('payment method order', () => {\n+  it('shows UPI first when shipping to India', () => {\n+    render(<PaymentMethods country=\"IN\" />)\n+    expect(firstMethod()).toBe('UPI')\n+  })\n+\n+  it('keeps cards first for the US', () => {\n+    render(<PaymentMethods country=\"US\" />)\n+    expect(firstMethod()).toBe('Card')\n+  })\n+\n+  it('falls back to the billing country', () => {\n+    render(<PaymentMethods country={null} billingCountry=\"IN\" />)\n+    expect(firstMethod()).toBe('UPI')\n+  })\n+\n+  it('rejects a UPI ID without @', () => {\n+    expect(validateVpa('akash.bank')).toMatch(/name@bank/)\n+  })\n+})"

export { SAMPLE_ID } from './queries'

export interface Agent {
  who: Who
  name: string
  /** Avatar colour class in review.module.css. */
  cls: 'p1' | 'p2' | 'p3' | 'p4' | 'pu' | 'mk'
}

export const AGENTS: Record<Who, Agent> = {
  P: { who: 'P', name: 'Planner', cls: 'p1' },
  C: { who: 'C', name: 'Coder', cls: 'p2' },
  T: { who: 'T', name: 'Tester', cls: 'p3' },
  R: { who: 'R', name: 'Reviewer', cls: 'p4' },
  A: { who: 'A', name: 'You', cls: 'pu' },
  G: { who: 'G', name: 'Agent', cls: 'mk' },
}

export const TEAM: Who[] = ['P', 'C', 'T', 'R']

export interface RelayEntry {
  who: Who
  time: string
  /** Inline `code` is drawn as code. */
  text: string
}

export interface Attention {
  key: 'upi' | '422' | 'geo'
  text: string
  where: string
  go: string
}

export interface Check {
  label: string
  detail: string
  ok: boolean
}

/** [file, tests, time] */
export type Suite = [name: string, count: number, time: string]

export interface BrokenAttempt {
  title: string
  text: string
}

export const sample = {
  title: 'Add UPI payments at checkout',
  repo: 'akash/kirana-app',
  branch: 'lc/upi-checkout',
  worked: '13m 52s',
  lead: 'Customers shipping to India now see UPI first, with a checked UPI ID. Everyone else keeps cards first. Here is what the team did, what they tried to break, and the two things the Reviewer wants you to look at.',
  tests: 212,
  breakAttempts: 6,
  relay: [
    { who: 'P', time: '12:02', text: "Read 23 files in `src/checkout` and the order API. Checkout picked methods from a fixed list, and the country was already on the session from the shipping step, so I ordered methods by that instead of the visitor's IP. Split the work three ways: checkout UI, order API, and country edge cases." },
    { who: 'C', time: '12:09', text: 'Added UPI with UPI ID validation in `upi.ts`, ordered methods by shipping country, and moved the order API to a provider table instead of an if-chain. Removed the IP lookup in `country.ts`, which nothing else used. The success page now shows the UPI reference.' },
    { who: 'T', time: '12:13', text: 'Tried six ways to break it. One worked: with no shipping country, Indian customers lost UPI. It now falls back to the billing country, and every attempt is pinned by a test.' },
    { who: 'R', time: '12:15', text: 'Read every line of all 9 files. Two notes are left for you below. Otherwise this is ready to open.' },
  ] satisfies RelayEntry[],
  attention: [
    { key: 'upi', text: 'The UPI ID pattern accepts a leading dot, like `.name@bank`, which UPI apps reject.', where: 'src/checkout/upi.ts · line 2', go: 'Open note ↓' },
    { key: '422', text: 'A bad UPI ID now returns 422. The mobile app shows a generic error for that status.', where: 'api/orders/create.ts · line 20', go: 'Open note ↓' },
    { key: 'geo', text: 'The IP country lookup is removed, so checkout no longer calls the geo service.', where: 'src/session/country.ts · for your information', go: 'See change ↓' },
  ] satisfies Attention[],
  checks: (tests: number): Check[] => [
    { label: 'Type check', detail: '4.1s', ok: true },
    { label: 'Lint', detail: '2.8s', ok: true },
    { label: 'Unit tests', detail: `${tests}/${tests} · 36.${tests === 212 ? 2 : 9}s`, ok: true },
    { label: 'Build', detail: '21.7s', ok: true },
    { label: 'Changed lines covered', detail: '94%', ok: true },
  ],
  suites: [
    ['methods.test.ts', 14, '0.9s'],
    ['summary.test.ts', 31, '3.1s'],
    ['orders.test.ts', 22, '4.6s'],
    ['cart.test.ts', 38, '6.2s'],
    ['address.test.ts', 27, '5.0s'],
    ['auth.test.ts', 19, '7.4s'],
    ['search.test.ts', 25, '4.8s'],
    ['menu.test.ts', 36, '4.2s'],
  ] satisfies Suite[],
  /** Squares the Tester broke first: suite name → [index, test name]. */
  broke: {
    'methods.test.ts': [
      [2, 'falls back to the billing country'],
      [5, 'trims spaces around a UPI ID'],
      [7, 'compares UPI IDs in lower case'],
      [11, 'resets the list when the country changes'],
    ],
    'orders.test.ts': [
      [3, 'returns 422 for UPI with no ID'],
      [9, 'keeps a saved card first for a US customer'],
    ],
  } as Record<string, [number, string][]>,
  brokenList: [
    { title: 'No shipping country.', text: 'UPI vanished for Indian customers who skipped the address step. Fixed with a billing-country fallback.' },
    { title: 'Spaces around the UPI ID.', text: 'Trimmed before checking.' },
    { title: 'Capital letters.', text: 'UPI IDs are compared in lower case.' },
    { title: 'API called with UPI but no ID.', text: 'The server rejects it with 422.' },
    { title: 'Returning US customer with a saved card.', text: 'The card still shows first.' },
    { title: 'Country changed mid-checkout.', text: 'The method list resets instead of keeping the old order.' },
  ] satisfies BrokenAttempt[],
  bases: ['main', 'dev', 'release/2.4'],
  reviewers: [
    { login: 'meera-iyer', initial: 'M', cls: 'g2', on: true },
    { login: 'rohan-d', initial: 'R', cls: 'g3', on: false },
    { login: 'sara-l', initial: 'S', cls: '', on: false },
  ],
  prNumber: 248,
  /** The commit the Coder pushes when asked to fix the UPI pattern. */
  fixCommit: '4e1c0a7',
  fixedPattern: String.raw`const VPA = /^[a-z0-9][a-z0-9.\-_]{1,255}@[a-z]{2,64}$/i`,
  newTest: [
    '',
    "  it('rejects a UPI ID that starts with a dot', () => {",
    "    expect(validateVpa('.akash@bank')).toBe('Check your UPI ID and try again')",
    '  })',
  ],
  newTestName: 'rejects a UPI ID that starts with a dot',
  description: (tests: number, name: string) => `## What
Adds UPI as a payment method at checkout. Customers shipping to India see UPI first; everyone else keeps cards first.

## Why
Customers in India could only pay by card or net banking.

## How
- Methods are ordered by the shipping country, with the billing country as a fallback
- New \`upi.ts\` checks the UPI ID in the browser, and the order API checks it again
- The order API looks up providers from a table and stores \`vpa\` and \`upiRef\`
- The success page shows the UPI reference
- Removed the IP country lookup, so checkout no longer calls the geo service

## Tests
- ${tests} tests pass, ${tests === 212 ? 14 : 15} of them new for method order and UPI IDs
- Type check, lint and build pass

Planned, written, tested and reviewed by ${name} agents.`,
  diff: SAMPLE_DIFF,
}

/** Notes the agents left on the sample diff, found by a piece of each line. */
export const sampleNotes: {
  path: string
  needle: string
  state: 'open' | 'info'
  key?: 'upi' | '422'
  msgs: { who: Who; time: string; text: string }[]
  actions?: { act: 'askfix' | 'resolve'; label: string; primary?: boolean }[]
}[] = [
  { path: 'src/checkout/PaymentMethods.tsx', needle: 'const inIndia', state: 'info', msgs: [{ who: 'R', time: '12:15', text: 'Looks right. I checked that saved cards still show first for returning customers outside India.' }] },
  {
    path: 'src/checkout/upi.ts',
    needle: 'const VPA',
    state: 'open',
    key: 'upi',
    msgs: [{ who: 'R', time: '12:15', text: 'This pattern also accepts a UPI ID that starts with a dot, like `.name@bank`, which UPI apps reject. Worth requiring a letter or digit first.' }],
    actions: [
      { act: 'askfix', label: 'Ask the Coder to fix this', primary: true },
      { act: 'resolve', label: 'Resolve' },
    ],
  },
  {
    path: 'api/orders/create.ts',
    needle: 'error(422',
    state: 'open',
    key: '422',
    msgs: [{ who: 'R', time: '12:15', text: 'Good that the server checks the UPI ID again. Note that the mobile app shows a generic "Something went wrong" for a 422, so its users will not see this message yet. A follow-up issue may be enough.' }],
    actions: [{ act: 'resolve', label: 'Resolve' }],
  },
  { path: 'tests/checkout/methods.test.ts', needle: 'falls back to the billing', state: 'info', msgs: [{ who: 'T', time: '12:13', text: 'I broke this on purpose first: with no shipping country, UPI disappeared for Indian customers. This test pins the fix.' }] },
]

/** Where each "Worth your attention" item jumps to. */
export const attentionTargets: Record<Attention['key'], { path: string; needle: string }> = {
  upi: { path: 'src/checkout/upi.ts', needle: 'const VPA' },
  '422': { path: 'api/orders/create.ts', needle: 'error(422' },
  geo: { path: 'src/session/country.ts', needle: 'lookupIp } from' },
}

/** What the base branch picker says about merging into each sample branch. */
export const sampleMerge: Record<string, { ok: boolean; text: string }> = {
  main: { ok: true, text: 'Able to merge. No conflicts with main.' },
  dev: { ok: true, text: 'Able to merge. dev is 6 commits ahead of main, and none of them touch these files.' },
  'release/2.4': { ok: false, text: '1 file conflicts with release/2.4:' },
}

