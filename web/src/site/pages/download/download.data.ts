/** Steps the phone shows while the laptop is closed: progress % and what the agent is doing. */
export const TASK1_STEPS: readonly [number, string][] = [
  [62, 'Tester · running 212 tests'],
  [74, 'Tester · found an edge case'],
  [82, 'Coder · fixing the empty country'],
  [92, 'Reviewer · reading 9 files'],
  [100, 'Ready for review · +412 −88'],
]
export const TASK2_STEPS: readonly [number, string][] = [
  [34, 'Coder · updating 31 files'],
  [45, 'Coder · updating 31 files'],
  [55, 'Tester · running 418 tests'],
  [63, 'Tester · running 418 tests'],
  [70, 'Tester · 401 of 418 passed'],
]
/** Minutes since the lid closed, at each step. */
export const STEP_MINUTES = [0, 3, 6, 10, 14]

export const STATUS = {
  start: 'Two tasks are running. Go on, close it.',
  closed: 'Laptop closed. The workspaces are in the cloud, so the team keeps going.',
  ready: 'Fourteen minutes later, the first task is ready. Your laptop never woke up.',
  back: 'Welcome back. One task is waiting for your review, the other is still running.',
}

export const MAC_POINTS: readonly [string, string?, string?][] = [
  ['Press ', '⌥ Space', ' anywhere to hand off a task'],
  ['Drop a screenshot or a log file straight into a task'],
  ['Quiet notifications, only when a task is ready or has a question'],
  ['Review the diff and open the pull request without a browser tab'],
]

export const PHONE_POINTS: readonly string[] = [
  'Follow every running task and agent, live',
  'Reply with a tap, or type a sentence to steer',
  'Read summaries, test results and diffs on a small screen',
  "Start a task by voice when an idea won't wait",
]

export type Platform = 'Mac' | 'iPhone' | 'Android'
export const PLATFORMS: readonly Platform[] = ['Mac', 'iPhone', 'Android']

export const REQUIREMENTS: readonly [Platform, string[]][] = [
  ['Mac', ['macOS 14 Sonoma or later', 'Apple silicon or Intel', 'About 60 MB of space']],
  ['iPhone', ['iOS 17 or later', 'Notifications for questions and reviews', 'Works on iPad too']],
  ['Android', ['Android 10 or later', 'Notifications for questions and reviews', 'Phones and tablets']],
]
