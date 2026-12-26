// The enterprise account's sample data (design: workspaces.html): Kirana
// Group's four workspaces, the ten company rules every workspace inherits,
// how far each workspace has drifted from them, the people and repositories
// that can move between workspaces, and the combined bill. Kirana Labs is
// the shared sample workspace (@/app/org/data); the other three exist only
// here until the server has enterprise accounts.
import { EXTRA, MEMBERS, POOL, PRICE, WORKSPACE } from '@/app/org/data'

export type WsId = 'labs' | 'gulf' | 'pay' | 'rnd'
export type RuleKey = 'signin' | 'protected' | 'review' | 'network' | 'time' | 'parallel' | 'keys' | 'audit' | 'secrets' | 'share'
/** up: looser than the baseline · sd: changed, allowed · down: stricter. */
export type Dir = 'up' | 'sd' | 'down'
export type Mode = 'locked' | 'tighten' | 'free'

export interface Drift {
  dir: Dir
  /** What the workspace does instead. */
  t: string
  p: string
  /** Why it differs. */
  why: string
  /** The button that brings a looser rule back to the baseline. */
  fix?: string
}

export interface Workspace {
  id: WsId
  /** The letter on its square. */
  ab: string
  n: string
  sub: string
  /** Square colour (.q1–.q4) and bar colour (.wc1–.wc4). */
  q: string
  c: string
  owner: string
  members: number
  /** Workspace hours used in December. */
  hours: number
  /** Cost center on the bill. */
  cc: string
  /** The workspace you are in: its row opens its admin console. */
  you?: boolean
  groups: string[]
  /** Live: each group's id, in the order of `groups`. */
  gids?: string[]
  repos: string[]
  /** The rules that apply in it, for the move preview. */
  eff: { parallel: number; time: number; review: string }
  d: Partial<Record<RuleKey, Drift>>
}

export const WORKSPACES: Workspace[] = [
  {
    id: 'labs', ab: 'K', n: WORKSPACE.name, sub: 'India · Bengaluru', q: 'q1', c: 'wc1', owner: 'Akashdeep', members: MEMBERS.length, hours: 8254, cc: 'IN-ENG-01', you: true,
    groups: ['Payments', 'Storefront', 'Platform', 'Mobile', 'Data', 'Security'], repos: ['kirana-app', 'dukaan-web', 'billing-api', 'ride-share-server', 'design-system', 'data-pipelines'],
    eff: { parallel: 6, time: 120, review: 'one teammate' },
    d: { review: { dir: 'up', t: 'Two repositories skip the human approval step', p: 'design-system and data-pipelines open a pull request with no person signing off after the Reviewer agent.', why: 'Set in Kirana Labs on November 12, before the company baseline was turned on.', fix: 'Require a teammate’s approval' } },
  },
  {
    id: 'gulf', ab: 'G', n: 'Kirana Labs Gulf', sub: 'UAE · Dubai', q: 'q2', c: 'wc2', owner: 'Yousef Al-Amiri', members: 21, hours: 2940, cc: 'AE-ENG-02',
    groups: ['Storefront Gulf', 'Rides Gulf', 'Platform Gulf'], repos: ['dukaan-gulf', 'ride-share-gulf', 'gulf-infra'],
    eff: { parallel: 6, time: 180, review: 'one teammate' },
    d: {
      network: { dir: 'up', t: 'Two more hosts can be reached from the sandbox', p: 'maps.gulf.example and sms.gulf.example are open for every task in this workspace.', why: 'Exception approved by Akashdeep on December 2. It ends January 31.', fix: 'Close the two hosts now' },
      time: { dir: 'sd', t: 'Tasks work up to 180 minutes', p: 'Longer than the company’s 120 minutes, which this rule allows.', why: 'Workspaces may change this rule either way.' },
    },
  },
  {
    id: 'pay', ab: 'P', n: 'Kirana Payments', sub: 'Separate business unit · Mumbai', q: 'q3', c: 'wc3', owner: 'Farhan Qureshi', members: 26, hours: 6880, cc: 'PAY-BU-01',
    groups: ['Switch', 'Ledger'], repos: ['upi-switch', 'ledger-core'],
    eff: { parallel: 3, time: 120, review: 'two people, one of them a group lead' },
    d: {
      review: { dir: 'down', t: 'Two people approve, one of them a group lead', p: 'Stricter than the company’s one teammate.', why: 'Workspaces may always make a rule stricter.' },
      parallel: { dir: 'down', t: 'Up to 3 tasks at once per person', p: 'Stricter than the company’s 6.', why: 'Workspaces may change this rule either way.' },
      keys: { dir: 'down', t: 'Workspace keys only', p: 'No personal provider keys; every call is paid from the Kirana Payments vault.', why: 'Workspaces may always make a rule stricter.' },
    },
  },
  {
    id: 'rnd', ab: 'R', n: 'Kirana Research', sub: 'Remote', q: 'q4', c: 'wc4', owner: 'Lena Hoffmann', members: 6, hours: 412, cc: 'RND-01',
    groups: ['Research'], repos: ['search-lab'], eff: { parallel: 6, time: 120, review: 'one teammate' }, d: {},
  },
]

