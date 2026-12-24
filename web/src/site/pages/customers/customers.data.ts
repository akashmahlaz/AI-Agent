/** The example teams for the Tuesday timeline and the stories. All illustrative. */

/** [start, end, label, kind] in hours of the day. */
export type PeopleBlock = readonly [number, number, string, ('focus' | 'rev')?]
/** [start hour, [plan, code, test, review] minutes, title, outcome, lane]. */
export type AgentTask = readonly [number, readonly [number, number, number, number], string, string, number]

export type Team = {
  tab: string
  title: string
  sub: string
  people: readonly PeopleBlock[]
  tasks: readonly AgentTask[]
  sum: readonly [string, string][]
}

export const DAY_START = 9
export const DAY_END = 18

export const TEAMS: readonly Team[] = [
  {
    tab: 'Product team',
    title: 'Example product team · 6 people',
    sub: 'kirana-app, dukaan-web, billing-api',
    people: [[9.1, 9.72, 'Stand-up'], [9.75, 12.5, 'Feature work', 'focus'], [13.25, 14, 'Design review'], [14, 16.5, 'Feature work', 'focus'], [16.5, 17.25, 'Reviews', 'rev']],
    tasks: [
      [9.8, [1, 7, 4, 2], 'Fix the flaky login test', '200 runs pass · PR opened 10:20', 0],
      [9.85, [2, 9, 3, 2], 'Hindi language menu', '+186 −12 · PR opened 16:40', 1],
      [10.4, [1, 5, 3, 1], 'Invoice GST rounding', '+41 −9 · merged', 2],
      [11.2, [2, 6, 4, 2], 'Add UPI payments at checkout', '212 tests passed · PR opened 16:45', 0],
      [14.2, [1, 4, 2, 1], 'Empty-cart illustration', 'Asked one question · PR opened 16:50', 1],
      [15, [2, 8, 5, 2], 'Faster search index', '+302 −140 · review requested', 2],
    ],
    sum: [['6', 'tasks handed off'], ['5', 'pull requests opened by 17:00'], ['~1 h', 'of people time on review']],
  },
  {
    tab: 'Platform team',
    title: 'Example platform team · 5 people',
    sub: '40 services, 6 shared libraries',
    people: [[9, 9.5, 'Triage'], [9.5, 10, 'Upgrade'], [10, 12, 'Roadmap work', 'focus'], [13, 15.5, 'Review upgrades', 'rev'], [15.5, 17.5, 'Roadmap work', 'focus']],
    tasks: [
      [10, [2, 6, 7, 2], 'Patch http client · 12 services', '12 PRs opened', 0],
      [10.05, [2, 7, 8, 2], 'Patch http client · 14 services', '13 PRs opened, 1 needs a person', 1],
      [10.1, [3, 8, 9, 3], 'Patch http client · 14 services', '13 PRs opened, 1 needs a person', 2],
      [13.4, [2, 9, 6, 2], 'Hand-written fix · ledger-svc', 'Planner flagged old API · PR opened', 0],
      [14, [1, 5, 4, 1], 'Remove deprecated flag · build tooling', 'merged', 1],
    ],
    sum: [['40', 'services patched in one day'], ['38', 'pull requests opened by the agents’ work'], ['2', 'changes that needed a person']],
  },
  {
    tab: 'Freelancer',
    title: 'Example freelancer · 1 person',
    sub: 'three client repositories',
    people: [[9, 9.75, 'Summaries', 'rev'], [10, 12.5, 'Client A project', 'focus'], [13.5, 14.5, 'Client call'], [14.5, 17, 'Client B project', 'focus'], [17.1, 17.9, 'Overnight']],
    tasks: [
      [9.1, [1, 3, 2, 1], 'Answer Tester: show price with tax', 'Unblocked · PR opened 9:40', 0],
      [11, [1, 6, 3, 2], 'Client A: booking form time zone', 'PR opened 11:30', 1],
      [14.6, [1, 4, 3, 1], 'Client C: fix menu rounding', 'PR opened 15:05', 0],
      [17.3, [2, 6, 3, 2], 'Client A: overnight requests', 'Runs while the laptop is closed', 1],
      [17.4, [2, 5, 4, 2], 'Client B: overnight requests', 'Runs while the laptop is closed', 2],
    ],
    sum: [['5', 'tasks, two of them overnight'], ['3', 'clients moved forward today'], ['0', 'evenings spent on triage']],
  },
  {
    tab: 'Open source',
    title: 'Example open source maintainers · 2 people',
    sub: 'a date and time library',
    people: [[9, 9.5, 'Issues'], [12.5, 13, 'Reviews', 'rev'], [17, 17.75, 'Merge', 'rev']],
    tasks: [
      [9.4, [1, 2, 6, 1], '#2214 reproduce DST gap', 'Failing test written', 0],
      [9.45, [1, 2, 7, 1], '#2221 reproduce "24:00"', 'Couldn’t reproduce · reply drafted', 1],
      [9.5, [1, 5, 4, 2], '#2219 ISO week at year end', 'Fixed · PR opened 10:05', 2],
      [10.2, [1, 8, 5, 3], '#2214 fix DST gap', 'Fixed with regression test', 0],
      [13, [1, 4, 3, 2], 'Docs: clarify parse options', 'PR opened 13:20', 1],
    ],
    sum: [['3', 'bug reports investigated before lunch'], ['2', 'fixes ready to merge'], ['1', 'report closed with a clear reason']],
  },
]

