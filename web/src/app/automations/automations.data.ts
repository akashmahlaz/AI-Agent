// Sample data for the Automations page: the trigger vocabulary of the
// builder's sentence, the approvers, a past event per trigger for the dry
// run, and the workspace's seven automations. Nothing here comes from the
// server yet: when it does, these become queries of the same shape.

export type TrigId = 'label' | 'comment' | 'ci' | 'slack' | 'linear' | 'jira' | 'cron'
export type SrcId = 'gh' | 'ci' | 'sl' | 'li' | 'ji' | 'cl'
export type IconId = 'gh' | 'cm' | 'ci' | 'sl' | 'li' | 'ji' | 'cl'
export type AgentSet = 'PCTR' | 'PCT' | 'CTR' | 'CT' | 'P'
export type ApproverId = 'meera' | 'rohan' | 'trig' | 'oncall' | 'lead'
export type RunResult = 'ok' | 'wait' | 'fail' | 'skip' | 'run'

/**
 * A trigger. `say` is the builder's phrase and `plain` the list's, as
 * [text before, code, text after]; `short` is the automation's title.
 */
export interface Trigger {
  src: SrcId
  ic: IconId
  name: string
  desc: string
  param: string | null
  def?: string
  say: (p: string, name: string) => [string, string, string]
  plain: (p: string, name: string) => [string, string, string]
  short: (p: string, name: string) => string
}

export const TRIG: Record<TrigId, Trigger> = {
  label: {
    src: 'gh', ic: 'gh', name: 'An issue gets a label', desc: 'GitHub issues in the repository', param: 'Label', def: 'agent:fix',
    say: (p) => ['When an issue gets the label ', p, ''], plain: (p) => ['When an issue gets the label ', p, ''], short: (p) => `Issues labelled ${p}`,
  },
  comment: {
    src: 'gh', ic: 'cm', name: 'Someone comments on a pull request', desc: 'A comment that mentions the team', param: null,
    say: (_, n) => ['When someone comments ', `@${n} fix this`, ' on a pull request'], plain: (_, n) => ['When someone comments ', `@${n} fix this`, ' on a pull request'],
    short: (_, n) => `“@${n} fix this” on pull requests`,
  },
  ci: {
    src: 'ci', ic: 'ci', name: 'CI fails', desc: 'A required check fails on a branch', param: 'Branch', def: 'main',
    say: (p) => ['When CI fails on ', p, ''], plain: (p) => ['When CI fails on ', p, ''], short: (p) => `CI fails on ${p}`,
  },
  slack: {
    src: 'sl', ic: 'sl', name: 'A Slack message gets the bug reaction', desc: 'In a channel you choose', param: 'Channel', def: '#storefront-bugs',
    say: (p) => ['When a message in ', p, ' gets the bug reaction'], plain: (p) => ['When a message in ', p, ' gets the bug reaction in Slack'], short: (p) => `Bug reactions in ${p}`,
  },
  linear: {
    src: 'li', ic: 'li', name: 'A Linear issue changes state', desc: 'Moved to a state you choose', param: 'State', def: 'Ready for agents',
    say: (p) => ['When a Linear issue moves to ', p, ''], plain: (p) => ['When a Linear issue moves to ', p, ''], short: (p) => `Linear: moved to ${p}`,
  },
  jira: {
    src: 'ji', ic: 'ji', name: 'A Jira issue gets a label', desc: 'In projects linked to the repository', param: 'Label', def: 'agent',
    say: (p) => ['When a Jira issue gets the label ', p, ''], plain: (p) => ['When a Jira issue gets the label ', p, ''], short: (p) => `Jira issues labelled ${p}`,
  },
  cron: {
    src: 'cl', ic: 'cl', name: 'On a schedule', desc: 'Times are in Asia/Kolkata', param: 'When', def: 'Monday at 07:00',
    say: (p) => ['Every ', p, ''], plain: (p) => ['Every ', p, ''], short: (p) => `Every ${p}`,
  },
}

export const ANY = 'any repository'
export const PR_BRANCH = "the pull request's branch"
export const REPO_CHOICES = ['kirana-app', 'dukaan-web', 'billing-api', 'ride-share-server', 'design-system', 'data-pipelines', ANY]
export const BRANCHES = ['main', PR_BRANCH, 'develop', 'release/2026.12']

/** Agent sets: [who, verb, description]. */
export const AGS: Record<AgentSet, [string, string, string]> = {
  PCTR: ['the whole team', 'starts', 'Planner, Coder, Tester and Reviewer'],
  PCT: ['Planner, Coder and Tester', 'start', 'No review pass, for urgent fixes'],
  CTR: ['Coder, Tester and Reviewer', 'start', 'Skips planning, for small changes'],
  CT: ['Coder and Tester', 'start', 'Fastest, for routine updates'],
  P: ['the Planner alone', 'starts', 'Writes a plan and no code'],
}

