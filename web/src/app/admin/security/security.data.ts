// Sample data for the admin "Security" page (design: org-security.html),
// and the shapes the live workspace's data is mapped into (security.api.ts).
// The sample states and the made-up days keep using this.
import { NAME } from '@/lib/brand'

// ---------- a day under these rules
/** start hour, end hour, what they do, on the phone app */
export type Act = [from: number, to: number, what: string, phone?: 1]
export type Gap = [from: number, to: number, what: string]
export interface Day {
  role: string
  note: string
  acts: Act[]
  gaps: Gap[]
}
export const DAYS: Record<string, Day> = {
  'Meera Iyer': {
    role: 'Admin · Payments',
    note: 'Meera works on a laptop, sits through a long planning meeting, and approves a pull request on the phone app after dinner.',
    acts: [[9.08, 10.5, 'Reviews pull requests'], [11.67, 13, 'Plans refunds work'], [13.83, 16.17, 'Starts 3 tasks'], [16.58, 18.33, 'Merges UPI work'], [21.5, 21.75, 'Approves a PR', 1]],
    gaps: [[10.5, 11.67, 'Planning meeting'], [13, 13.83, 'Lunch'], [18.33, 21.5, 'Home']],
  },
  'Kenji Watanabe': {
    role: 'Member · Mobile',
    note: 'Kenji tests on real phones all day, stepping away from the laptop for twenty minutes at a time.',
    acts: [[9.5, 10.3, 'Starts a task'], [10.65, 11.6, 'Reads a diff'], [11.95, 12.8, 'Answers a question'], [13.6, 14.5, 'Reviews'], [14.85, 15.9, 'Fixes a test'], [16.25, 17.6, 'Opens a PR']],
    gaps: [[10.3, 10.65, 'On a device'], [12.8, 13.6, 'Lunch'], [15.9, 16.25, 'On a device']],
  },
  'Sara Lindqvist': {
    role: 'Viewer · Storefront',
    note: 'Sara follows Storefront work and drops in twice a day to read what the agents did.',
    acts: [[10.5, 10.9, 'Reads the board'], [16, 16.3, 'Comments on a task']],
    gaps: [[10.9, 16, 'Other work']],
  },
}
export const PEOPLE = Object.keys(DAYS)

/** What an action was, in a few words, for a block's hover title. */
const WHAT: [RegExp, string][] = [
  [/^(task|run)\./, 'Works on tasks'],
  [/^pr\./, 'Works on pull requests'],
  [/review/, 'Reviews'],
  [/^(member|group|role|invite)\./, 'Manages people'],
  [/^(policy|sso|security|token)/, 'Changes settings'],
]
const PHONE = /iphone|android|mobile|phone|ipad/i

/**
 * A real person's day from their actions: times in the viewer's own zone,
 * runs of activity with less than 20 minutes between them become one block,
 * the quiet stretches between blocks become the gaps.
 */
export function dayFrom(acts: { at: string; action: string; device: string | null }[]): Day & { weekday: string } {
  const pts = acts
    .map((a) => {
      const d = new Date(a.at)
      return { h: d.getHours() + d.getMinutes() / 60, a: a.action, ph: PHONE.test(a.device ?? ''), d }
    })
    .filter((p) => p.h >= H0 && p.h <= H1)
  const blocks: Act[] = []
  for (const p of pts) {
    const last = blocks[blocks.length - 1]
    const what = WHAT.find(([re]) => re.test(p.a))?.[1] ?? 'Works in the app'
    if (last && p.h - last[1] < 1 / 3 && !!last[3] === p.ph) last[1] = Math.max(last[1], p.h + 0.05)
    else blocks.push(p.ph ? [p.h, p.h + 0.08, what, 1] : [p.h, p.h + 0.08, what])
  }
  const gaps: Gap[] = []
  for (let i = 1; i < blocks.length; i++) {
    const a = blocks[i - 1]![1]
    const b = blocks[i]![0]
    if (b - a >= 0.5) gaps.push([a, b, 'Away'])
  }
  const first = pts[0]
  const end = pts[pts.length - 1]
  const weekday = (end ?? first)?.d.toLocaleDateString('en-US', { weekday: 'long' }) ?? 'day'
  const phone = blocks.some((b) => b[3])
  const note = blocks.length
    ? `Active from ${hm(blocks[0]![0])} to ${hm(blocks[blocks.length - 1]![1])} in ${blocks.length} ${blocks.length === 1 ? 'stretch' : 'stretches'}${phone ? ', some of it on the phone app' : ''}.`
    : 'No activity between 8 am and 10 pm on their last working day.'
  return { role: '', note, acts: blocks, gaps, weekday }
}
export const LENGTHS: [number, string][] = [[8, '8 hours'], [12, '12 hours'], [24, '1 day'], [168, '7 days']]
export const IDLES: [number, string][] = [[0.25, '15 min'], [0.5, '30 min'], [1, '1 hour'], [4, '4 hours']]

