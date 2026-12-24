import type { Role } from './bits'

/** The sentence the user types to start the example task. */
export const SENTENCE = 'Add UPI as a payment option at checkout. Show it first for customers in India, keep cards first everywhere else.'

export type Chapter = { num: string; title: string; text: string; points?: string[]; paint: 'p1' | 'p2' | 'p3' | 'p4'; clock: string }

/** The six chapters of the journey, each with the clock time its scene shows. */
export const CHAPTERS: readonly Chapter[] = [
  {
    num: '01 · You',
    title: 'Write one sentence',
    text: 'Say what you want and why, in plain words. Pick the repository and the branch the work should land on, or create a fresh branch from main.',
    points: ['No ticket template, no prompt tricks', 'Attach a screenshot or a log if it helps', 'Choose Auto, Fast or Deep for how hard the team should think'],
    paint: 'p1',
    clock: '0:00',
  },
  {
    num: '02 · Planner',
    title: 'The Planner reads before anyone writes',
    text: 'It reads the parts of your code that matter, works out what has to change, and splits the work into pieces that can run side by side. You see the plan before code is written, and you can change it.',
    paint: 'p2',
    clock: '0:41',
  },
  {
    num: '03 · Coders',
    title: 'Coders take a piece each',
    text: 'Two or more Coders work in parallel in the same workspace, each on their own part. They follow the patterns already in your codebase instead of inventing new ones.',
    paint: 'p3',
    clock: '6:12',
  },
  {
    num: '04 · Tester',
    title: 'The Tester tries to break it',
    text: 'It runs your test suite, then writes new cases aimed at the edges: empty values, other countries, returning users. When something fails, the work goes back to the Coder with the failing case attached.',
    paint: 'p4',
    clock: '9:30',
  },
  {
    num: '05 · Reviewer',
    title: 'The Reviewer reads every line',
    text: 'Not a skim. It reads the whole change against your instructions and your code style, leaves comments where a person would, and asks for fixes before you ever see the diff.',
    paint: 'p2',
    clock: '12:05',
  },
  {
    num: '06 · You again',
    title: 'You open the pull request',
    text: "The finished work waits in the workspace with a plain summary, the test results and the reviewer's notes. Nothing touches your repository until you press the button. Try it.",
    paint: 'p1',
    clock: '13:52',
  },
]

export type AgentKey = 'plan' | 'code' | 'test' | 'review'

export type AgentProfile = {
  key: AgentKey
  letter: string
  role: Role
  name: string
  short: string
  paint: 'p1' | 'p2' | 'p3' | 'p4'
  job: string
  does: string
  never: string
  /** What the agent says in the task thread. Backticks mark inline code. */
  say: string
}

export const AGENTS: readonly AgentProfile[] = [
  {
    key: 'plan',
    letter: 'P',
    role: 'plan',
    name: 'Planner',
    short: 'Reads, splits, decides order',
    paint: 'p1',
    job: 'Turns your sentence into a plan the team can run in parallel.',
    does: 'Reads the code your task touches, finds the existing patterns, splits the work and decides what can run side by side.',
    never: 'Writes the code itself. Keeping the plan separate keeps it honest.',
    say: 'Checkout picks methods from a fixed list in `PaymentMethods.tsx`. The shipping country is already on the session, so ordering can key off that. Split: one Coder on the UI, one on the API, the Tester on country edge cases.',
  },
  {
    key: 'code',
    letter: 'C',
    role: 'code',
    name: 'Coder',
    short: 'Writes one piece at a time',
    paint: 'p3',
    job: 'Writes one well-scoped piece of the change, the way your codebase already does it.',
    does: 'Edits files, runs the build and the tests for its own piece, and fixes what the Tester and the Reviewer send back.',
    never: 'Merges, pushes to your default branch, or rewrites code outside its piece without asking.',
    say: 'Following the method objects in `card.ts`, so UPI plugs into the same list. VPA looks like `name@bank`; validating it on blur, not on every key.',
  },
  {
    key: 'test',
    letter: 'T',
    role: 'test',
    name: 'Tester',
    short: 'Breaks things on purpose',
    paint: 'p2',
    job: 'Tries to prove the change wrong before you have to.',
    does: 'Runs your suite, writes new cases aimed at the edges, and sends failures back with the exact case that broke.',
    never: 'Marks a test as skipped or loosens an assertion to make it pass.',
    say: 'Found one: a customer with no shipping country yet sees no UPI at all. Sent it back to Coder 1 with the failing case. 211 of 212 passing until then.',
  },
  {
    key: 'review',
    letter: 'R',
    role: 'rev',
    name: 'Reviewer',
    short: 'Reads every line',
    paint: 'p4',
    job: 'Reads every changed line against your instructions and your style.',
    does: 'Leaves line comments, asks for fixes, checks that the summary matches the diff, and only then marks the work ready.',
    never: 'Approves its own team’s work without reading it, or hides a note to look clean.',
    say: 'Read all 9 files. One rename for consistency, already fixed. Saved cards still show first for returning customers outside India. Ready for you.',
  },
]

/** Commands the workspace log plays on a loop; `blocked` lines show in red. */
export const WORKSPACE_LOG: readonly { text: string; blocked?: boolean }[] = [
  { text: '$ pnpm test checkout' },
  { text: '212 passed · 36.2s' },
  { text: '$ curl https://example.com/upload' },
  { text: 'blocked: this workspace has no network', blocked: true },
  { text: '$ cat ../other-task/.env' },
  { text: 'blocked: other workspaces are not visible', blocked: true },
]

export const WORKSPACE_FACTS: readonly [string, string][] = [
  ['It keeps going when you close the laptop', 'The workspace lives in the cloud, not on your machine. Shut the lid, catch a train, come back to finished work.'],
  ['It survives restarts', 'Progress is saved as the team works. If a workspace has to restart, the task picks up from the last step instead of starting over.'],
  ["It can't leak what it can't reach", 'With no network, nothing in the workspace can send your code anywhere. The only way out is the pull request you open.'],
  ["It's thrown away when you're done", 'Close or merge the task and its workspace is deleted. The next task starts clean.'],
]

export const PHONE_STEPS: readonly [string, string][] = [
  ['Follow along', 'Every running task, its agents and their progress, live.'],
  ['Answer a question', 'A tap is enough. The team carries on the moment you reply.'],
  ['Review on the go', "Read the summary and the test results. Open the pull request when you're back at a desk, or right there."],
]

export const REVIEW_POINTS: readonly [string, string][] = [
  ['Ask for changes in words', 'Reply in the thread. The team picks it up, reruns the tests and the Reviewer reads the new diff.'],
  ['Comment on a line', "Leave a note on any line of the diff, exactly as you would on a colleague's pull request."],
  ['You hold the merge', 'Agents never push to your default branch and never merge. The pull request opens under your name, when you say so.'],
]
