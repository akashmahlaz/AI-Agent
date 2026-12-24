/** Every release, newest first, with what changed and a small picture of it. */

export const AREAS = [
  { id: 'agents', label: 'Agents', color: '#ffb894' },
  { id: 'review', label: 'Review', color: '#8fd6a8' },
  { id: 'workspaces', label: 'Workspaces', color: '#9fb6ff' },
  { id: 'mobile', label: 'Mobile', color: '#ff9fc0' },
  { id: 'api', label: 'API and GitHub', color: '#c3b2ff' },
] as const

export type Area = (typeof AREAS)[number]['id']
export const areaColor = (a: Area) => AREAS.find((x) => x.id === a)!.color

/** Text, or a link to another page of the site. */
export type Rich = (string | { text: string; to: '/status' | '/docs'; hash?: string })[]

/** The picture for each release; each one is drawn in visuals.tsx. */
export type Visual = 'review' | 'phone' | 'restart' | 'providers' | 'team' | 'branch' | 'api' | 'runs'

export type Release = {
  id: string
  version: string
  /** ISO date, YYYY-MM-DD. */
  date: string
  dateLabel: string
  area: Area
  /** The first tag carries the area's colour dot. */
  tags: string[]
  title: string
  body: Rich
  visual: Visual
  paint: 'p1' | 'p2' | 'p3' | 'p4'
  also: { kind: 'new' | 'imp' | 'fix'; text: Rich }[]
}