/** Rule text with highlighted values: plain strings and {em} chips. */
export type Rich = (string | { em: string; mono?: boolean })[]

export interface Rule {
  k: RuleKey
  short: string
  s: Rich
  h: string
  mode: Mode
}

export const RULES: Rule[] = [
  { k: 'signin', short: 'Sign-in', s: ['Everyone signs in through ', { em: 'Okta' }, '.'], h: 'Set in single sign-on. GitHub sign-in is off for every workspace.', mode: 'locked' },
  { k: 'protected', short: 'Protected branches', s: ['Agents never push to ', { em: 'main', mono: true }, ' or ', { em: 'release/*', mono: true }, '.'], h: 'Workspaces may add more branches, never remove these.', mode: 'tighten' },
  { k: 'review', short: 'Human review', s: ['At least ', { em: 'one teammate' }, ' approves before a pull request opens.'], h: 'After the Reviewer agent, a person signs off.', mode: 'tighten' },
  { k: 'network', short: 'Network', s: ['The sandbox network is ', { em: 'closed' }, ', except package registries.'], h: 'npm, PyPI, crates.io, the Go proxy and Maven Central.', mode: 'tighten' },
  { k: 'time', short: 'Task time', s: ['A task works up to ', { em: '120 minutes' }, ', then asks.'], h: 'It stops and asks the person who started it before going on.', mode: 'free' },
  { k: 'parallel', short: 'Tasks at once', s: ['Each person may run up to ', { em: '6 tasks' }, ' at once.'], h: 'Extra tasks wait in line and start on their own.', mode: 'free' },
  { k: 'keys', short: 'Model keys', s: ['Model calls use the ', { em: 'company key vault' }, ', route ', { em: 'Auto' }, ' by default.'], h: 'Keys never enter a sandbox. Routes: Auto, Deep, Balanced, Fast or your provider key.', mode: 'tighten' },
  { k: 'audit', short: 'Audit log', s: ['Every workspace keeps its audit log for ', { em: '1 year' }, '.'], h: 'And streams it to the company Datadog site.', mode: 'locked' },
  { k: 'secrets', short: 'Secrets', s: ['Secrets are shown ', { em: 'once' }, ', then sealed.'], h: 'Nobody can read a secret back, owners included.', mode: 'locked' },
  { k: 'share', short: 'Share links', s: ['Shared task links open ', { em: 'inside the company' }, ' only.'], h: 'People must sign in with a kirana.example account.', mode: 'tighten' },
]

export const MODES: Record<Mode, string> = { locked: 'Locked', tighten: 'May only tighten', free: 'May change' }
/** The words in each rule's "What workspaces may do" menu. */
export const MODE_OPTIONS: Record<Mode, string> = { locked: 'Locked for workspaces', tighten: 'Workspaces may only tighten', free: 'Workspaces may change' }

