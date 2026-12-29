// Sample search results for the ⌘K palette (design: palette.html): the
// team's tasks, repositories, people, settings and commands in Kirana Labs.
// The user's own tasks from the server are added to these (see palette.tsx).
// When the server can search a workspace, these become one query of the
// same shape. People are the board's, so names and avatar colours agree.
import { SAMPLE_PEOPLE as BOARD_PEOPLE } from '@/app/board/board.data'
import type { IconKey } from './icons'

/** A sample task's state; `mine` is one of the user's own tasks from the server. */
export type TaskState = 'run' | 'need' | 'rev' | 'done' | 'mine'
type Base = { id: string; title: string; sub: string; kw: string }

export type TaskEntry = Base & {
  type: 'task'
  s: TaskState
  /** repository, branch, owner, group */
  r: string
  b: string
  o: string
  g: string
  pr: number | null
  /** lines added and removed */
  d: [number, number]
  sum: string
  when: string
  href: string
  /** A task of the user's own, from the server: opens /chat/$id. */
  mine?: string
  /** A workspace task from the server: its id. */
  uid?: string
}
export type RepoEntry = Base & { type: 'repo'; l: string; open: number; setup: string; wk: number[]; href: string; full?: string }
export type PersonEntry = Base & { type: 'person'; i: string; g: string; role: string; grp: string; mail: string; href: string }
export type SettingEntry = Base & { type: 'setting'; d: string; who: string; href: string }
export type CmdAct = 'compose' | 'ws' | 'stop' | 'pop' | 'dostop' | 'theme' | 'new' | 'share'
export type CmdEntry = Base & { type: 'cmd'; act?: CmdAct; repo?: string; href?: string; ic?: IconKey; key?: string; danger?: boolean }
export type WsEntry = Base & {
  type: 'wsrow'
  cur: boolean
  ws: 'team' | 'personal'
  /** A real workspace's id and its preview lines. */
  wid?: string
  box?: string[]
}
export type Entry = TaskEntry | RepoEntry | PersonEntry | SettingEntry | CmdEntry

export const ST: Record<TaskState, [label: string, tag: string, icon: IconKey]> = {
  run: ['Running', 'tag blue', 'run'],
  need: ['Needs you', 'tag warn', 'need'],
  rev: ['Ready for review', 'tag ok', 'ready'],
  done: ['Merged', 'tag pur', 'merged'],
  mine: ['Your task', 'tag', 'task'],
}

// title, state, repo, branch, owner, group, pull request, diff, summary, when, link
const RAW_TASKS: [string, TaskState, string, string, string, string, number | null, [number, number], string, string, string][] = [
  ['Add UPI payments at checkout', 'run', 'kirana-app', 'lc/upi-checkout', 'Akashdeep', 'Payments', null, [412, 88], 'Adding the UPI reference to the order success page. 212 tests pass.', '12m', '/chat'],
  ['Hindi language menu', 'rev', 'kirana-app', 'lc/hindi-menu', 'Akashdeep', 'Storefront', 248, [186, 12], 'Done. 212 tests pass and the review passed with one note.', '2h', '/review/sample'],
  ['Rotate the payment gateway keys', 'need', 'billing-api', 'lc/rotate-keys', 'Aiko Tanaka', 'Security', null, [64, 22], 'Asking whether to revoke the old key now or after the refunds job moves.', '25m', '/board'],
  ['Invoice GST rounding', 'rev', 'billing-api', 'lc/gst-rounding', 'Meera Iyer', 'Payments', 247, [41, 9], 'Ready. Meera asked you to review the half-paisa case.', '3h', '/review/sample'],
  ['Retry failed webhooks with backoff', 'run', 'billing-api', 'lc/webhook-retry', 'Priya Raman', 'Payments', null, [0, 0], 'Comparing two retry queues.', '2m', '/board'],
  ['Fix the flaky login test', 'run', 'kirana-app', 'lc/login-flake', 'Akashdeep', 'Storefront', null, [18, 6], 'Running the suite five times in a row.', '4m', '/chat'],
  ['Upgrade to React 19', 'run', 'dukaan-web', 'lc/react-19', 'Akashdeep', 'Storefront', null, [1204, 960], 'Replacing forwardRef in 12 components.', '21m', '/chat'],
  ['Offline cart for the Android app', 'run', 'kirana-app', 'lc/offline-cart', 'Sara Lindqvist', 'Mobile', null, [290, 41], 'Simulating a dropped connection mid-checkout.', '34m', '/board'],
  ['Partition the orders table by month', 'run', 'data-pipelines', 'lc/orders-partition', 'Tomás Okafor', 'Data', null, [156, 12], 'Updating 4 queries to use the partition key.', '18m', '/board'],
  ['Driver ETA in the ride tracker', 'need', 'ride-share-server', 'lc/driver-eta', 'Daniel Mensah', 'Platform', null, [0, 0], 'Found two ETA sources that disagree by up to 4 minutes.', '1h', '/board'],
  ['Add a tokens page to the design system', 'need', 'design-system', 'lc/tokens-page', 'Chen Wei', 'Storefront', null, [230, 4], 'Waiting on network access for web fonts.', '8m', '/board'],
  ['Faster search index', 'done', 'kirana-app', 'lc/search-index', 'Akashdeep', 'Storefront', 239, [322, 140], 'Merged 2 days ago. Search is 3.1× faster on the product list.', '2d', '/board'],
  ['Fraud score on new orders', 'done', 'billing-api', 'lc/fraud-score', 'Priya Raman', 'Payments', 235, [508, 31], 'Merged 3 days ago.', '3d', '/board'],
  ['Nightly sales rollup', 'done', 'data-pipelines', 'lc/sales-rollup', 'Tomás Okafor', 'Data', 233, [201, 77], 'Merged 4 days ago.', '4d', '/board'],
]

