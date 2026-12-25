// The admin overview's sample content: the tasks running in each group's
// sandboxes, the tasks the live board starts next, what needs an admin and
// the recent audit events. Sample data until the server has workspaces.
import type { GroupId } from '@/app/org/data'

/** [title, repository, started by, minutes running] */
export type RunningTask = [string, string, string, number]
/** [title, repository, started by] */
export type ReadyTask = [string, string, string]

export const RUNNING: Record<GroupId, RunningTask[]> = {
  payments: [
    ['Retry failed UPI callbacks', 'billing-api', 'Ishaan Mehta', 23],
    ['Refund to the original method', 'billing-api', 'Fatima Zahra', 41],
    ['GST invoice PDF layout', 'billing-api', 'Kavya Reddy', 9],
    ['Split payments in the cart', 'kirana-app', 'Pooja Shah', 17],
  ],
  storefront: [
    ['Product page loading skeletons', 'dukaan-web', 'Lucía Fernández', 12],
    ['Move button tokens to the design system', 'design-system', 'Ritu Malhotra', 34],
    ['Sync wishlists across devices', 'dukaan-web', 'Simran Kaur', 6],
  ],
  platform: [
    ['Rate limit the trips API', 'ride-share-server', 'Wei Chen', 28],
    ['Postgres 17 upgrade plan', 'ride-share-server', 'Rahul Verma', 51],
    ['Trace IDs in every log line', 'ride-share-server', 'Amara Nwosu', 15],
  ],
  mobile: [
    ['Offline cart on Android', 'kirana-app', 'Samuel Mensah', 38],
    ['Hindi number formatting', 'kirana-app', 'Arjun Nair', 11],
    ['Push alerts for order updates', 'kirana-app', 'Vikram Singh', 19],
  ],
  data: [
    ['Backfill November orders', 'data-pipelines', 'Mei Lin', 44],
    ['Daily sales dashboard query', 'data-pipelines', 'Priya Raman', 7],
  ],
  security: [
    ['Rotate webhook signing secrets', 'billing-api', 'Aisha Bello', 26],
    ['Dependency audit for ride-share', 'ride-share-server', 'Zainab Yusuf', 32],
  ],
}

export const READY: Record<GroupId, ReadyTask[]> = {
  payments: [
    ['UPI QR on the receipt', 'kirana-app', 'Tara Joshi'],
    ['Invoice GST rounding', 'billing-api', 'Akashdeep'],
  ],
  storefront: [['Hindi language menu', 'kirana-app', 'Akashdeep']],
  platform: [
    ['Health checks for workers', 'ride-share-server', 'Kwame Asante'],
    ['Faster cold starts', 'ride-share-server', 'Omar Siddiqui'],
  ],
  mobile: [['Dark mode icons', 'kirana-app', 'Diego Alvarez']],
  data: [['Dedupe customer events', 'data-pipelines', 'Nadia Haddad']],
  security: [
    ['Pin GitHub Actions to SHAs', 'billing-api', 'Adaeze Obi'],
    ['Secret scanning in CI', 'ride-share-server', 'Jonas Berg'],
  ],
}

/** The tasks the live board starts, in turn: [group, title, repository, started by] */
export const NEXT: [GroupId, string, string, string][] = [
  ['payments', 'Card tokenisation tests', 'billing-api', 'Leila Karimi'],
  ['storefront', 'Accessible cart drawer', 'dukaan-web', 'Elif Demir'],
  ['mobile', 'Faster app start on Android', 'kirana-app', 'Felix Wagner'],
  ['platform', 'Retry budget for workers', 'ride-share-server', 'Kwame Asante'],
  ['data', 'Partition the orders table', 'data-pipelines', 'Marco Bianchi'],
  ['security', 'Lock down CORS on billing-api', 'billing-api', 'Sofia Petrova'],
  ['payments', 'Wallet top-up limits', 'billing-api', 'Ananya Gupta'],
]

/** A piece of an event's sentence: plain text, a bold name, or a code name. */
export type Bit = string | { b: string } | { code: string }

export interface AuditEvent {
  /** A person's name, or "SCIM" / "SSO" for Okta's own actions. */
  who: string
  what: Bit[]
  kind: string
  t: string
  /** Draw the avatar in the default colour (the design does for the first event). */
  plain?: boolean
}

export const EVENTS: AuditEvent[] = [
  { who: 'Meera Iyer', what: ['changed ', { b: 'Rohan Das' }, ' from Member to Admin'], kind: 'Members', t: '12m' },
  { who: 'SCIM', what: ['created ', { b: 'Neha Kapoor' }, ' through SCIM and added them to Payments'], kind: 'Provisioning', t: '38m' },
  {
    who: 'Wei Chen',
    what: ['opened pull request ', { b: '#482' }, ' in ', { code: 'ride-share-server' }, ' from “Rate limit the trips API”'],
    kind: 'Pull requests',
    t: '1h',
  },
  { who: 'Akashdeep', what: ['turned on ', { b: 'Require a human approval' }, ' for ', { code: 'billing-api' }], kind: 'Policies', t: '3h' },
  {
    who: 'Aisha Bello',
    what: ['added ', { code: 'api.razorpay.example' }, ' to the network allowlist of ', { code: 'billing-api' }, ' setup'],
    kind: 'Environments',
    t: '5h',
  },
  {
    who: 'SSO',
    what: ['blocked a GitHub sign-in for ', { b: 'tomas.n@kirana.example' }, ': company sign-in is required for Platform'],
    kind: 'Sign-in',
    t: '6h',
  },
]

/** The one event a brand-new workspace has. */
export const FIRST_EVENT: AuditEvent = { who: 'Akashdeep', what: ['created the workspace ', { b: 'Kirana Labs' }], kind: 'Workspace', t: 'now', plain: true }

/** The invites shown in "Needs you": [email, where, expires soon] */
export const NEED_INVITES: [string, string, boolean][] = [
  ['ravi.k@kirana.example', 'Payments · 2 days', false],
  ['j.morales@kirana.example', 'Storefront · 5 days', false],
  ['dev.patel@contractor.example', 'Expires tomorrow', true],
]

/** The Manage cards at the bottom. */
export const LINKS: { to: string; title: string; text: string; status: string; warn?: boolean; icon: 'members' | 'sso' | 'policies' | 'audit' | 'billing' }[] = [
  { to: '/admin/members', title: 'Members', text: 'People, groups, roles and invites.', status: '48 people · 6 groups', icon: 'members' },
  { to: '/admin/sso', title: 'Single sign-on', text: 'Domain, Okta, SCIM and enforcement.', status: 'Okta · SCIM synced 4m ago', icon: 'sso' },
  { to: '/admin/policies', title: 'Policies', text: 'What agents may touch, per repository.', status: '14 rules · 2 warnings', warn: true, icon: 'policies' },
  { to: '/admin/audit', title: 'Audit log', text: 'Every action, by people and agents.', status: '1,284 events · kept 1 year', icon: 'audit' },
  { to: '/admin/billing', title: 'Billing', text: 'Seats, team budgets and invoices.', status: '$1,920 due Jan 1', icon: 'billing' },
]