export const plain = (r: Rich) => r.map((x) => (typeof x === 'string' ? x : x.em)).join('')

/** Someone who can move between workspaces. */
export interface Mover {
  /** Live: the person's id. */
  id?: string
  n: string
  ws: WsId
  g: string
  running: number
}
/** A repository that can move between workspaces. */
export interface MovingRepo {
  n: string
  ws: WsId
  g: string[]
  running: number
  env: string
  secrets: number
}

export const PEOPLE: Mover[] = [
  { n: 'Fatima Zahra', ws: 'labs', g: 'Payments', running: 2 },
  { n: 'Rahul Verma', ws: 'labs', g: 'Platform', running: 1 },
  { n: 'Kavya Reddy', ws: 'labs', g: 'Payments', running: 0 },
  { n: 'Omar Siddiqui', ws: 'labs', g: 'Platform', running: 0 },
  { n: 'Hessa Al-Marri', ws: 'gulf', g: 'Storefront Gulf', running: 1 },
  { n: 'Dev Patel', ws: 'pay', g: 'Ledger', running: 3 },
  { n: 'Jonah Weiss', ws: 'rnd', g: 'Research', running: 0 },
]

export const MOVING_REPOS: MovingRepo[] = [
  { n: 'billing-api', ws: 'labs', g: ['Payments', 'Security'], running: 2, env: 'Go, Postgres 16', secrets: 4 },
  { n: 'design-system', ws: 'labs', g: ['Storefront', 'Mobile'], running: 0, env: 'Node, slim image', secrets: 1 },
  { n: 'data-pipelines', ws: 'labs', g: ['Platform', 'Data'], running: 0, env: 'Not set up yet', secrets: 0 },
  { n: 'ride-share-gulf', ws: 'gulf', g: ['Rides Gulf'], running: 1, env: 'Rust, Postgres 16 + PostGIS, Redis 7', secrets: 3 },
  { n: 'ledger-core', ws: 'pay', g: ['Ledger'], running: 2, env: 'Java, Postgres 16', secrets: 5 },
  { n: 'search-lab', ws: 'rnd', g: ['Research'], running: 0, env: 'Python', secrets: 1 },
]

/** The repositories each group starts tasks in, across all four workspaces. */
export const GROUP_REPOS: Record<string, string[]> = {
  Payments: ['billing-api', 'kirana-app'], Storefront: ['dukaan-web', 'design-system'], Platform: ['ride-share-server', 'kirana-app', 'data-pipelines'], Mobile: ['kirana-app', 'design-system'], Data: ['data-pipelines'], Security: ['billing-api', 'ride-share-server'],
  'Storefront Gulf': ['dukaan-gulf'], 'Rides Gulf': ['ride-share-gulf'], 'Platform Gulf': ['gulf-infra', 'ride-share-gulf'], Switch: ['upi-switch'], Ledger: ['ledger-core', 'upi-switch'], Research: ['search-lab'],
}

export type MoveKind = 'person' | 'repo'
export interface Move {
  /** Live: the move's id (for Undo). */
  id?: string
  kind: MoveKind
  n: string
  from: string
  to: string
  by: string
  when: string
}

export const RECENT_MOVES: Move[] = [
  { kind: 'person', n: 'Arjun Nair', from: 'Kirana Labs Gulf', to: 'Kirana Labs', by: 'Akashdeep', when: 'Dec 18' },
  { kind: 'repo', n: 'ride-share-gulf', from: 'Kirana Labs', to: 'Kirana Labs Gulf', by: 'Akashdeep', when: 'Dec 9' },
  { kind: 'person', n: 'Simran Kaur', from: 'Kirana Research', to: 'Kirana Labs', by: 'Lena Hoffmann', when: 'Nov 30' },
]

export const PO = 'PO-4500-2291'