export const TASKS: TaskEntry[] = RAW_TASKS.map(([title, s, r, b, o, g, pr, d, sum, when, href], n) => ({
  type: 'task',
  id: 't' + n,
  title,
  s,
  r,
  b,
  o,
  g,
  pr,
  d,
  sum,
  when,
  href,
  sub: `${r} · ${pr ? '#' + pr + ' · ' : ''}${o}`,
  kw: `${r} ${b} ${o} ${g} ${pr ? '#' + pr + ' ' + pr : ''}`,
}))

// name, what it is, language, open tasks, setup, merged per week (6 weeks)
const RAW_REPOS: [string, string, string, number, string, number[]][] = [
  ['kirana-app', 'The shopper app: checkout, cart and accounts', 'TypeScript', 9, 'pnpm install · pnpm test', [3, 5, 4, 7, 6, 8]],
  ['billing-api', 'Invoices, payments, refunds and webhooks', 'Go', 6, 'go mod download · go test ./...', [2, 3, 3, 4, 5, 4]],
  ['dukaan-web', 'The seller dashboard on the web', 'TypeScript', 4, 'pnpm install · pnpm test', [4, 2, 5, 3, 4, 6]],
  ['ride-share-server', 'Driver matching, trips and live tracking', 'Rust', 2, 'cargo fetch · cargo test', [1, 2, 1, 3, 2, 2]],
  ['design-system', 'Shared components and tokens', 'TypeScript', 3, 'pnpm install · pnpm test:visual', [2, 1, 2, 2, 3, 2]],
  ['data-pipelines', 'Nightly jobs, rollups and the orders warehouse', 'Python', 2, 'uv sync · pytest', [1, 1, 2, 1, 2, 3]],
]
export const REPOS: RepoEntry[] = RAW_REPOS.map(([title, d, l, open, setup, wk]) => ({
  type: 'repo',
  id: 'r-' + title,
  title,
  sub: d,
  kw: d + ' ' + l,
  l,
  open,
  setup,
  wk,
  href: '/environments',
}))

// board person key, role, email
const RAW_PEOPLE: [string, string, string][] = [
  ['meera', 'Admin', 'meera@kirana.example'],
  ['priya', 'Member', 'priya@kirana.example'],
  ['rohan', 'Member', 'rohan@kirana.example'],
  ['chen', 'Member', 'chen@kirana.example'],
  ['sara', 'Member', 'sara@kirana.example'],
  ['tomas', 'Lead', 'tomas@kirana.example'],
  ['daniel', 'Lead', 'daniel@kirana.example'],
  ['aiko', 'Admin', 'aiko@kirana.example'],
  ['leila', 'Member', 'leila@kirana.example'],
  ['noah', 'Member', 'noah@kirana.example'],
]
export const PEOPLE: PersonEntry[] = RAW_PEOPLE.map(([k, role, mail]) => {
  const p = BOARD_PEOPLE[k]!
  return { type: 'person', id: 'p-' + k, title: p.name, i: p.initial, g: p.tone, role, grp: p.group, mail, sub: `${role} · ${p.group}`, kw: `${p.group} ${role} ${mail}`, href: '/admin/members' }
})

