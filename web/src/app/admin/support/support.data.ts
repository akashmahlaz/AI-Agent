// The support page's sample content (design: support.html): severities and
// who replies by when, the case files a task brings with it, and the
// tickets. support.api.ts fills these with the live workspace's own while
// the live state shows.

export type Sev = '1' | '2' | '3' | '4'

export const SEVS: { v: Sev; color: string; d: string }[] = [
  { v: '1', color: 'var(--del)', d: 'Agents down for everyone, or data exposed' },
  { v: '2', color: '#f0883e', d: 'Broken for a team, no easy way around it' },
  { v: '3', color: 'var(--blue)', d: "Something's wrong, but there's a workaround" },
  { v: '4', color: 'var(--faint)', d: 'A question or a request' },
]

/** First reply targets: [severity, what, target]. */
export const TARGETS: [Sev, string, string][] = [
  ['1', 'Agents down, or data exposed', '1 hour'],
  ['2', 'Broken for a team', '4 hours'],
  ['3', 'Has a workaround', '1 day'],
  ['4', 'Question or request', '2 days'],
]

export interface ReplyPromise {
  /** Who replies, as initials: Tunde (on call) or Lena (your engineer) in the sample. */
  who: string
  t: string
  s: string
  when: string
  whenSub: string
}
export const PROMISES: Record<Sev, ReplyPromise> = {
  '1': { who: 'TA', t: 'Tunde will reply by 11:40 today', s: 'Sev 1 pages the on-call engineer straight away, holiday or not.', when: '≤ 1h', whenSub: 'any day, any hour' },
  '2': { who: 'TA', t: 'Tunde will reply by 14:40 today', s: 'Lena is off for the holiday. Sev 1 and 2 go to whoever is on call.', when: '≤ 4h', whenSub: 'business hours' },
  '3': { who: 'LH', t: 'Lena will reply by Monday, 10:40', s: 'Today is a holiday for Lena, so the clock starts Monday morning.', when: '≤ 1 day', whenSub: 'business day' },
  '4': { who: 'LH', t: 'Lena will reply by Tuesday, 10:40', s: 'Questions get a considered answer, often with a link to the docs.', when: '≤ 2 days', whenSub: 'business days' },
}

/** The support engineers and their avatar colours ('' is the default .av.sup). */
export const SUPPORT: Record<string, { ini: string; bg: string }> = {
  'Lena Hoffmann': { ini: 'LH', bg: '' },
  'Tunde Adeyemi': { ini: 'TA', bg: 'linear-gradient(135deg,#a8e6cf,#8fb8ff)' },
}
export const TUNDE_BG = SUPPORT['Tunde Adeyemi']!.bg

export type ItemIcon = 'task' | 'repo' | 'box' | 'agents' | 'log'
/** A case file line: icon, title, detail, and on the right a note, the agent marks or the log preview. */
export interface CaseItem {
  i: ItemIcon
  b: string
  s: string
  x: string | 'agents' | 'show'
  /** The server's name for the line (live case files), sent back for the lines kept. */
  k?: string
}
/** A log line: text, an error stretch or a sealed secret. */
export type LogPart = string | { err: string } | { sealed: true }
export interface CaseFile {
  t: string
  items: CaseItem[]
  log?: LogPart[][]
}

export type Affected = 'gst' | 'upi' | 'login' | 'react' | 'repo' | 'none'
export const AFFECTED: [Affected, string][] = [
  ['gst', 'Retry the failed GST migration · billing-api · running 18 min'],
  ['upi', 'Add UPI payments at checkout · kirana-app · running'],
  ['login', 'Fix the flaky login test · kirana-app · running'],
  ['react', 'Upgrade to React 19 · dukaan-web · running'],
  ['repo', 'A repository, not one task'],
  ['none', 'Nothing specific'],
]
export const SUPPORT_REPOS = ['billing-api', 'kirana-app', 'dukaan-web', 'ride-share-server', 'design-system', 'data-pipelines']