export const RELEASES: Release[] = [
  {
    id: 'v2-4', version: 'v2.4', date: '2026-12-18', dateLabel: '18 Dec 2026', area: 'review', tags: ['Review', 'Agents'],
    title: 'The Reviewer now reads every line, and can say no',
    body: ["The Reviewer used to leave a summary. Now it comments on the exact lines it is worried about, the way a careful colleague would, and it can block a task from reaching your review until the Coder answers. Most tasks still pass first time. The ones that don't are the ones you wanted caught."],
    visual: 'review', paint: 'p4',
    also: [
      { kind: 'new', text: ['Blocking reviews, with a reason you can read and overrule.'] },
      { kind: 'imp', text: ['Reviewer comments carry over into the pull request on GitHub.'] },
      { kind: 'fix', text: ['Long diffs no longer collapse unchanged files you had expanded.'] },
    ],
  },
  {
    id: 'v2-3', version: 'v2.3', date: '2026-12-04', dateLabel: '4 Dec 2026', area: 'mobile', tags: ['Mobile'],
    title: 'Steer from your phone, straight from the notification',
    body: ['When a task needs a decision, you get a notification you can answer without opening anything. Reply in a sentence, approve the plan, or pause the team. Your answer lands in the thread exactly as if you had typed it at your desk.'],
    visual: 'phone', paint: 'p2',
    also: [
      { kind: 'new', text: ['Reply, approve and pause from lock screen notifications.'] },
      { kind: 'imp', text: ['Notifications group by task, so four agents finishing at once is one alert.'] },
      { kind: 'fix', text: ['Diff view on small screens now wraps long lines instead of scrolling sideways.'] },
    ],
  },
  {
    id: 'v2-2', version: 'v2.2', date: '2026-11-20', dateLabel: '20 Nov 2026', area: 'workspaces', tags: ['Workspaces'],
    title: 'Workspaces that shrug off a restart',
    body: ['Workspaces now save their state continuously, not only when an agent finishes a step. If the machine underneath is restarted, the workspace comes back on another one where it left off, and the team carries on mid-sentence. You will mostly notice this by not noticing it.'],
    visual: 'restart', paint: 'p3',
    also: [
      { kind: 'new', text: ['Continuous workspace snapshots, kept for 14 days after the last change.'] },
      { kind: 'imp', text: ['Workspaces start 40% faster thanks to cached dependency layers.'] },
      { kind: 'fix', text: ['Slow workspace start-up in one region, see the ', { text: '14 Nov incident', to: '/status' }, '.'] },
    ],
  },
  {
    id: 'v2-1', version: 'v2.1', date: '2026-11-06', dateLabel: '6 Nov 2026', area: 'agents', tags: ['Agents', 'Providers'],
    title: 'Bring your own keys, then choose Auto, Fast or Deep',
    body: ['Add the model providers you already pay for, including your own self-hosted endpoint. Then stop thinking about which model to pick: choose how the work should feel and we route each step to the best fit your keys allow. Set it per task, or per role.'],
    visual: 'providers', paint: 'p1',
    also: [
      { kind: 'new', text: ['Per-task spend caps. A task that reaches its cap pauses and asks.'] },
      { kind: 'imp', text: ['Keys are encrypted at rest and never enter a workspace.'] },
    ],
  },
  {
    id: 'v2-0', version: 'v2.0', date: '2026-10-23', dateLabel: '23 Oct 2026', area: 'agents', tags: ['Agents', 'Major'],
    title: 'Agents now work as a team on one task',
    body: ['One agent doing everything made one kind of mistake over and over: it marked its own homework. Version 2.0 splits the job into four roles that share a workspace and check each other. A Planner, one or more Coders, a Tester and a Reviewer, all visible in one thread you can join at any time.'],
    visual: 'team', paint: 'p2',
    also: [
      { kind: 'new', text: ['@mention any agent to send it a message directly.'] },
      { kind: 'new', text: ["Edit the Planner's plan before any code is written."] },
      { kind: 'imp', text: ['Large tasks run several Coders in parallel on the same branch.'] },
    ],
  },
  {
    id: 'v1-9', version: 'v1.9', date: '2026-10-02', dateLabel: '2 Oct 2026', area: 'api', tags: ['GitHub'],
    title: 'Create a new branch right from the composer',
    body: ["Type a branch name that doesn't exist yet and the picker offers to create it. The branch lives only inside the workspace until you open the pull request, so a half-finished idea never shows up in your repository."],
    visual: 'branch', paint: 'p3',
    also: [
      { kind: 'new', text: ['Create branches from the composer and the API.'] },
      { kind: 'fix', text: ['Repositories with more than 1,000 branches load the picker instantly.'] },
    ],
  },
  {
    id: 'v1-8', version: 'v1.8', date: '2026-09-11', dateLabel: '11 Sep 2026', area: 'api', tags: ['API', 'Preview'],
    title: 'Start tasks from your own tools with the Tasks API',
    body: ['Kick off a task from CI when a nightly build fails, from a chat command, or from your issue tracker. Follow along with a stream of events and open the pull request with one more call. Read the ', { text: 'API reference', to: '/docs', hash: 'api' }, '.'],
    visual: 'api', paint: 'p4',
    also: [
      { kind: 'new', text: ['Server-sent events for every message, test run and status change.'] },
      { kind: 'new', text: ['Personal and team API tokens, revocable at any time.'] },
    ],
  },
  {
    id: 'v1-7', version: 'v1.7', date: '2026-08-21', dateLabel: '21 Aug 2026', area: 'agents', tags: ['Agents', 'Testing'],
    title: 'The Tester tries to break things on purpose',
    body: ['A test that passes once proves very little. The Tester now runs new and changed tests many times in a row and with odd inputs, looking for the one failure in fifty. When it finds one, the work goes back to the Coder before it ever reaches you.'],
    visual: 'runs', paint: 'p1',
    also: [
      { kind: 'new', text: ['Repeated runs and flaky test detection.'] },
      { kind: 'imp', text: ['Test output is summarised in plain words at the top of every review.'] },
    ],
  },
]

export const ALSO_LABEL = { new: 'New', imp: 'Better', fix: 'Fixed' } as const

/** Where a release sits on the year map, as a percentage of 2026. */
export const yearPct = (iso: string) => ((new Date(`${iso}T12:00:00`).getTime() - new Date('2026-01-01T00:00:00').getTime()) / (365 * 864e5)) * 100

/** The three runs that fail before the fix, out of 200. */
export const FAILED_RUNS = [37, 118, 171]

/* Code samples. Colour marks are explained in ../docs/code.tsx. */

export const NIGHTLY_SH = `‹c›# when the nightly build fails‹/›
curl -X POST ‹s›"$API_URL/v1/tasks"‹/› \\
  -H ‹s›"Authorization: Bearer $API_TOKEN"‹/› \\
  -d ‹s›'{"repository":"your-org/checkout",
       "prompt":"Nightly build failed. Fix it."}'‹/›`

