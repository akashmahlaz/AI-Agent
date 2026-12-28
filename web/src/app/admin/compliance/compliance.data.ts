// The compliance page's sample content (design: compliance.html): deletion
// requests with their clocks, legal holds, how long each kind of data lives,
// what an export can include and the reports. compliance.api.ts fills the
// lists below with the live workspace's own while the live state shows.
import { MEMBERS } from '@/app/org/data'

/** "Today" on the sample page. */
export const TODAY = new Date(2026, 11, 25)

export const fmtDay = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
export const addDays = (d: Date, n: number) => {
  const x = new Date(d)
  x.setDate(x.getDate() + n)
  return x
}
/** Whole days from a to b. */
export const daysBetween = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / 864e5)

export type RequestState = 'ready' | 'held' | 'finding' | 'done'

export interface DeletionRequest {
  id: string
  who: string
  what: string
  sub: string
  /** The day the request came in. */
  on: Date
  /** The deadline, in days from `on`. */
  days: number
  st: RequestState
  /** What a deletion would remove: [what, how many]. */
  scope?: [string, string][]
  note?: string
  /** What the search found so far. */
  found?: string
  /** The hold that stopped its clock, and when. */
  hold?: string
  holdOn?: Date
  doneOn?: Date
  /** The deletion receipt and the day backups clear (live requests). */
  receipt?: string
  backupsClear?: Date
}

export interface Hold {
  id: string
  kind: 'person' | 'repo'
  who: string
  matter: string
  by: string
  on: string
  review: string
  keeps: string
}

export const REQUESTS: DeletionRequest[] = [
  {
    id: 'r1', who: 'Gabriel Silva', what: 'Erase my personal data', sub: 'Former Mobile member · by email to privacy@kirana.example', on: new Date(2026, 11, 2), days: 30, st: 'ready',
    scope: [['Profile and sign-in history', '1'], ['Task transcripts and logs they started', '134'], ['Comments on other people’s tasks', '41'], ['Personal API token', '1']],
    note: 'Pull requests already in GitHub stay there. Ask GitHub separately if they must go.',
  },
  { id: 'r2', who: 'Ethan Park', what: 'Delete my account and everything tied to it', sub: 'Viewer, suspended · through Okta offboarding', on: new Date(2026, 11, 10), days: 30, st: 'held', holdOn: new Date(2026, 11, 20), hold: 'h2' },
  { id: 'r3', who: 'A shopper', what: 'Remove my phone number from your systems', sub: 'Through Kirana Labs support · ticket 8812', on: new Date(2026, 11, 22), days: 30, st: 'finding', found: '2 task transcripts in data-pipelines mention it' },
  { id: 'r4', who: 'Bruno Costa', what: 'Erase my personal data', sub: 'Contractor, left in November', on: new Date(2026, 10, 12), days: 30, st: 'done', doneOn: new Date(2026, 11, 8) },
]

export const HOLDS: Hold[] = [
  { id: 'h1', kind: 'repo', who: 'billing-api', matter: 'Payments dispute review', by: 'Aisha Bello', on: 'Nov 28', review: 'Mar 31, 2027', keeps: '1,204 transcripts · 18,730 audit events' },
  { id: 'h2', kind: 'person', who: 'Ethan Park', matter: 'Employment matter EP-12', by: 'Aisha Bello', on: 'Dec 20', review: 'No date, until lifted', keeps: '212 transcripts · 1 open deletion request paused' },
]

/** Fresh copies (the page changes its own). */
export const freshRequests = () => REQUESTS.map((r) => ({ ...r }))
export const freshHolds = () => HOLDS.map((h) => ({ ...h }))

export interface Lifespan {
  n: string
  d: string
  /** Days kept; 0 gone when the task ends, -1 kept on (until removed), -2 kept elsewhere. */
  days: number
  v: string
  note: string
  /** Where it's set, if in the app. */
  to?: string
  /** A legal hold can keep it longer. */
  holdable: boolean
}