export type MiniRow = { text: string; small: string; state: 'done' | 'spin' | 'idle'; spin?: string }

export type Story = {
  id: string
  flip?: boolean
  dot: string
  label: string
  title: string
  kick: string
  before: string
  now: string[]
  changed: [string, string][]
  setup: [string, string][]
  paint: 'p1' | 'p2' | 'p3' | 'p4'
  mini: MiniRow[]
}

export const STORIES: readonly Story[] = [
  {
    id: 'product-team',
    dot: '#ffbfa3',
    label: 'Example team · Product',
    title: 'Six people, one grocery app, a backlog that finally moves',
    kick: 'A small startup building a grocery ordering app for neighbourhood shops. Two mobile engineers, two web, one backend, one founder who still writes code on weekends.',
    before:
      'The roadmap was always full, so small things waited: a test that failed one run in ten, rounding on tax invoices, a language menu that customers kept asking for. Each was an hour of work, and nobody had the hour.',
    now: [
      "Each morning's stand-up ends with every engineer handing one small task to the agents before they start their own work.",
      'Tasks always start on a fresh branch, so nothing collides with the feature work in progress.',
      'The Tester\'s edge cases became their habit too: the team now asks for "India, the US and a returning customer" by default.',
    ],
    changed: [
      ['~4', 'small fixes merged per person each week'],
      ['16 min', 'median time from task to review'],
      ['0', 'flaky tests left in the main suite'],
    ],
    setup: [
      ['Plan', 'Team, 6 members'],
      ['Repositories', 'kirana-app, dukaan-web, billing-api'],
      ['Typical tasks', 'Flaky tests, small features, translations, invoice fixes'],
      ['Mode', 'Auto for most tasks, Deep for payments'],
    ],
    paint: 'p1',
    mini: [
      { text: 'Add UPI payments at checkout', small: '12m', state: 'spin' },
      { text: 'Hindi language menu', small: '+186 −12', state: 'done' },
      { text: 'Invoice GST rounding', small: '+41 −9', state: 'done' },
      { text: 'Fix the flaky login test', small: '+96 −31', state: 'done' },
    ],
  },
  {
    id: 'platform-team',
    flip: true,
    dot: '#aebfff',
    label: 'Example team · Platform',
    title: 'Forty services, kept current without a migration week',
    kick: 'A platform team of five at a payments company. They own the shared libraries, the build tooling and the upgrade path for forty services written by other teams.',
    before:
      'Dependency upgrades came in waves. A security advisory would land, and the team would spend a week opening the same pull request forty times, chasing service owners for review.',
    now: [
      'One engineer writes the upgrade once, then starts the same task across every affected repository in parallel.',
      'The Planner reads each service first, so the two that pin an old API get a different change instead of a broken build.',
      'Admins keep approved model providers on and parallel limits high; the audit log shows every command each agent ran.',
    ],
    changed: [
      ['1 day', 'to roll an advisory fix to all services'],
      ['40', 'workspaces running at once at peak'],
      ['2', 'services needing a hand-written change'],
    ],
    setup: [
      ['Plan', 'Enterprise, single sign-on'],
      ['Repositories', '40 services, 6 shared libraries'],
      ['Typical tasks', 'Upgrades, security patches, deprecation clean-up'],
      ['Policy', 'Second approval before a pull request'],
    ],
    paint: 'p3',
    mini: [
      { text: 'Patch http client in ledger-svc', small: 'passed', state: 'done' },
      { text: 'Patch http client in payouts-svc', small: 'passed', state: 'done' },
      { text: 'Patch http client in fx-rates', small: '9m', state: 'spin' },
      { text: 'Patch http client in kyc-gateway', small: '4m', state: 'spin', spin: '#7a8cff' },
    ],
  },
  {
    id: 'freelancer',
    dot: '#ffb0cb',
    label: 'Example team · Freelancer',
    title: 'One developer, three clients, three time zones',
    kick: 'An independent developer who builds and maintains web apps for small businesses, with clients several hours ahead and behind.',
    before:
      'Client requests arrived overnight. Mornings went to triage, afternoons to fixes, and evenings to the client in the next time zone. Bigger work kept slipping to weekends.',
    now: [
      "Before signing off, they start a task for each client's overnight requests. The laptop closes; the workspaces keep going.",
      "Each client's code lives in its own workspace, so one project never sees another.",
      'Over breakfast, they read the summaries on their phone, answer the one question the Tester asked, and open the pull requests from a desk.',
    ],
    changed: [
      ['Morning', 'is review time, not triage time'],
      ['3', 'tasks running overnight, one per client'],
      ['Free', 'weekends, most of the time'],
    ],
    setup: [
      ['Plan', 'Pro, billed yearly'],
      ['Repositories', 'One per client'],
      ['Typical tasks', 'Client bug reports, content changes, small features'],
      ['Apps', 'Web on the desk, phone everywhere else'],
    ],
    paint: 'p4',
    mini: [
      { text: 'Booking form: add time zone', small: 'ready', state: 'done' },
      { text: 'Fix menu prices rounding', small: 'ready', state: 'done' },
      { text: 'Tester is asking a question', small: 'needs you', state: 'spin', spin: '#ff5c8a' },
    ],
  },
  {
    id: 'open-source',
    flip: true,
    dot: '#a9dcbb',
    label: 'Example team · Open source',
    title: 'A maintainer who turns bug reports into failing tests',
    kick: 'Two volunteer maintainers of a popular date and time library, with an issue tracker that grows faster than their evenings allow.',
    before: 'Most bug reports were real but hard to reproduce. Reading each one, writing a test case and finding the cause took longer than the fix itself.',
    now: [
      "For each new report, they start a task that asks for a failing test first. If the Tester can't reproduce it, that answer goes back on the issue.",
      "When it can, the Coder fixes it and the Reviewer checks the change against the project's contribution guide.",
      'The maintainers still decide what\'s merged. They just start from a reproduced bug and a proposed fix.',
    ],
    changed: [
      ['~60%', 'of reports reproduced automatically'],
      ['Weeks', 'to days for a typical bug fix'],
      ['Free', 'Pro, through the open source programme'],
    ],
    setup: [
      ['Plan', 'Pro, open source programme'],
      ['Repositories', 'The library and its docs site'],
      ['Typical tasks', 'Reproduce a report, fix, add a regression test'],
      ['Instructions', '"Always write the failing test first"'],
    ],
    paint: 'p2',
    mini: [
      { text: '#2214 DST gap in Pacific/Auckland', small: 'reproduced', state: 'done' },
      { text: '#2219 ISO week at year end', small: 'fixed', state: 'done' },
      { text: '#2221 Parse "24:00"', small: "can't reproduce", state: 'idle' },
    ],
  },
]

export const PATTERNS: readonly [string, string][] = [
  ['They hand off small, clear tasks first', 'A flaky test or a one-screen feature builds trust quickly. Bigger tasks come once the team knows how the agents think.'],
  ['They write instructions once', 'Code style, test commands and "never touch this folder" go into the repository\'s instructions, so every task starts knowing them.'],
  ["They review like it's a colleague's work", "Reading the summary, the tests and the Reviewer's notes, then asking for changes in plain words. Never merging unread."],
  ['They run tasks in parallel', 'Three small tasks at once usually finish sooner than one large one, and are easier to review.'],
]
