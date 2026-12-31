/** Words and data of the careers page. */

export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const

/** A block of people's time: kind, start hour, end hour, label. */
export type Block = { k: 'deep' | 'team' | 'off'; s: number; e: number; t: string }
/** A stretch of agent tasks running: crew colour, start, end, and whether it is the lower bar. */
export type Run = { k: 'c' | 't' | 'r' | 'p'; s: number; e: number; low?: boolean }

const b = (k: Block['k'], s: number, e: number, t: string): Block => ({ k, s, e, t })
const r = (k: Run['k'], s: number, e: number, low = false): Run => ({ k, s, e, low })

export const WEEK: { blocks: Block[]; runs: Run[] }[] = [
  { blocks: [b('deep', 10, 12.5, 'Focus'), b('team', 13.5, 14.5, 'Planning'), b('deep', 14.5, 18, 'Focus')], runs: [r('c', 17.5, 24), r('t', 19, 24)] },
  {
    blocks: [b('team', 10, 10.5, ''), b('deep', 10.5, 13, 'Review overnight work'), b('team', 14, 15, 'Pairing'), b('deep', 15, 18, 'Focus')],
    runs: [r('c', 0, 3.5), r('t', 0, 5), r('r', 18, 24), r('c', 17.5, 24, true)],
  },
  { blocks: [b('deep', 10, 18, 'No meetings. Deep work all day')], runs: [r('r', 0, 4), r('c', 0, 2.5, true), r('p', 18, 24), r('t', 20, 24, true)] },
  {
    blocks: [b('deep', 10, 13, 'Focus'), b('team', 14, 15, 'Design review'), b('deep', 15, 17.5, 'Focus')],
    runs: [r('p', 0, 1), r('t', 0, 6, true), r('c', 17, 24), r('r', 21, 24, true)],
  },
  {
    blocks: [b('deep', 10, 14, 'Focus'), b('team', 15, 16, 'Demos and write-ups'), b('off', 16.5, 20, 'Early finish')],
    runs: [r('c', 0, 4), r('r', 0, 3, true), r('t', 16, 22)],
  },
  { blocks: [b('off', 9, 20, 'Off. Really.')], runs: [] },
  { blocks: [b('off', 9, 20, 'Off')], runs: [] },
]

export const PERKS: { title: string; color: string; items: [string, string][] }[] = [
  {
    title: 'Health and rest',
    color: '#ffd9c7',
    items: [
      ['Health cover', 'For you and your dependants, paid in full.'],
      ['30 days off', 'Plus your local public holidays. We check that people take them.'],
      ['16 weeks parental leave', 'Fully paid, for every parent, however your family grows.'],
      ['Mental health support', 'Confidential sessions with a professional, no questions asked.'],
    ],
  },
  {
    title: 'Pay',
    color: '#cfdcff',
    items: [
      ['Clear salary bands', 'Shared with you before your first interview.'],
      ['Equity for everyone', 'Every employee owns part of what we build.'],
      ['Home office budget', 'A desk and chair you actually like, refreshed every few years.'],
      ['Paid on-call', 'Weekly rotation, extra pay, and a day off after your week.'],
    ],
  },
  {
    title: 'Growth',
    color: '#ffd1e2',
    items: [
      ['Learning budget', 'Books, courses and conferences, every year.'],
      ['Open source time', 'Time each month for the projects you depend on.'],
      ['Written career paths', "For people who manage and people who don't, with equal pay."],
      ['Real feedback', 'Twice a year, in writing, with time to talk it through.'],
    ],
  },
  {
    title: 'Together',
    color: '#d4f0de',
    items: [
      ['Your choice of laptop', 'Plus the monitor and keyboard you work best with.'],
      ['Co-working allowance', 'For days when home is too quiet.'],
      ['Team week', 'Once a year, the whole company in one place.'],
      ['Model usage covered', 'Generous agent usage on our own product, for work and side projects.'],
    ],
  },
]

/** An open job, as the server gives it; the Console writes them. */
export type Role = {
  id: string
  title: string
  team: string
  loc: string
  type: string
  about: string
  do: string[]
  bring: string[]
  nice: string[]
}

export const APPLY_STEPS: [string, string][] = [
  ['Send a short note', "Tell us what you'd like to work on and link to something you've made. No cover letter needed."],
  ['Intro call, 30 minutes', "A conversation with the hiring manager about the role, the team and what you're looking for."],
  ['Paid work sample', "A realistic task, about the size of a day's real work, done on your own time. We pay for it, whatever the outcome."],
  ['Meet the team, then decide', "Two conversations with future teammates. You'll hear back within two weeks of your first call."],
]
