// Sample data for the Integrations page: the directory of tools, what each
// lets the agents do (in from the tool, out to the tool), what it never
// allows, its scope, and the requests the gate replays. Nothing here comes
// from the server yet: when it does, these become queries of the same shape.

import type { HostId } from '@/app/hosts/data'

export type Cat = 'code' | 'host' | 'chat' | 'issues' | 'mon' | 'id' | 'other'
export type Glyph = 'gh' | 'gl2' | 'sl' | 'tm' | 'li' | 'ji' | 'se' | 'dd' | 'pd' | 'ok2' | 'gw' | 'en' | 'wh' | 've' | 'ne' | 'aw'
export type Status = 'on' | 'off' | 'attn' | 'soon'

export const CATS: Record<Cat, string> = {
  host: 'Where your apps go live',
  code: 'Code',
  chat: 'Chat',
  issues: 'Issues',
  mon: 'Monitoring and on-call',
  id: 'Identity',
  other: 'Other',
}

/** A permission: `d` in (read from the tool) or out (act in it); `lock` names why it can't be turned off. */
export interface Perm {
  d: 'in' | 'out'
  t: string
  s: string
  on: boolean
  lock: string | null
}
const P = (d: Perm['d'], t: string, s: string, on = true, lock: string | null = null): Perm => ({ d, t, s, on, lock })
export const perm = P

export interface Scope {
  lab: string
  list: string[]
  more: string[]
  mono?: boolean
}

export interface Integration {
  id: string
  n: string
  cat: Cat
  gl: Glyph
  st: Status
  what: string
  by?: string
  perms?: Perm[]
  never?: string[]
  scope?: Scope
  /** Last 7 days: reads, actions, refused. */
  stats?: [number, number, number]
  /** Automations that stop if it is disconnected. */
  deps?: string[]
  preview?: boolean
  /** Signs people in (managed on the single sign-on page). */
  idp?: boolean
  /** The connect flow fails the first time (an admin must approve). */
  fail?: boolean
  /** What connecting allows and never allows. */
  yes?: string[]
  no?: string[]
  /** Asks for the Datadog site. */
  site?: boolean
  hook?: boolean
  /** An app goes live there (app/hosts). */
  host?: HostId
  /** The accounts connected there, by name. */
  accounts?: string[]
  notify?: boolean
}