const S = { sealed: true } as const
export const CASES: Record<'gst' | 'upi' | 'login' | 'react', CaseFile> = {
  gst: {
    t: 'Retry the failed GST migration',
    items: [
      { i: 'task', b: 'Task', s: 'ta_8f21c · Retry the failed GST migration', x: 'started by ci-bot, 10:22' },
      { i: 'repo', b: 'billing-api', s: 'branch lc/gst-migration-retry · base main@4e1a9c2', x: '' },
      { i: 'box', b: 'Sandbox', s: 'sb_19ad · no network except the allowlist', x: '18 min' },
      { i: 'agents', b: 'Agent timeline', s: 'Planner done · Coder stuck at “installing”', x: 'agents' },
      { i: 'log', b: 'Last 40 lines of output', s: 'setup.log · 2 secrets sealed', x: 'show' },
    ],
    log: [
      ['10:38:02 $ pip install -r requirements.txt'],
      ['10:38:04 Collecting razorpay==1.4.2'],
      ['10:38:34 ', { err: "WARNING: Retrying after connection broken by 'NewConnectionError': api.razorpay.example" }],
      ['10:38:35 env: RAZORPAY_KEY_SECRET=', S],
      ['10:38:35 env: DATABASE_URL=', S],
      ['10:39:05 ', { err: 'WARNING: Retrying (Retry(total=3)) api.razorpay.example' }],
      ['10:40:11 still installing…'],
    ],
  },
  upi: {
    t: 'Add UPI payments at checkout',
    items: [
      { i: 'task', b: 'Task', s: 'ta_7c03e · Add UPI payments at checkout', x: 'Meera Iyer, 10:28' },
      { i: 'repo', b: 'kirana-app', s: 'branch lc/upi-checkout · base main@a90b11f', x: '' },
      { i: 'box', b: 'Sandbox', s: 'sb_2a7f · no network', x: '12 min' },
      { i: 'agents', b: 'Agent timeline', s: 'Planner done · Coder writing · Tester waiting', x: 'agents' },
      { i: 'log', b: 'Last 40 lines of output', s: 'agent.log · nothing sealed', x: 'show' },
    ],
    log: [['10:36:40 Coder: editing app/checkout/UpiSheet.kt'], ['10:37:12 Coder: 3 files changed'], ['10:39:58 Tester: waiting for Coder']],
  },
  login: {
    t: 'Fix the flaky login test',
    items: [
      { i: 'task', b: 'Task', s: 'ta_6b9d1 · Fix the flaky login test', x: 'Rahul Verma, 10:36' },
      { i: 'repo', b: 'kirana-app', s: 'branch lc/flaky-login · base main@a90b11f', x: '' },
      { i: 'box', b: 'Sandbox', s: 'sb_3c10 · no network', x: '4 min' },
      { i: 'agents', b: 'Agent timeline', s: 'Tester rerunning LoginTest 20 times', x: 'agents' },
      { i: 'log', b: 'Last 40 lines of output', s: 'test.log · nothing sealed', x: 'show' },
    ],
    log: [['10:39:10 LoginTest > signsInWithOtp PASSED (run 7 of 20)'], ['10:39:41 LoginTest > signsInWithOtp ', { err: 'FAILED' }, ' (run 8 of 20): timeout after 5000 ms']],
  },
  react: {
    t: 'Upgrade to React 19',
    items: [
      { i: 'task', b: 'Task', s: 'ta_5e47a · Upgrade to React 19', x: 'Daniel Okafor, 10:19' },
      { i: 'repo', b: 'dukaan-web', s: 'branch lc/react-19 · base main@77c2d08', x: '' },
      { i: 'box', b: 'Sandbox', s: 'sb_4d88 · no network', x: '21 min' },
      { i: 'agents', b: 'Agent timeline', s: 'Coder fixing 14 type errors', x: 'agents' },
      { i: 'log', b: 'Last 40 lines of output', s: 'build.log · 1 secret sealed', x: 'show' },
    ],
    log: [['10:35:01 tsc: 14 errors in 6 files'], ['10:35:02 env: NEXT_PUBLIC_MAPS_KEY=', S]],
  },
}

/** The case file for a whole repository. */
export const repoCase = (r: string): CaseFile => ({
  t: r,
  items: [
    { i: 'repo', b: r, s: 'default branch main · 3 tasks this week', x: '' },
    { i: 'box', b: 'Environment', s: 'setup commands, allowlist and base image', x: '' },
    { i: 'task', b: 'Recent tasks', s: 'the last 5 tasks and how they ended', x: '' },
    { i: 'log', b: 'Policy for this repository', s: 'what agents may do here', x: '' },
  ],
})

/** A message paragraph: text with inline code and line breaks. */
export type Para = (string | { code: string } | { br: true })[]
export type Msg = { who: 'sys'; at: string; text: string } | { who: string; at: string; body: Para[]; att?: string }

export interface Ticket {
  id: string
  /** The server's id (live tickets). */
  key?: string
  sev: Sev
  t: string
  by: string
  when: string
  st: 'Waiting on us' | 'Waiting on you' | 'Solved'
  open: boolean
  repo?: string
  msgs: Msg[]
}

