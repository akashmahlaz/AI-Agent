/** Words of the about page. */

import { NAME } from '@/lib/brand'

/** Text with optional inline code, as in a task thread. */
export type Rich = (string | { code: string })[]

export type Step = {
  /** 'h' is the people lane, 'a' the agent's lane. */
  lane: 'h' | 'a'
  who: string
  cls?: 'a-plan' | 'a-code' | 'a-test' | 'a-review'
  label: string
  title: string
  body: string
  why: string
  peek: { who: 'you' | 'agent'; text: Rich }[]
  ft: [string, string]
}

export const STEPS: Step[] = [
  {
    lane: 'h',
    who: 'You',
    label: 'Ask',
    title: 'Describe what done looks like',
    body: 'You write the task the way you would brief a colleague: the outcome, the constraints, anything you already know.',
    why: 'Only you know what the work is for. So the first move is always yours.',
    peek: [{ who: 'you', text: ["Upgrade the app to React 19. Keep the bundle under 300 KB and don't touch the payments flow."] }],
    ft: ['kirana-app', '⑂ lc/react-19'],
  },
  {
    lane: 'a',
    who: NAME,
    cls: 'a-plan',
    label: 'Plan',
    title: 'It reads, then plans',
    body: 'It reads the code, finds what the task really touches, and writes down the steps.',
    why: 'A good plan is written down, so you can read it and change it before a line is written.',
    peek: [{ who: 'agent', text: ['Read 61 files. Three parts: hooks migration, test renderer, build config. Payments stays untouched.'] }],
    ft: ['plan', '3 parts'],
  },
  {
    lane: 'a',
    who: NAME,
    cls: 'a-code',
    label: 'Write',
    title: 'It writes the change',
    body: 'It works through the plan inside the sandbox, running your build as it goes.',
    why: "It can't reach your other repositories or tasks. It can only work on this one.",
    peek: [
      { who: 'agent', text: ['Moved 14 components off ', { code: 'defaultProps' }, '. Build passes.'] },
      { who: 'agent', text: ['Updated the test renderer and 3 config files.'] },
    ],
    ft: ['sandbox', 'this task only'],
  },
  {
    lane: 'a',
    who: NAME,
    cls: 'a-test',
    label: 'Break',
    title: 'It breaks it on purpose',
    body: 'It runs your full test suite, then writes new cases aimed at the edges the change might have missed.',
    why: 'Work that is only checked by the one who wrote it always looks fine. So it goes looking for the case that fails.',
    peek: [
      { who: 'agent', text: ['Found one: a ref callback fired twice in strict mode. Fixed it and kept the case as a test.'] },
      { who: 'agent', text: [{ code: '412 passed, 0 failed' }] },
    ],
    ft: ['tests', '412 passed'],
  },
  {
    lane: 'a',
    who: NAME,
    cls: 'a-review',
    label: 'Review',
    title: 'It reads every line again',
    body: 'It reads the full diff the way a careful colleague would, fixes what it finds, and notes what is worth your eyes.',
    why: 'By the time the work reaches you, it has already had one honest review.',
    peek: [{ who: 'agent', text: ['Read all 23 files. One rename suggested. Bundle is 288 KB. Ready for you.'] }],
    ft: ['review', '23 files'],
  },
  {
    lane: 'h',
    who: 'You',
    label: 'Review PR',
    title: 'You review the pull request',
    body: 'Our server pushes the branch and opens the pull request. You read the summary and the diff, and steer if something is off.',
    why: 'A pull request is the only way the work reaches your repository, and only you decide whether it merges.',
    peek: [
      { who: 'agent', text: ['Pull request #418 opened on ', { code: 'lc/react-19' }, '.'] },
      { who: 'you', text: ['Looks good. Approving it.'] },
    ],
    ft: ['pull request', '+1,204 −966'],
  },
  {
    lane: 'h',
    who: 'You',
    label: 'Merge',
    title: 'Your team merges, as always',
    body: "Your CI runs, your teammates review, your branch rules apply. The pull request follows the same path as anyone else's.",
    why: 'We fit into how your team already ships. We never go around it.',
    peek: [{ who: 'you', text: ['CI green. Approved by a teammate. Merged into ', { code: 'main' }, '.'] }],
    ft: ['main', 'merged'],
  },
]

export type Belief = { title: string; text: string; more: string; link?: { to: '/security'; label: string } }

export const BELIEFS: Belief[] = [
  {
    title: 'People own the decisions. Agents own the legwork.',
    text: 'Agents are very good at reading, writing and checking code. They are not accountable for what ships. You are, so every decision that changes your product stays with you.',
    more: 'That is why every pull request waits for your review, and nothing merges by itself.',
  },
  {
    title: 'Show the work, all of it.',
    text: "Every file read, command run, test result and line of reasoning is in the task thread. You should be able to follow an agent's work the way you'd follow a colleague's commits.",
    more: "If something can't be explained in plain words, it isn't ready for your review.",
  },
  {
    title: 'Safe by construction, not by promise.',
    text: "Each task runs in its own sandbox with none of our keys inside and no way to our servers or other tasks. We'd rather make a mistake impossible than ask you to trust that it won't happen.",
    more: 'Read how it works on the',
    link: { to: '/security', label: 'security page' },
  },
  {
    title: 'Your code, your keys, your repository.',
    text: "You bring your own model keys from the providers you choose. We don't train on your code, and you can delete any task whenever you like.",
    more: 'Leaving should be as easy as arriving: export everything, delete everything.',
  },
  {
    title: 'Checking is part of the work.',
    text: 'Writing the change is half the job. The other half is trying to break it, then reading every line again with the task in hand. A change is not done until both have happened.',
    more: 'And for the areas you care most about, you can add a review agent of your own.',
  },
  {
    title: 'Calm is a feature.',
    text: 'Work keeps going when your laptop is closed, and you only hear from it when it needs you or is ready. No streaks, no noise, no pressure to watch.',
    more: "The best outcome is that you forget the task was running until it's done.",
  },
]

export const WONT: { b: string; t: string }[] = [
  { b: 'Merge into your branch without you', t: 'Work arrives as a pull request. Only you and your team decide what merges.' },
  { b: 'Train on your code', t: 'Your repositories are yours. They are never used to train anything.' },
  { b: 'Hide what an agent did', t: 'No silent edits. Every change has a reason you can read.' },
  { b: 'Call it done before the tests run', t: '"Done" means your tests ran in the sandbox, or the agent tells you plainly why they couldn\'t.' },
  { b: 'Sell or share your data', t: 'Not for advertising, not for anyone. Our business is the product you pay for.' },
  { b: 'Lock you to one model', t: 'Use keys from many providers, and switch whenever something better comes along.' },
]

export const TEAM_FACTS: [string, string][] = [
  ['Where we are', 'Remote, across many time zones'],
  ['How we decide', 'In writing, in the open'],
  ['How we ship', 'Small pull requests, every day'],
  ['Who reviews our code', 'A person, always. Agents first.'],
]