const H0 = 8
export const H1 = 22
/** Where an hour of the day sits on the strip, in %. */
export const pct = (h: number) => ((h - H0) / (H1 - H0)) * 100
/** 9.5 → "9:30 am" */
export const hm = (h: number) => {
  const H = Math.floor(h + 1e-6)
  const M = Math.round((h - H) * 60)
  return (H > 12 ? H - 12 : H) + ':' + String(M).padStart(2, '0') + (H >= 12 ? ' pm' : ' am')
}
export const dur = (h: number) => (h < 1 ? Math.round(h * 60) + ' minutes' : h === 1 ? '1 hour' : h + ' hours')

export type AskKind = 'first' | 'idle' | 'len'
/** When the person is asked to sign in, and when they are signed out, under these rules. */
export function simulate(who: string, len: number, idle: number, day?: Day) {
  const A = (day ?? DAYS[who]!).acts
  if (!A.length) return { asks: [] as [number, AskKind][], outs: [] as [number, number][] }
  const asks: [number, AskKind][] = []
  const outs: [number, number][] = []
  let start = A[0]![0]
  asks.push([A[0]![0], 'first'])
  A.forEach((a, i) => {
    if (i) {
      const p = A[i - 1]!
      const gap = a[0] - p[1]
      if (gap >= idle) {
        outs.push([p[1] + idle, a[0]])
        asks.push([a[0], 'idle'])
        start = a[0]
      } else if (start + len <= a[0]) {
        asks.push([a[0], 'len'])
        start = a[0]
      }
    }
    while (start + len < a[1]) {
      const t = Math.max(start + len, a[0])
      asks.push([t, 'len'])
      start = t
    }
  })
  const last = A[A.length - 1]![1]
  if (last + idle < H1) outs.push([last + idle, H1])
  return { asks, outs }
}

// ---------- where people may sign in from
export const MYIP = '198.51.100.14'
/** range, label, added by, sign-ins this week */
export type IpRange = [range: string, label: string, added: string, signins: number]
export const seedIps = (): IpRange[] => [
  ['203.0.113.0/24', 'Bengaluru office', 'Aisha Bello, Sep 8', 214],
  ['192.0.2.0/28', 'Mumbai office', 'Meera Iyer, Sep 8', 97],
  ['198.51.100.0/27', 'Office VPN', 'Wei Chen, Oct 12', 288],
]
const ip2n = (s: string) => s.split('.').reduce((a, o) => a * 256 + +o, 0)
/** Is the address inside the range? */
export const inRange = (ip: string, r: string) => {
  const [b, m = '32'] = r.split('/')
  const mask = +m === 0 ? 0 : 2 ** 32 - 2 ** (32 - +m)
  return (ip2n(ip) & mask) >>> 0 === (ip2n(b!) & mask) >>> 0
}
/** An address like 203.0.113.7 or a range like 203.0.113.0/24. */
export const okCidr = (s: string) => {
  const m = s.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(\/(\d|[12]\d|3[0-2]))?$/)
  return !!m && m.slice(1, 5).every((o) => +o <= 255)
}

