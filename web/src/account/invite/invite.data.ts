// Sample data for the invite screen (design: invite.html): who invited whom,
// to which group, and what that group's agents can reach. Repository names
// come from the shared workspace data. The live page builds the same shape
// (InviteView) from the server's invite.
import { G, WORKSPACE, type Repo } from '@/app/org/data'

export const INVITE = {
  email: 'neha.k@kirana.example',
  first: 'Neha',
  from: 'Meera Iyer',
  fromFirst: 'Meera',
  fromRole: 'Admin',
  when: '2 days ago',
  role: 'Member',
  group: G.payments,
  expires: 'December 30',
  workspace: WORKSPACE.name,
}

/** The expired invite, for someone else, from the owner. */
export const EXPIRED = { email: 'lena.h@kirana.example', from: 'Akashdeep', when: 'Dec 12', ended: 'December 19' }
/** The personal account someone is signed in with when the invite is for their work address. */
export const PERSONAL_EMAIL = 'neha.kapoor@mail.example'

export interface RepoAccess {
  n: Repo | string
  /** Reachable through Payments. */
  on: boolean
  /** What it is (reachable) or the groups it belongs to (not). */
  d: string
}

export const REPO_ACCESS: RepoAccess[] = [
  { n: 'billing-api', on: true, d: 'Invoices, refunds and UPI webhooks' },
  { n: 'kirana-app', on: true, d: 'The Android and iPhone app' },
  { n: 'dukaan-web', on: false, d: 'Storefront' },
  { n: 'ride-share-server', on: false, d: 'Platform' },
  { n: 'design-system', on: false, d: 'Storefront and Mobile' },
  { n: 'data-pipelines', on: false, d: 'Data' },
]

export const CAN = ['Read the code and its history', 'Run the tests and the app in a sealed sandbox', 'Write a change and draft a pull request', 'Ask you when the plan is unclear']
export const CANT = ['Push to any branch, ever', 'Reach the internet from the sandbox', 'See secrets you didn\u2019t add to the environment', 'Open repositories outside Payments']

/** The four agents' colours as they light up on joining. */
export const CREW_LIT = [
  { background: '#ffe3d6', color: '#c2552e' },
  { background: '#dfe6ff', color: '#3a54c9' },
  { background: '#ffdeea', color: '#c23b6c' },
  { background: '#e2f3e8', color: '#2d8a52' },
]

/** Everything the invite screens show, sample or live. */
export interface InviteView {
  invite: {
    email: string
    first: string
    from: string
    fromFirst: string
    fromRole: string
    when: string
    role: string
    group: { n: string; lead: string; c: string }
    expires: string
    workspace: string
    /** The group's repositories, as the lead line names them. */
    repos: string[]
  }
  expired: { email: string; from: string; fromRole: string; when: string; ended: string; workspace: string }
  /** The address someone is signed in with when it isn't the invited one. */
  personalEmail: string
  access: { workspace: string; tag: string; group: string; repos: RepoAccess[] }
  /** Company sign-in, when the workspace has it on. */
  sso: { slug: string; name: string; requiredFrom: string | null; domainVerified: boolean; domain: string; githubOpen: boolean } | null
  /** Why the last company sign-in from this invite stopped. */
  ssoError: { why: string; ref: string; at: string } | null
}

export const SAMPLE_VIEW: InviteView = {
  invite: { ...INVITE, group: { n: INVITE.group.n, lead: INVITE.group.lead, c: INVITE.group.c }, repos: ['billing-api', 'kirana-app'] },
  expired: { ...EXPIRED, fromRole: 'Owner', workspace: WORKSPACE.name },
  personalEmail: PERSONAL_EMAIL,
  access: { workspace: WORKSPACE.name, tag: 'Team · 48 members', group: 'Payments', repos: REPO_ACCESS },
  sso: { slug: 'kirana-labs', name: 'Okta', requiredFrom: 'January 6', domainVerified: true, domain: 'kirana.example', githubOpen: true },
  ssoError: { why: 'User is not assigned to this application.', ref: 'sso-403-7f2a', at: 'Dec 25, 10:42' },
}