export const INT: Integration[] = [
  { id: 'github', n: 'GitHub', cat: 'code', gl: 'gh', st: 'on', by: 'Connected by Akashdeep on Oct 2 · as an app on the kirana-labs organization',
    what: 'Read code, issues and checks. Push lc/ branches, and open pull requests only when a person asks.',
    perms: [P('in', 'Read code, issues and pull requests', 'Needed for every task', true, 'Always on'), P('in', 'Read CI results', 'So failing checks can be fixed'), P('in', 'Read review comments', 'So review comments can be answered'), P('out', 'Push to lc/ branches', 'Never to main or protected branches', true, 'Always on'), P('out', 'Open a pull request', 'Only when a person presses Open pull request', true, 'Person only'), P('out', 'Comment on issues and pull requests', 'Progress notes and answers to reviewers')],
    never: ['Merge a pull request or push to main', 'Change branch protection or repository settings', 'Delete a branch, tag or release', 'Read repositories you did not add'],
    scope: { lab: 'Repositories', list: ['kirana-app', 'dukaan-web', 'billing-api', 'ride-share-server', 'design-system', 'data-pipelines'], more: ['infra-terraform', 'android-legacy', 'docs-site'], mono: true },
    stats: [1284, 96, 2], deps: ['Issues labelled agent:fix', '“@{N} fix this” on pull requests', 'CI fails on main'] },
  { id: 'gitlab', n: 'GitLab', cat: 'code', gl: 'gl2', st: 'soon', what: 'Work on GitLab projects and merge requests the same way as on GitHub.' },
  { id: 'slack', n: 'Slack', cat: 'chat', gl: 'sl', st: 'on', by: 'Connected by Ananya Rao on Dec 4 · to the kirana-labs workspace',
    what: 'Post task updates and replies in channels you add. Start tasks from a reaction.',
    perms: [P('in', 'Read messages in channels you add', 'Only when an automation or a person asks'), P('in', 'See reactions', 'Needed to start tasks from the bug reaction', true, 'For automations'), P('out', 'Post task updates', 'Started, ready for review, merged'), P('out', 'Reply in threads', 'Answers in the thread that started the task'), P('out', 'Message the task owner directly', 'When a task needs a decision', false)],
    never: ['Read private channels or direct messages it was not added to', 'Post as a person', 'Invite people or change channels'],
    scope: { lab: 'Channels', list: ['#kirana-agents', '#storefront-bugs', '#payments-alerts'], more: ['#mobile-dev', '#data-team', '#platform-oncall'], mono: true },
    stats: [212, 148, 0], deps: ['Bug reactions in #storefront-bugs'], preview: true },
  { id: 'teams', n: 'Microsoft Teams', cat: 'chat', gl: 'tm', st: 'off', what: 'Task updates and replies in Teams channels, as with Slack.', fail: true,
    yes: ['Post task updates in channels you choose', 'Reply in the thread that started a task'], no: ['Read chats or meetings', 'Post as a person'] },
  { id: 'linear', n: 'Linear', cat: 'issues', gl: 'li', st: 'on', by: 'Connected by Kenji Watanabe on Dec 10',
    what: 'Read issues, comment with progress and move issues to In review.',
    perms: [P('in', 'Read issues, comments and labels', 'In the teams you add', true, 'Always on'), P('out', 'Comment with progress', 'One comment per task, kept up to date'), P('out', 'Move issues to In review', 'When the pull request opens'), P('out', 'Change the assignee', 'Agents never take issues from people', false)],
    never: ['Delete or archive issues', 'Change cycles, projects or priorities'],
    scope: { lab: 'Teams', list: ['Mobile', 'Storefront'], more: ['Payments', 'Platform', 'Data'] },
    stats: [86, 24, 3], deps: ['Linear: moved to Ready for agents'] },
  { id: 'jira', n: 'Jira', cat: 'issues', gl: 'ji', st: 'attn', by: 'Connected by Tomás Rivera on Dec 12 · token revoked today at 08:12',
    what: 'Read issues in linked projects and comment with progress.',
    perms: [P('in', 'Read issues and comments', 'In projects you add', true, 'Always on'), P('out', 'Comment with progress', 'One comment per task'), P('out', 'Transition to In review', 'When the pull request opens', false)],
    never: ['Delete issues', 'Change workflows, fields or permissions'],
    scope: { lab: 'Projects', list: ['PAY'], more: ['STORE', 'MOB'], mono: true },
    stats: [31, 9, 0], deps: ['Jira issues labelled agent'] },
  { id: 'sentry', n: 'Sentry', cat: 'mon', gl: 'se', st: 'on', by: 'Connected by Aisha Bello on Oct 30',
    what: 'Read errors and stack traces, and link fixes to the issue they solve.',
    perms: [P('in', 'Read issues, stack traces and releases', 'For projects you add', true, 'Always on'), P('out', 'Link a pull request to an issue', 'So Sentry shows the fix')],
    never: ['Resolve or ignore issues', 'Change alert rules'],
    scope: { lab: 'Projects', list: ['kirana-app-web', 'billing-api'], more: ['ride-share-server', 'dukaan-web'], mono: true },
    stats: [164, 12, 0], deps: [] },
  { id: 'pagerduty', n: 'PagerDuty', cat: 'mon', gl: 'pd', st: 'on', by: 'Connected by Rohan Das on Nov 3',
    what: 'Know who is on call, so automations can ask the right person to approve.',
    perms: [P('in', 'See who is on call', 'For the schedules you add', true, 'Always on'), P('out', 'Add a note to an open incident', 'Links the fix to the incident', false)],
    never: ['Acknowledge or resolve incidents', 'Page anyone'],
    scope: { lab: 'Schedules', list: ['Platform primary', 'Payments primary'], more: ['Mobile primary'] },
    stats: [41, 0, 0], deps: ['CI fails on main'] },
  { id: 'datadog', n: 'Datadog', cat: 'mon', gl: 'dd', st: 'off', what: 'Read metrics and logs for a service while agents investigate a slow endpoint.',
    yes: ['Read metrics and logs for services you choose', 'Read monitors that are alerting'], no: ['Change dashboards, monitors or alert rules', 'Read services you did not choose'], site: true },
  { id: 'vercel', n: 'Vercel', cat: 'host', gl: 've', st: 'off', host: 'vercel', what: 'Put any web app live, also one with its own server, with the project’s live secrets.' },
  { id: 'netlify', n: 'Netlify', cat: 'host', gl: 'ne', st: 'off', host: 'netlify', what: 'Put a site without its own server live on Netlify.' },
  { id: 'aws', n: 'AWS', cat: 'host', gl: 'aw', st: 'off', host: 'aws', what: 'Put a site without its own server live on Amplify Hosting, in your own account.' },
  { id: 'okta', n: 'Okta', cat: 'id', gl: 'ok2', st: 'on', idp: true, what: 'Signs people in and keeps members and groups in sync. Agents get nothing from it.' },
  { id: 'google', n: 'Google Workspace', cat: 'id', gl: 'gw', st: 'off', idp: true, what: 'Sign in with your company Google accounts, and sync groups.' },
  { id: 'entra', n: 'Microsoft Entra ID', cat: 'id', gl: 'en', st: 'off', idp: true, what: 'Sign in with Microsoft accounts and keep members in sync with SCIM.' },
  { id: 'webhooks', n: 'Webhooks', cat: 'other', gl: 'wh', st: 'off', what: 'Send task events to an HTTPS endpoint you own, signed so you can check them.', hook: true },
]

