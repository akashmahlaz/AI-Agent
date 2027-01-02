// Sample data for the settings sections the server has no data for yet:
// team, billing, usage, API keys, notifications, sessions and the GitHub
// App's permissions. Everything here stays on the page; nothing is sent.

export { SECTIONS, SECTION_NAMES, type SectionId } from './sections'

export const AVATAR_GRADIENTS = [
  'linear-gradient(135deg,#ffb38a,#ff7aa2)',
  'linear-gradient(135deg,#9db4ff,#7ad3c0)',
  'linear-gradient(135deg,#ffc37a,#ff8a8a)',
  'linear-gradient(135deg,#c7a6ff,#ff9fc2)',
  'linear-gradient(135deg,#8fd3ff,#9db4ff)',
]

export const TIME_ZONES = ['Asia/Kolkata (UTC+5:30)', 'Europe/Berlin (UTC+1)', 'Asia/Dubai (UTC+4)', 'Pacific/Auckland (UTC+13)', 'America/New_York (UTC−5)']

export type Device = 'mac' | 'phone' | 'win'
export interface SignedIn {
  device: Device
  name: string
  where: string
  current?: boolean
}
export const SESSIONS: SignedIn[] = [
  { device: 'mac', name: 'Mac · Chrome', where: 'New Delhi · this device', current: true },
  { device: 'phone', name: 'iPhone · mobile app', where: 'New Delhi · 2 hours ago' },
  { device: 'win', name: 'Windows · Edge', where: 'Gurugram · 6 days ago' },
]

/** [when, detail, email, phone, in app] */
export const EVENTS: [string, string, boolean, boolean, boolean][] = [
  ['Ready for review', 'A task finished and passed its checks', true, true, true],
  ['A task needs you', 'A question it cannot answer from the code', true, true, true],
  ['Checks failed on a pull request', 'It is already being fixed', false, true, true],
  ['Pull request merged', '', false, false, true],
  ['A task stopped at a limit', 'Out of credits, a group’s budget or a paused workspace', true, true, true],
  ['Weekly summary', 'Mondays at 09:00', true, false, false],
  ['Invoices and billing', '', true, false, false],
]

export type Role = 'Owner' | 'Admin' | 'Member' | 'Viewer'
export interface Member {
  n: string
  m: string
  r: Role
  a?: string
  g: string
  pending?: boolean
  /** The person's id, or the invite's, from the server. */
  id?: string
  inviteId?: string
}
/** The first member is replaced by the signed-in user. */
export const MEMBERS: Member[] = [
  { n: 'Akashdeep', m: 'akashdeep@example.com', r: 'Owner', a: 'Now', g: '' },
  { n: 'Meera Iyer', m: 'meera@example.com', r: 'Admin', a: '12 min ago', g: 'g2' },
  { n: 'Rohan Das', m: 'rohan@example.com', r: 'Member', a: 'Yesterday', g: 'g3' },
  { n: 'Sara Lindqvist', m: 'sara@example.com', r: 'Viewer', a: '3 days ago', g: 'g4' },
]

/** [what, owner, admin, member, viewer] */
export const ROLES: [string, boolean, boolean, boolean, boolean][] = [
  ['Start and steer tasks', true, true, true, false],
  ['Open pull requests', true, true, true, false],
  ['Read every task and diff', true, true, true, true],
  ['Connect repositories', true, true, false, false],
  ['Manage providers and API keys', true, true, false, false],
  ['Invite and remove members', true, true, false, false],
  ['Billing and the danger zone', true, false, false, false],
]

/** [permission, what it is for, access] */
export const GITHUB_PERMISSIONS: [string, string, string][] = [
  ['Contents', 'Read files and push to task branches', 'Read and write'],
  ['Pull requests', 'Open the pull request when you press the button', 'Read and write'],
  ['Checks', 'See CI results to fix failures', 'Read'],
  ['Issues', 'Read linked issues for context', 'Read'],
  ['Metadata', 'Repository names and default branches', 'Read'],
  ['Workflows', 'Change GitHub Actions files', 'No access'],
  ['Administration', 'Settings, branch protection, deploy keys', 'No access'],
]

export type Scope = 'Read only' | 'Start tasks' | 'Full access'
export interface ApiKey {
  n: string
  s: Scope
  p: string
  c: string
  u: string
}
export const API_KEYS: ApiKey[] = [
  { n: 'GitHub Actions nightly', s: 'Start tasks', p: 'lc_live_…4d2e', c: 'Nov 18', u: '6 hours ago' },
  { n: 'Raycast script', s: 'Start tasks', p: 'lc_live_…91af', c: 'Dec 2', u: 'Yesterday' },
  { n: 'Usage dashboard', s: 'Read only', p: 'lc_live_…07bc', c: 'Dec 9', u: 'Never' },
]
export const SCOPES: [Scope, string][] = [
  ['Read only', 'List tasks, read diffs and usage'],
  ['Start tasks', 'Everything above, plus start and steer tasks. Cannot open pull requests.'],
  ['Full access', 'Also comment on tasks and read the audit log. Pull requests are always opened by a person.'],
]

export const COUNTRIES = ['India', 'Germany', 'United Arab Emirates', 'New Zealand', 'United States']