// ---------- signed-in sessions and devices
export type DeviceKind = 'mac' | 'win' | 'ph'
export interface Session {
  i: number
  /** The server's id, the signed-in admin's own sessions, and a line in place of "Managed" (live data). */
  sid?: string
  you?: boolean
  sub?: string
  n: string
  d: string
  k: DeviceKind
  loc: string
  since: string
  last: string
  man: boolean
  nw: boolean
  me?: boolean
  flag?: string
}
type RawSession = [n: string, d: string, k: DeviceKind, loc: string, since: string, last: string, man: 0 | 1, nw: 0 | 1, me?: 0 | 1, flag?: string]
const RAW_SESS: RawSession[] = [
  ['Akashdeep', 'MacBook Pro · Chrome', 'mac', 'Bengaluru, India', 'Today 9:02 am', 'Now', 1, 0, 1],
  ['Akashdeep', `iPhone · ${NAME} app`, 'ph', 'Bengaluru, India', 'Mon', '2h ago', 1, 0],
  ['Meera Iyer', 'MacBook Air · Safari', 'mac', 'Mumbai, India', 'Today 9:05 am', '12 min ago', 1, 0],
  ['Wei Chen', 'ThinkPad · Firefox', 'win', 'Bengaluru, India', 'Today 8:40 am', '3 min ago', 1, 0],
  ['Mateo Rossi', 'MacBook Pro · Chrome', 'mac', 'Lisbon, Portugal', 'Today 7:58 am', '10h ago', 0, 1, 0, 'New country'],
  ['Daniel Okafor', 'Windows desktop · Edge', 'win', 'Bengaluru, India', 'Yesterday', '8 min ago', 1, 0],
  ['Sara Lindqvist', 'Personal laptop · Firefox', 'win', 'Stockholm, Sweden', 'Dec 22', '3 days ago', 0, 0],
  ['Kenji Watanabe', `Pixel · ${NAME} app`, 'ph', 'Bengaluru, India', 'Dec 23', '22 min ago', 1, 1],
  ['Neha Kapoor', 'MacBook Air · Chrome', 'mac', 'Mumbai, India', 'Dec 24', 'Now', 1, 1, 0, 'New device'],
  ['Priya Raman', 'iPad · Safari', 'ph', 'Pune, India', 'Dec 20', '5 min ago', 0, 0],
  ['Omar Siddiqui', 'Linux desktop · Chrome', 'win', 'Hyderabad, India', 'Dec 21', '8h ago', 0, 0],
  ['Ishaan Mehta', 'MacBook Pro · Arc', 'mac', 'Bengaluru, India', 'Today 8:15 am', '1 min ago', 1, 0],
]
export const SESSIONS: Session[] = RAW_SESS.map(([n, d, k, loc, since, last, man, nw, me, flag], i) => ({ i, n, d, k, loc, since, last, man: !!man, nw: !!nw, me: !!me, flag }))

// ---------- security alerts
/** what, detail, channels (email, Slack, PagerDuty), on */
export type Alert = [what: string, detail: string, ch: [number, number, number], on: number]
export const seedAlerts = (fresh: boolean): Alert[] =>
  (
    [
      ['Sign-in from a new country', 'For anyone in Kirana Labs.', [1, 1, 0]],
      ['10 failed sign-ins in 10 minutes', 'For one person, or from one address.', [1, 1, 0]],
      ['Sign-in blocked by the address list', 'A daily summary, not each one.', [1, 0, 0]],
      ['Two-step turned off or a method removed', 'By an admin, or by the person themselves.', [1, 1, 1]],
      ['Someone made an Owner or Admin', '', [1, 1, 0]],
      ['A company provider key added, rotated or removed', '', [1, 1, 0]],
      ['Encryption key test fails', 'We test it every hour.', [1, 1, 1]],
      ['Sign out everywhere used', '', [1, 1, 0]],
      ['Audit log exported', '', [1, 0, 0]],
    ] as [string, string, [number, number, number]][]
  ).map(([t, s, ch], i) => [t, s, ch, fresh ? (i < 2 ? 1 : 0) : i === 8 ? 0 : 1])
export const CHANNELS = ['Email 5 admins', 'Slack #sec-alerts', 'PagerDuty']

export type FeedKind = 'w' | 'ok' | 'r'
export type FeedItem = [kind: FeedKind, title: string, detail: string, when: string]
export const seedFeed = (state: 'filled' | 'fresh' | 'error' | 'loading'): FeedItem[] => {
  if (state === 'fresh') return []
  const f: FeedItem[] = [
    ['w', 'New country: Lisbon, Portugal', 'Mateo Rossi signed in at 7:58 am. Mateo confirmed it: on holiday.', '10h ago'],
    ['w', '10 failed sign-ins for Sara Lindqvist', 'From 185.220.101.4 in 6 minutes. Blocked by the address list. Sara is fine.', 'Tue'],
    ['ok', 'Encryption key test passed', 'Hourly checks, all 168 this week.', 'Weekly'],
    ['w', 'Priya Raman made an Admin', 'By Akashdeep, then changed back to Member 4 minutes later.', 'Dec 19'],
  ]
  if (state === 'error') f.unshift(['r', 'Encryption key not answering', 'AWS KMS: AccessDeniedException. Paged security on-call.', '09:12'])
  return f
}