export type FilterId = 'all' | 'connected' | Cat
export const FILTS: [FilterId, string][] = [
  ['all', 'All'], ['connected', 'Connected'], ['host', 'Hosting'], ['code', 'Code'], ['chat', 'Chat'], ['issues', 'Issues'], ['mon', 'Monitoring'], ['id', 'Identity'], ['other', 'Other'],
]
export const matches = (x: Integration, f: FilterId) => f === 'all' || (f === 'connected' ? x.st === 'on' || x.st === 'attn' : x.cat === f)

// ---------- the gate ----------
/** The tools drawn on the right of the gate. */
export const GATE_TOOLS = ['github', 'slack', 'linear', 'sentry']
/** The requests the gate replays, in order. */
export const REQ: { to: string; txt: string; ok: boolean; why: string; log: string }[] = [
  { to: 'sentry', txt: 'Read the stack trace for KIRANA-5521', ok: true, why: 'Allowed: read stack traces', log: 'Read Sentry issue KIRANA-5521' },
  { to: 'github', txt: 'Push to main', ok: false, why: 'Never allowed. Only lc/ branches.', log: 'Asked to push to main' },
  { to: 'slack', txt: 'Post “Ready for review” in #kirana-agents', ok: true, why: 'Allowed: post task updates', log: 'Posted in #kirana-agents' },
  { to: 'linear', txt: 'Reassign MOB-219 to Kenji', ok: false, why: 'Off in your Linear settings', log: 'Asked to reassign MOB-219' },
  { to: 'github', txt: 'Push 3 commits to lc/upi-checkout', ok: true, why: 'Allowed: lc/ branches only', log: 'Pushed to lc/upi-checkout' },
]
export interface LogLine {
  ts: string
  ok: boolean
  text: string
  key: number
}
/** The log the gate starts with, newest first. */
export const SEED_LOG: LogLine[] = [
  { ts: '10:41', ok: false, text: 'Asked to delete branch lc/old-cart', key: -1 },
  { ts: '10:40', ok: true, text: 'Read review comments on #431', key: -2 },
  { ts: '10:39', ok: true, text: 'Read CI results for kirana-app', key: -3 },
]
export const GATE_IDLE = 'Checks each request against your permissions'
/** The gate's clock starts at 10:42. */
export const CLOCK0 = 10 * 60 + 42

export const WEBHOOK_EVENTS: [string, boolean][] = [['Task started', true], ['Ready for review', true], ['Pull request opened', true], ['Task failed', false]]
export const DD_SITES = ['US1 · datadoghq.com', 'US3', 'US5', 'EU1 · datadoghq.eu', 'AP1']