export const APPR: Record<ApproverId, { t: string; av: string; g: string; sub: string }> = {
  meera: { t: 'Meera Iyer', av: 'M', g: 'g2', sub: 'Lead, Payments' },
  rohan: { t: 'Rohan Das', av: 'R', g: 'g3', sub: 'Lead, Platform' },
  trig: { t: 'whoever triggered it', av: '↺', g: 'g5', sub: 'The person who labelled, commented or reacted' },
  oncall: { t: 'the on-call engineer', av: '!', g: 'g4', sub: 'From PagerDuty, at the moment the run finishes' },
  lead: { t: "a lead of the repository's group", av: 'L', g: 'g3', sub: 'Any of them, from Members' },
}

/** A real past event per trigger, for the dry run. `week`: [tasks, hours] it would have used in 7 days. */
export const EV: Record<TrigId, { t: string; s: string; l: string | null; br: string; week: [number, number] }> = {
  label: { t: '#412 Cart total is off by ₹1 when two coupons apply', s: 'Opened by Ritu Sharma · label added yesterday, 16:20', l: 'agent:fix', br: 'lc/issue-412', week: [4, 5.2] },
  comment: { t: '#388 Date picker closes when the page scrolls', s: 'Daniel Okafor: “@{N} fix this, it only happens in Safari.”', l: null, br: 'dp/safari-scroll', week: [14, 9.8] },
  ci: { t: 'CI failed on main', s: 'test (invoices) · commit 8f3c1e2 by Aisha Bello · 2 days ago', l: 'failed', br: 'lc/fix-main-8f3c1e2', week: [2, 2.6] },
  slack: { t: 'Search shows nothing for “atta” on phones', s: 'Ananya Rao in #storefront-bugs · Tuesday 11:05', l: 'bug reaction', br: 'lc/search-atta', week: [6, 7.1] },
  linear: { t: 'MOB-219 Crash when switching language mid-checkout', s: 'Moved by Kenji Watanabe · Wednesday 09:40', l: 'Ready for agents', br: 'lc/mob-219', week: [3, 4.4] },
  jira: { t: 'PAY-88 Refund webhook is retried twice', s: 'Labelled by Tomás Rivera · Monday 14:12', l: 'agent', br: 'lc/pay-88', week: [2, 2.9] },
  cron: { t: 'Scheduled run', s: 'Last Monday, 07:00 IST', l: null, br: 'lc/security-updates', week: [1, 1.4] },
}

export const RES: Record<RunResult, string> = { ok: 'Pull request ready', wait: 'Waiting for approval', fail: 'Setup failed', skip: 'Skipped: daily limit', run: 'Running' }

/** A recent run: [when, item, who or why, result]. */
export type RecentRun = [string, string, string, RunResult, task?: string, why?: string]

export interface Automation {
  id: number
  /** The server's id, once it is the workspace's own. */
  uid?: string
  trig: TrigId
  p: string
  repo: string
  br: string
  ag: AgentSet
  appr: ApproverId
  on: boolean
  attn?: boolean
  /** Last runs, oldest first. */
  runs: RunResult[]
  week: number
  max: number
  hrs: number
  dup: boolean
  by: string
  at: string
  instr: string
  recent: RecentRun[]
}

const R = (s: string) => (s ? (s.split(' ') as RunResult[]) : [])