/** Everything on the page that the person can change, kept together so one Undo restores it. */
export interface World {
  wss: Workspace[]
  modes: Record<RuleKey, Mode>
  share: boolean
  people: Mover[]
  repos: MovingRepo[]
  moves: Move[]
  /** Live: the repositories a group starts tasks in, by "workspace id/group name". */
  groupRepos?: Record<string, string[]>
  /** Live: the company rules' sentences, from the server. */
  rules?: Pick<Rule, 'k' | 's' | 'h' | 'short'>[]
  /** Live: the company account's name. */
  ent?: string
  po?: string
  billedTo?: { name: string; email: string | null }
  rates?: { seat: number; pool: number; extra: number }
}

/** The design's rule sentences, kept so the preview states can go back to them. */
const SAMPLE_TEXT = RULES.map((r) => ({ s: r.s, h: r.h }))

/**
 * Puts the server's rule sentences on RULES (every component reads the
 * rules from there), or the design's back when `list` is undefined.
 */
export function applyRuleText(list?: Pick<Rule, 'k' | 's' | 'h'>[]) {
  RULES.forEach((r, i) => {
    const x = list?.find((y) => y.k === r.k)
    Object.assign(r, x ? { s: x.s, h: x.h } : SAMPLE_TEXT[i])
  })
}

/** The repositories a group starts tasks in. */
export const groupRepos = (w: World, ws: WsId, g: string) => (w.groupRepos ? (w.groupRepos[ws + '/' + g] ?? []) : (GROUP_REPOS[g] ?? []))

/** This month's name and the next bill's day ("December", "January 1"). */
export const MONTH = new Date().toLocaleString('en-US', { month: 'long' })
export const NEXT_BILL = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1).toLocaleString('en-US', { month: 'long', day: 'numeric' })

export const freshWorld = (): World => structuredClone({
  wss: WORKSPACES,
  modes: Object.fromEntries(RULES.map((r) => [r.k, r.mode])) as Record<RuleKey, Mode>,
  share: false,
  people: PEOPLE,
  repos: MOVING_REPOS,
  moves: RECENT_MOVES,
})

export const poolOf = (w: Workspace) => w.members * POOL

export interface Totals {
  pool: number
  hrs: number
  seats: number
  extraEach: number[]
  extra: number
  total: number
  people: number
}

export function totals(wss: Workspace[], share: boolean): Totals {
  const pool = wss.reduce((a, w) => a + poolOf(w), 0)
  const hrs = wss.reduce((a, w) => a + w.hours, 0)
  const seats = wss.reduce((a, w) => a + w.members * PRICE, 0)
  const extraEach = wss.map((w) => Math.max(0, w.hours - poolOf(w)))
  const extra = share ? Math.max(0, hrs - pool) : extraEach.reduce((a, b) => a + b, 0)
  return { pool, hrs, seats, extraEach, extra, total: seats + extra * EXTRA, people: wss.reduce((a, w) => a + w.members, 0) }
}

/** A workspace's share of the bill. */
export const spendOf = (w: Workspace, i: number, T: Totals, share: boolean) => w.members * PRICE + (share ? 0 : T.extraEach[i]! * EXTRA)

/** How many rules are looser than the baseline, and in how many workspaces. */
export const looser = (wss: Workspace[]) => wss.reduce((a, w) => a + Object.values(w.d).filter((x) => x.dir === 'up').length, 0)
export const wsDrifting = (wss: Workspace[]) => wss.filter((w) => Object.values(w.d).some((x) => x.dir === 'up')).length

/** The strongest drift for a rule over some workspaces (looser beats changed beats stricter). */
export function dirOf(list: Workspace[], k: RuleKey): Dir | '' {
  const ds = list.map((w) => w.d[k]?.dir).filter(Boolean)
  return ds.includes('up') ? 'up' : ds.includes('sd') ? 'sd' : ds.includes('down') ? 'down' : ''
}

export const short = (n: string) => n.replace('Kirana ', '')