// title, where it lives, what it does, link, more words, who can change it
const RAW_SETTINGS: [string, string, string, string, string, string][] = [
  ['Members and roles', 'Settings · Workspace', 'Invite people, change roles, remove access', '/admin/members', 'people invite team seats', 'Owners and admins'],
  ['Groups', 'Settings · Workspace', 'Payments, Storefront, Platform, Mobile, Data, Security', '/admin/members', 'teams', 'Owners and admins'],
  ['Single sign-on and SCIM', 'Settings · Security', 'Okta, Google Workspace or Microsoft Entra ID, verified domains', '/admin/sso', 'sso saml okta login domain', 'Owners'],
  ['Agent and repository policies', 'Settings · Security', 'What agents may change, who may open pull requests', '/admin/policies', 'rules permissions', 'Owners and admins'],
  ['Audit log', 'Settings · Security', 'Every sign-in, approval and pull request, exportable', '/admin/audit', 'history events', 'Owners and admins'],
  ['Billing and budgets', 'Settings · Workspace', 'Seats, hours per group, invoices', '/admin/billing', 'invoice usage hours money cost seats', 'Owners'],
  ['Environments', 'Settings · Build and ship', 'Setup commands and base image per repository', '/environments', 'env docker setup', 'Admins and leads'],
  ['Shared secrets', 'Settings · Build and ship', 'Keys more than one project uses, sealed', '/secrets', 'secret env vault key token variable', 'Admins and leads'],
  ['Network allowlist', 'Settings · Environments', 'Domains sandboxes may reach, per repository', '/environments', 'network domain internet allow', 'Owners and admins'],
  ['Hosting', 'Settings · Build and ship', 'Vercel, Netlify, AWS or your own host', '/integrations?open=hosting', 'connections connect host vercel netlify aws deploy domain publish', 'Admins'],
  ['Code', 'Settings · Build and ship', 'GitHub, its repositories and what agents may do there', '/integrations?open=github', 'connections github git repositories', 'You'],
  ['AI models', 'Settings · Build and ship', 'Which providers tasks run on, keys and gateways', '/integrations?open=models', 'connections model provider providers keys anthropic openai gemini', 'You'],
  ['Tools', 'Settings · Build and ship', 'Slack, Linear, Jira, Sentry and others', '/integrations', 'connections integrations connect slack linear jira webhooks', 'Admins'],
  ['Notifications', 'Settings · You', 'Email, desktop and phone, per kind of event', '/settings?section=notifications', 'email alerts', 'You'],
  ['Plan and usage', 'Settings · Workspace', 'Your plan, hours this month and limits', '/settings?section=usage', 'billing usage hours cost cap', 'Everyone'],
  ['Agents and instructions', 'Settings · Build and ship', 'Limits, your own agents, per-repository rules', '/agents', 'limits skills custom rules AGENTS.md', 'Admins and leads'],
]
export const SETTINGS: SettingEntry[] = RAW_SETTINGS.map(([title, path, d, href, kw, who], n) => ({
  type: 'setting',
  id: 's' + n,
  title,
  sub: path,
  d,
  kw: d + ' ' + kw + ' ' + path,
  who,
  href,
}))

