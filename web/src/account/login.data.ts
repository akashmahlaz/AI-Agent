/** The night the log-in screen replays: what the team did while you were away. */

/** A piece of a line: plain text, bold, or a diff count. */
export type Part = string | { b: string } | { add: string } | { del: string }

export interface NightEvent {
  /** Minutes since midnight of the first day; past 1440 is the next morning. */
  at: number
  time: string
  /** Who or what the dot shows: the moon, work in progress, a question, or a tick. */
  icon: 'moon' | 'done' | 'work' | 'ask'
  text: Part[]
}

export const NIGHT_START = 1422
export const NIGHT_END = 1932

export const NIGHT: readonly NightEvent[] = [
  { at: 1422, time: '11:42 PM', icon: 'moon', text: ['You closed your laptop. ', { b: '3 tasks' }, ' kept running in their workspaces.'] },
  { at: 1518, time: '1:18 AM', icon: 'work', text: ['Found 3 failing snapshot tests in ', { b: 'Upgrade to React 19' }, ' and fixed them.'] },
  { at: 1625, time: '3:05 AM', icon: 'work', text: ['Checked the change and made the router part smaller. Done in 6 minutes.'] },
  { at: 1840, time: '6:40 AM', icon: 'done', text: [{ b: 'Upgrade to React 19' }, ' is ready for review. ', { add: '+1,204' }, ' ', { del: '−388' }] },
  { at: 1915, time: '7:55 AM', icon: 'ask', text: [{ b: 'Fix the flaky login test' }, ' needs one answer from you: keep the retry, or remove it?'] },
]

/** 26 stars at fixed, scattered places in the top half of the sky. */
export const STARS = Array.from({ length: 26 }, (_, i) => ({
  left: (((Math.sin(i * 12.9898) * 43758.5453) % 1) + 1) % 1 * 100,
  top: (((Math.sin(i * 78.233) * 12345.678) % 1) + 1) % 1 * 55,
  opacity: 0.3 + (i % 5) / 8,
}))

/** Minutes since midnight as a 12-hour clock: 1422 gives "11:42 PM". */
export function clock(minutes: number) {
  const m = minutes % 1440
  const h = Math.floor(m / 60)
  const mm = m % 60
  return `${h % 12 || 12}:${String(mm).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`
}
