/** The sentence the user types to start the example task. */
export const SENTENCE = 'Add UPI as a payment option at checkout. Show it first for customers in India, keep cards first everywhere else.'

export type Chapter = { num: string; title: string; text: string; points?: string[]; paint: 'p1' | 'p2' | 'p3' | 'p4'; clock: string }

/** The six chapters of the journey, each with the clock time its scene shows. */
export const CHAPTERS: readonly Chapter[] = [
  {
    num: '01 · You',
    title: 'Write one sentence',
    text: 'Say what you want and why, in plain words. Pick the repository and the branch the work should land on, or create a fresh branch from main.',
    points: ['No ticket template, no prompt tricks', 'Attach a screenshot or a log if it helps', 'Choose Auto, Fast or Deep for how hard it should think'],
    paint: 'p1',
    clock: '0:00',
  },
  {
    num: '02 · Read',
    title: 'It reads before it writes',
    text: 'It reads the parts of your code that matter, works out what has to change, and writes a short plan. For a bigger change you can ask to see the plan first and edit it.',
    paint: 'p2',
    clock: '0:41',
  },
  {
    num: '03 · Write',
    title: 'Then it makes the change',
    text: 'It works through the plan piece by piece, in the order that keeps your build working. It follows the patterns already in your codebase instead of inventing new ones.',
    paint: 'p3',
    clock: '6:12',
  },
  {
    num: '04 · Test',
    title: 'It tries to break it',
    text: 'It runs your test suite, then writes new cases aimed at the edges: empty values, other countries, returning users. When something fails, it fixes the cause and runs the case again.',
    paint: 'p4',
    clock: '9:30',
  },
  {
    num: '05 · Check',
    title: 'It reads every line again',
    text: 'Not a skim. It reads the whole change against your instructions and your code style, fixes what it finds, and notes what is worth your eyes before you ever see the diff.',
    paint: 'p2',
    clock: '12:05',
  },
  {
    num: '06 · You again',
    title: 'You open the pull request',
    text: "The finished work waits in the workspace with a plain summary, the test results and its notes. Nothing touches your repository until you press the button. Try it.",
    paint: 'p1',
    clock: '13:52',
  },
]

export type StepKey = 'plan' | 'code' | 'test' | 'review'

export type StepProfile = {
  key: StepKey
  name: string
  short: string
  paint: 'p1' | 'p2' | 'p3' | 'p4'
  job: string
  does: string
  never: string
  /** What it says in the task thread. Backticks mark inline code. */
  say: string
}

export const STEPS: readonly StepProfile[] = [
  {
    key: 'plan',
    name: 'Read',
    short: 'Finds what matters, then plans',
    paint: 'p1',
    job: 'Turns your sentence into a short plan, based on your code and not on a guess.',
    does: 'Reads the code your task touches, finds the existing patterns, and decides what to change and in which order.',
    never: 'Starts writing on a hunch, or keeps the plan to itself.',
    say: 'Checkout picks methods from a fixed list in `PaymentMethods.tsx`. The shipping country is already on the session, so ordering can key off that. Three parts: the UI, the order API, and the country edge cases.',
  },
  {
    key: 'code',
    name: 'Write',
    short: 'One piece at a time',
    paint: 'p3',
    job: 'Makes the change the way your codebase already does it.',
    does: 'Edits files, runs the build and the tests as it goes, and keeps going until the whole task is done.',
    never: 'Merges, pushes to your default branch, or rewrites unrelated code without asking.',
    say: 'Following the method objects in `card.ts`, so UPI plugs into the same list. VPA looks like `name@bank`; validating it on blur, not on every key.',
  },
  {
    key: 'test',
    name: 'Test',
    short: 'Breaks things on purpose',
    paint: 'p2',
    job: 'Tries to prove the change wrong before you have to.',
    does: 'Runs your suite, writes new cases aimed at the edges, and fixes the cause of what broke.',
    never: 'Marks a test as skipped or loosens an assertion to make it pass.',
    say: 'Found one: a customer with no shipping country yet sees no UPI at all. Fixing it now and keeping the case as a test. 211 of 212 passing until then.',
  },
  {
    key: 'review',
    name: 'Check',
    short: 'Reads every line again',
    paint: 'p4',
    job: 'Reads every changed line against your instructions and your style.',
    does: 'Checks that the summary matches the diff, fixes what it finds, and points you at the lines worth a look.',
    never: 'Hides a doubt to look clean, or says a test passed when it did not run.',
    say: 'Read all 9 files. One rename for consistency, already fixed. Saved cards still show first for returning customers outside India. Ready for you.',
  },
]

/** Commands the workspace log plays on a loop; `blocked` lines show in red. */
export const WORKSPACE_LOG: readonly { text: string; blocked?: boolean }[] = [
  { text: '$ pnpm test checkout' },
  { text: '212 passed · 36.2s' },
  { text: '$ curl http://10.0.0.5/admin' },
  { text: 'blocked: private networks can’t be reached', blocked: true },
  { text: '$ cat ../other-task/.env' },
  { text: 'blocked: other workspaces are not visible', blocked: true },
]

export const WORKSPACE_FACTS: readonly [string, string][] = [
  ['It keeps going when you close the laptop', 'The workspace lives in the cloud, not on your machine. Shut the lid, catch a train, come back to finished work.'],
  ['It survives restarts', 'Progress is saved as it works. If a workspace has to restart, the task picks up from the last step instead of starting over.'],
  ["It has the internet, and nothing of ours", 'Agents install packages and read the latest docs as they work. Our servers, our keys and your other tasks are out of reach.'],
  ["It's thrown away when you're done", 'Close or merge the task and its workspace is deleted. The next task starts clean.'],
]

export const PHONE_STEPS: readonly [string, string][] = [
  ['Follow along', 'Every running task and its progress, live.'],
  ['Answer a question', 'A tap is enough. The work carries on the moment you reply.'],
  ['Review on the go', "Read the summary and the test results. Open the pull request when you're back at a desk, or right there."],
]

export const REVIEW_POINTS: readonly [string, string][] = [
  ['Ask for changes in words', 'Reply in the thread. It picks the change up, reruns the tests and reads the new diff.'],
  ['Comment on a line', "Leave a note on any line of the diff, exactly as you would on a colleague's pull request."],
  ['You hold the merge', 'Agents never push to your default branch and never merge. The pull request opens under your name, when you say so.'],
]