const cmd = (c: Omit<CmdEntry, 'type'>): CmdEntry => ({ type: 'cmd', ...c })
export const CMDS: CmdEntry[] = [
  ...REPOS.map((r) => cmd({ id: 'c-start-' + r.title, title: `Start a task in ${r.title}`, sub: 'Describe it and the team takes it from there', kw: 'new task create', act: 'compose', repo: r.title, ic: 'plus' })),
  cmd({ id: 'c-new', title: 'New task', sub: 'Open an empty task and pick the repository yourself', kw: 'new task create start chat blank', act: 'new', ic: 'plus' }),
  cmd({ id: 'c-rev248', title: 'Open the review for #248', sub: 'Hindi language menu · kirana-app', kw: 'pull request review 248 hindi', href: '/review/sample', ic: 'pr' }),
  cmd({ id: 'c-rev247', title: 'Open the review for #247', sub: 'Invoice GST rounding · billing-api', kw: 'pull request review 247 gst', href: '/review/sample', ic: 'pr' }),
  cmd({ id: 'c-ws', title: 'Switch workspace', sub: 'Kirana Labs, Personal', kw: 'workspace team personal org', act: 'ws', ic: 'ws', key: '⌘⇧O' }),
  cmd({ id: 'c-invite', title: 'Invite people to Kirana Labs', sub: 'By email, or let your domain join', kw: 'invite member add people', href: '/admin/members', ic: 'user' }),
  cmd({ id: 'c-share', title: 'Share this task', sub: 'A read-only link for people in Kirana Labs', kw: 'link copy share', href: '/share/upi-checkout', ic: 'share' }),
  cmd({ id: 'c-theme', title: 'Switch light or dark', sub: 'Uses the same setting on every screen', kw: 'theme dark light mode appearance', act: 'theme', ic: 'moon', key: '⌘⇧L' }),
  cmd({ id: 'c-inbox', title: 'Go to inbox', sub: '3 things waiting on you', kw: 'approvals questions', href: '/inbox', ic: 'inbox', key: 'G I' }),
  cmd({ id: 'c-board', title: 'Go to the board', sub: 'Everyone’s tasks this week', kw: 'kanban columns', href: '/board', ic: 'board', key: 'G B' }),
  cmd({ id: 'c-analytics', title: 'Go to analytics', sub: 'Pull requests, hours saved, review pass rate', kw: 'stats metrics', href: '/analytics', ic: 'chart', key: 'G A' }),
  cmd({ id: 'c-admin', title: 'Open the workspace overview', sub: 'Owners and admins', kw: 'admin console org settings organization', href: '/admin', ic: 'shield' }),
  cmd({ id: 'c-stop', title: 'Stop this task', sub: 'Add UPI payments at checkout · work so far is kept', kw: 'cancel halt pause', act: 'stop', ic: 'stop', danger: true }),
]
export const cmdById = (id: string) => CMDS.find((c) => c.id === id)!

/** The sample workspace's two rows on the switch-workspace page, and Create. */
export const sampleWs = (cur: 'team' | 'personal'): (WsEntry | CmdEntry)[] => [
  { type: 'wsrow', id: 'w1', title: 'Kirana Labs', sub: 'Team · 48 members · you are the owner', kw: '', cur: cur === 'team', ws: 'team' },
  { type: 'wsrow', id: 'w2', title: 'Personal', sub: 'Pro · just you', kw: '', cur: cur === 'personal', ws: 'personal' },
  CREATE_WS,
]
export const CREATE_WS: CmdEntry = { type: 'cmd', id: 'w3', title: 'Create a workspace', sub: 'For another company or a side project', kw: '', href: '/workspace/new', ic: 'plus' }

export type Scope = 'all' | Entry['type']
export const SCOPES: [Scope, string][] = [
  ['all', 'All'],
  ['task', 'Tasks'],
  ['repo', 'Repositories'],
  ['person', 'People'],
  ['setting', 'Settings'],
  ['cmd', 'Commands'],
]
export const SECN: Record<Entry['type'], string> = { task: 'Tasks', repo: 'Repositories', person: 'People', setting: 'Settings', cmd: 'Commands' }

/** Words that point at a repository, for turning a sentence into a task. */
export const HINTS: Record<string, string[]> = {
  'billing-api': ['invoice', 'invoices', 'billing', 'gst', 'payment', 'payments', 'webhook', 'webhooks', 'refund', 'refunds', 'tax', 'rounding', 'gateway', 'payout'],
  'kirana-app': ['checkout', 'cart', 'login', 'upi', 'android', 'hindi', 'shopper', 'basket', 'coupon', 'wishlist'],
  'dukaan-web': ['dashboard', 'seller', 'sellers', 'react', 'catalog', 'inventory'],
  'ride-share-server': ['driver', 'drivers', 'ride', 'rides', 'eta', 'tracker', 'trip', 'trips', 'matching'],
  'design-system': ['button', 'buttons', 'token', 'tokens', 'theme', 'colour', 'color', 'focus', 'component', 'components', 'icon', 'icons'],
  'data-pipelines': ['pipeline', 'pipelines', 'rollup', 'etl', 'partition', 'report', 'reports', 'nightly', 'warehouse', 'query', 'queries'],
}