export const LIFE: Lifespan[] = [
  { n: 'Task transcripts and logs', d: 'Plans, agent messages, test output', days: 90, v: '90 days', note: 'Security group: 30 days', to: '/admin/policies', holdable: true },
  { n: 'Sandboxes', d: 'The private machine each task runs in', days: 0, v: 'Gone when the task ends', note: 'Nothing to delete', holdable: false },
  { n: 'Audit log', d: 'Every sign-in, change, task and key', days: 365, v: '1 year', note: 'On the Team plan', holdable: true },
  { n: 'Exports', d: 'Files you build on this page', days: 7, v: '7 days', note: 'Link works once, for 24h', holdable: false },
  { n: 'Repository secrets', d: 'Sealed values, never shown again', days: -1, v: 'Until you remove them', note: 'Never in transcripts', to: '/environments', holdable: false },
  { n: 'Diffs and pull requests', d: 'Live in your GitHub, not with us', days: -2, v: 'In GitHub', note: 'GitHub’s rules apply', holdable: false },
  { n: 'Invoices', d: 'Your workspace’s billing records', days: -1, v: 'As long as tax law asks', note: 'Not personal data', to: '/admin/billing', holdable: false },
]

/** The tick labels over the lifespans: [label, left in %]. */
export const TICKS: [string, string][] = [
  ['Today', '0'],
  ['30d', '8.2%'],
  ['90d', '24.6%'],
  ['180d', '49.3%'],
  ['1 year', '100%'],
]

export type ReportIcon = 'access' | 'audit' | 'inventory' | 'holds'
export interface Report {
  n: string
  d: string
  icon: ReportIcon
  file: string
}
export const REPORTS: Report[] = [
  { n: 'Access review', d: 'Who has which role and group, and how they sign in. 48 people.', icon: 'access', file: 'access-review' },
  { n: 'Audit summary, last 90 days', d: 'Sign-ins, role changes, policy changes and keys, counted by month.', icon: 'audit', file: 'audit-summary-90-days' },
  { n: 'Data inventory', d: 'What we keep for your workspace, where it lives and for how long.', icon: 'inventory', file: 'data-inventory' },
  { n: 'Deletion and hold log', d: 'Every request, hold and deletion receipt this year.', icon: 'holds', file: 'deletion-and-hold-log' },
]

/** The audit summary report's rows. */
export const AUDIT_MONTHS: (string | number)[][] = [
  ['October 2026', 1412, 9, 4, 6],
  ['November 2026', 1588, 7, 6, 5],
  ['December 2026', 1240, 5, 3, 7],
]

/** What an export can include: [key, label, size]. */
export const EXPORT_PARTS: [string, string, string][] = [
  ['tasks', 'Tasks and transcripts', '1.6 GB'],
  ['audit', 'Audit log', '84 MB'],
  ['people', 'Members, groups and roles', '1 MB'],
  ['policies', 'Policies and settings', '<1 MB'],
  ['usage', 'Usage and invoices', '3 MB'],
  ['autos', 'Automations', '<1 MB'],
]
export const EXPORT_STEPS = ['Gathering tasks and transcripts', 'Taking out secret values', 'Packing the files', 'Sealing a one-time link']

export const REVIEW_DATES = ['March 31, 2027', 'June 30, 2027', 'No date, until lifted']

/** The repositories a hold can cover, in the design's order. */
/** The people a hold can cover (former members too), and those an export can. */
export const NAMES: string[] = [...new Set(['Gabriel Silva', ...MEMBERS.map((m) => m.n)])]
export const EXPORT_PEOPLE: string[] = MEMBERS.map((m) => m.n)
/** A person's id by name, for the live workspace. */
export const PERSON_ID: Record<string, string> = {}
export const HOLD_REPOS: string[] = ['billing-api', 'kirana-app', 'dukaan-web', 'ride-share-server', 'design-system', 'data-pipelines']