export const AUTOMATIONS: Automation[] = [
  {
    id: 1, trig: 'label', p: 'agent:fix', repo: 'kirana-app', br: 'main', ag: 'PCTR', appr: 'meera', on: true, runs: R('ok ok wait ok skip ok ok fail ok ok wait ok'), week: 12, max: 10, hrs: 2, dup: true, by: 'Meera Iyer', at: 'Nov 18',
    instr: 'Reproduce the bug from the issue first. Fix it with a test that fails before the fix. Keep the change under 300 lines; if it needs more, stop and post a plan on the issue instead.',
    recent: [['Today 11:02', '#431 Coupon field accepts spaces', 'Labelled by Ritu Sharma', 'wait'], ['Today 09:18', '#429 Wrong GST on gift cards', 'Labelled by Priya Nair', 'ok'], ['Yesterday 16:20', '#412 Cart total is off by ₹1', 'Labelled by Ritu Sharma', 'ok'], ['Yesterday 10:47', '#408 Order history paging', 'Labelled by Lukas Becker', 'fail']],
  },
  {
    id: 2, trig: 'comment', p: '', repo: ANY, br: PR_BRANCH, ag: 'CTR', appr: 'trig', on: true, runs: R('ok ok ok wait ok ok ok ok ok ok ok ok'), week: 14, max: 30, hrs: 1, dup: true, by: 'Akashdeep', at: 'Oct 2',
    instr: 'Read the comment and the review thread around it. Fix only what the comment asks for, push it as a new commit on the same pull request, and reply in the thread with what changed.',
    recent: [['Today 12:40', 'dukaan-web #388 Date picker on Safari', 'Daniel Okafor commented', 'ok'], ['Today 10:05', 'billing-api #201 Rename invoice fields', 'Sofia Marín commented', 'wait'], ['Yesterday 18:31', 'kirana-app #426 Empty state copy', 'Ritu Sharma commented', 'ok']],
  },
  {
    id: 3, trig: 'ci', p: 'main', repo: 'billing-api', br: 'main', ag: 'PCT', appr: 'oncall', on: true, runs: R('ok skip ok ok'), week: 2, max: 3, hrs: 1, dup: true, by: 'Rohan Das', at: 'Nov 3',
    instr: 'Find the commit that broke the build. If the fix is small, fix forward with a test. If it is not, prepare a revert and explain why in the pull request description.',
    recent: [['Monday 15:22', 'test (invoices) failed', 'Commit 8f3c1e2 by Aisha Bello', 'ok'], ['Monday 15:40', 'test (invoices) failed again', 'Same commit, run already open', 'skip'], ['Dec 19 08:02', 'lint failed', 'Commit 1a9d07c by Tomás Rivera', 'ok']],
  },
  {
    id: 4, trig: 'slack', p: '#storefront-bugs', repo: 'dukaan-web', br: 'main', ag: 'PCTR', appr: 'lead', on: true, runs: R('ok wait ok ok ok fail'), week: 6, max: 10, hrs: 2, dup: true, by: 'Ananya Rao', at: 'Dec 4',
    instr: 'Turn the message into a short bug report, reproduce it on the storefront, then fix it. Reply in the Slack thread with a link when the pull request is ready.',
    recent: [['Tuesday 11:05', 'Search shows nothing for “atta”', 'Reacted by Ananya Rao', 'ok'], ['Tuesday 09:51', 'Banner overlaps the cart on iPad', 'Reacted by Grace Mensah', 'wait'], ['Monday 17:14', 'Pincode check is slow', 'Reacted by Omar Haddad', 'fail']],
  },
  {
    id: 5, trig: 'linear', p: 'Ready for agents', repo: 'kirana-app', br: 'develop', ag: 'CTR', appr: 'rohan', on: true, runs: R('ok ok ok'), week: 3, max: 10, hrs: 2, dup: true, by: 'Kenji Watanabe', at: 'Dec 10',
    instr: 'Implement the issue as described. If the acceptance criteria are unclear, ask in the Linear issue before writing code.',
    recent: [['Wednesday 09:40', 'MOB-219 Crash when switching language', 'Moved by Kenji Watanabe', 'ok'], ['Dec 20 13:15', 'MOB-214 Haptics on add to cart', 'Moved by Kenji Watanabe', 'ok']],
  },
  {
    id: 6, trig: 'jira', p: 'agent', repo: 'billing-api', br: 'main', ag: 'PCTR', appr: 'meera', on: true, attn: true, runs: R('ok ok wait'), week: 2, max: 10, hrs: 2, dup: true, by: 'Tomás Rivera', at: 'Dec 12',
    instr: 'Start from the Jira description and its linked incidents. Add a regression test that names the issue key.',
    recent: [['Monday 14:12', 'PAY-88 Refund webhook is retried twice', 'Labelled by Tomás Rivera', 'ok'], ['Dec 21 10:30', 'PAY-84 Currency rounding in reports', 'Labelled by Meera Iyer', 'wait']],
  },
  {
    id: 7, trig: 'cron', p: 'Monday at 07:00', repo: 'data-pipelines', br: 'main', ag: 'CT', appr: 'rohan', on: false, runs: R('ok ok ok ok'), week: 0, max: 1, hrs: 2, dup: true, by: 'Rohan Das', at: 'Sep 29',
    instr: 'Update dependencies that have a security advisory. One pull request for all of them, with the advisory links in the description. Skip major versions.',
    recent: [['Dec 15 07:00', 'Weekly security updates', '3 packages updated', 'ok'], ['Dec 8 07:00', 'Weekly security updates', '1 package updated', 'ok']],
  },
]

/** What the builder starts from: a blank new automation, or one of the empty state's templates. */
export type Draft = Pick<Automation, 'trig' | 'p' | 'repo' | 'br' | 'ag' | 'appr'>
export const TEMPLATES: Record<'new' | 'label' | 'ci' | 'cron', { st: Draft; instr: string }> = {
  new: { st: { trig: 'label', p: 'agent:fix', repo: 'ride-share-server', br: 'main', ag: 'PCTR', appr: 'trig' }, instr: '' },
  label: { st: { trig: 'label', p: 'agent:fix', repo: 'ride-share-server', br: 'main', ag: 'PCTR', appr: 'trig' }, instr: '' },
  ci: {
    st: { trig: 'ci', p: 'main', repo: 'billing-api', br: 'main', ag: 'PCT', appr: 'oncall' },
    instr: 'Find the commit that broke the build and fix forward with a test, or prepare a revert if the fix is not small.',
  },
  cron: {
    st: { trig: 'cron', p: 'Monday at 07:00', repo: 'data-pipelines', br: 'main', ag: 'CT', appr: 'rohan' },
    instr: 'Update dependencies that have a security advisory, in one pull request, with the advisory links in the description.',
  },
}

export const STATS = { runs: 41, skipped: 9, prs: 17, people: 9, hours: '23.4', pool: '12,000' }

/** Capitalises the first letter. */
export const cap = (s: string) => s.replace(/^./, (c) => c.toUpperCase())