const sys = (at: string, text: string): Msg => ({ who: 'sys', at, text })

export const TICKETS: Ticket[] = [
  {
    id: 'T-2041',
    sev: '2',
    t: 'Coder agent stuck installing on billing-api',
    by: 'Meera Iyer',
    when: '2h ago',
    st: 'Waiting on us',
    open: true,
    repo: 'billing-api',
    msgs: [
      {
        who: 'Meera Iyer',
        at: '08:36',
        body: [['The nightly retry task has been on “installing” for over 15 minutes. It normally takes two. We added ', { code: 'api.razorpay.example' }, ' to the allowlist this morning.']],
        att: 'case-file · ta_31e0b · 4 items',
      },
      sys('08:36', 'Sev 2 · first reply target 12:36'),
      {
        who: 'Tunde Adeyemi',
        at: '09:02',
        body: [
          ['Thanks Meera, the case file had what I needed. The sandbox started at 05:58, before Aisha added the allowlist entry at 06:40, so it still has the old list and pip keeps retrying.'],
          ['Stopping and restarting the task picks up the new list. I’ve also asked the team to let running sandboxes see allowlist changes, and I’ll update you here when that ships.'],
        ],
      },
      { who: 'Meera Iyer', at: '09:10', body: [['Restarted, it’s through setup now. Leaving this open for the fix.']] },
    ],
  },
  {
    id: 'T-2037',
    sev: '3',
    t: 'Tester ran against an old snapshot in the Hindi menu task',
    by: 'Akashdeep',
    when: 'Yesterday',
    st: 'Waiting on you',
    open: true,
    repo: 'kirana-app',
    msgs: [
      { who: 'Akashdeep', at: 'Dec 24, 16:20', body: [['Tests passed but the screenshots show the English menu. Looks like the Tester used an older build.']], att: 'case-file · ta_29c4f · 5 items' },
      {
        who: 'Lena Hoffmann',
        at: 'Dec 24, 17:05',
        body: [
          [
            'You’re right: the Tester reused a cached build from before the Coder’s last commit. Could you run the task once more with “fresh build” on? If the screenshots are right this time, I’ll know it’s the cache and not the strings.',
          ],
        ],
      },
    ],
  },
  {
    id: 'T-2029',
    sev: '4',
    t: 'Can a service account approve a pull request?',
    by: 'Wei Chen',
    when: 'Dec 20',
    st: 'Solved',
    open: false,
    msgs: [
      { who: 'Wei Chen', at: 'Dec 19, 11:02', body: [['For release-bot, can it approve for Platform so releases don’t wait on a person?']] },
      {
        who: 'Lena Hoffmann',
        at: 'Dec 19, 13:40',
        body: [
          [
            'No, and on purpose: approvals and pull requests always come from a person. release-bot can start the task and draft the notes; a Release manager can then sign off in one click from their Inbox.',
          ],
        ],
      },
      sys('Dec 20', 'Marked solved by Wei Chen'),
    ],
  },
  {
    id: 'T-2016',
    sev: '1',
    t: 'Tasks not starting for Platform',
    by: 'Rohan Das',
    when: 'Dec 11',
    st: 'Solved',
    open: false,
    msgs: [
      { who: 'Rohan Das', at: 'Dec 11, 14:07', body: [['Nobody in Platform can start a task. “Queued” forever.']] },
      { who: 'Tunde Adeyemi', at: 'Dec 11, 14:15', body: [['Confirmed, it’s on our side and on the status page. Running tasks are fine; new ones are queued, not lost.']] },
      sys('Dec 11, 14:38', 'Resolved · incident write-up on the status page'),
    ],
  },
  {
    id: 'T-1998',
    sev: '3',
    t: 'SCIM didn’t remove a suspended person from Payments',
    by: 'Aisha Bello',
    when: 'Dec 3',
    st: 'Solved',
    open: false,
    msgs: [
      { who: 'Aisha Bello', at: 'Dec 2, 10:00', body: [['Suspended in Okta, still listed in Payments here.']] },
      { who: 'Lena Hoffmann', at: 'Dec 2, 12:30', body: [['Okta sends a deactivate, not a group change, so the group stayed. Fixed on our side: suspended people now leave their groups too.']] },
      sys('Dec 3', 'Marked solved by Aisha Bello'),
    ],
  },
]

/** Fresh copies (the page changes its own). */
export const freshTickets = (): Ticket[] => TICKETS.map((t) => ({ ...t, msgs: [...t.msgs] }))
