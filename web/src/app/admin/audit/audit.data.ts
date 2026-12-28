// Sample audit events for Kirana Labs (design: audit.html): a week of
// sign-ins, invites, role and policy changes, tasks, pull requests and keys,
// generated from a fixed seed so every visit shows the same log, plus the
// events the admin overview quotes in the same words. The live workspace's
// events come from the server (audit.api.ts); these stay for the previews.
import { NAME } from '@/lib/brand'
import { GROUPS, MEMBERS, type GroupId, type Member } from '@/app/org/data'

// ---------- event types (the legend is also the filter) ----------
export type TypeId = 'signin' | 'people' | 'policy' | 'task' | 'pr' | 'keys' | 'ws'
export interface EventType {
  id: TypeId
  n: string
  /** CSS colour, from the page's categorical palette (--c1…--c7). */
  c: string
}
export const TYPES: EventType[] = [
  { id: 'signin', n: 'Sign-ins', c: 'var(--c1)' },
  { id: 'people', n: 'People', c: 'var(--c2)' },
  { id: 'policy', n: 'Policies', c: 'var(--c3)' },
  { id: 'task', n: 'Tasks', c: 'var(--c4)' },
  { id: 'pr', n: 'Pull requests', c: 'var(--c5)' },
  { id: 'keys', n: 'Keys', c: 'var(--c6)' },
  { id: 'ws', n: 'Workspace', c: 'var(--c7)' },
]
export const T = Object.fromEntries(TYPES.map((t) => [t.id, t])) as Record<TypeId, EventType>
export const ALL_TYPES = (): Set<TypeId> => new Set(TYPES.map((t) => t.id))
export const GNAME = Object.fromEntries(GROUPS.map((g) => [g.id, g.n])) as Record<GroupId, string>

// ---------- time ----------
export const H = 3600e3
export const MIN = 60e3
/** "Now" in the sample: Dec 25, 10:40 in India. */
export const SAMPLE_NOW = Date.UTC(2026, 11, 25, 5, 10)
/** Start of the timeline: Dec 19, 00:00 in India. */
const SAMPLE_START = Date.UTC(2026, 11, 18, 18, 30)
// The clock the page draws with: the sample's, or the real one for the
// live workspace (setClock). Every module reads these live bindings.
export let NOW0 = SAMPLE_NOW
export let START = SAMPLE_START
/** Real time: the timeline's seven days end with today (midnight in India). */
export function setClock(now: number | null) {
  if (now === null) {
    NOW0 = SAMPLE_NOW
    START = SAMPLE_START
    return
  }
  const IST = 5.5 * 3600e3
  const day = Math.floor((now + IST) / (24 * 3600e3))
  NOW0 = now
  START = (day - 6) * 24 * 3600e3 - IST
}
export const HOURS = 7 * 24

// ---------- sentences: text with bold and code parts ----------
export type Seg = string | { b: string } | { code: string }
const b = (x: string): Seg => ({ b: x })
const code = (x: string): Seg => ({ code: x })
/** s`started the task ${b(title)} in ${code(repo)}` → segments. */
function s(parts: TemplateStringsArray, ...vals: (Seg | number)[]): Seg[] {
  const out: Seg[] = []
  parts.forEach((p, i) => {
    if (p) out.push(p)
    if (i < vals.length) {
      const v = vals[i]!
      out.push(typeof v === 'number' ? String(v) : v)
    }
  })
  return out
}
export const segText = (x: Seg) => (typeof x === 'string' ? x : 'b' in x ? x.b : x.code)
export const plain = (ss: Seg[]) => ss.map(segText).join('')

// ---------- actors ----------
export type Actor =
  | { kind: 'person'; n: string; e: string; role: string; groups: (GroupId | string)[] }
  | { kind: 'agent'; n: string; cls: string; l: string }
  | { kind: 'sys'; n: string; tag: string; sub: string }

/** [field, before (null: nothing), after]; "hidden" shows as Redacted. */
export type Change = [string, string | null, string]

export interface AuditEvent {
  id: string
  t: number
  type: TypeId
  actor: Actor
  /** The person an agent acted for. */
  on?: string
  s: Seg[]
  via?: string
  repo?: string
  /** Events of one task share a thread. */
  th?: string
  target?: string
  pr?: true | number
  prn?: number
  ip?: string
  city?: string
  dev?: string
  fail?: boolean
  why?: string
  ch: Change[]
}
type NewEvent = Omit<AuditEvent, 'id' | 'ch'> & { ch?: Change[] }

const M = Object.fromEntries(MEMBERS.map((m) => [m.n, m])) as Record<string, Member>
// This design signs Tomás in with GitHub (the shared sample says Okta).
const SIGNIN: Record<string, 'okta' | 'github'> = { 'Tomás Novak': 'github' }
const signinOf = (m: Member) => SIGNIN[m.n] ?? m.signin

export function person(n: string): Actor {
  const m = M[n]
  return { kind: 'person', n, e: m ? m.e : n, role: m ? m.role : '', groups: m ? m.groups : [] }
}
/** The live workspace's people and their group ids, by name. */
let LIVE_GROUPS: Map<string, string[]> | null = null
export const setLiveGroups = (m: Map<string, string[]> | null) => void (LIVE_GROUPS = m)
export const groupsOfName = (n: string): string[] => (LIVE_GROUPS ? (LIVE_GROUPS.get(n) ?? []) : (M[n]?.groups ?? []))
const SYS = {
  scim: { kind: 'sys', n: 'Okta', tag: 'SCIM', sub: 'Provisioning through SCIM' },
  sso: { kind: 'sys', n: 'Okta', tag: 'SSO', sub: 'Single sign-on' },
  gh: { kind: 'sys', n: 'GitHub', tag: 'GH', sub: 'GitHub App webhook' },
} satisfies Record<string, Actor>
const AG = { R: { kind: 'agent', n: NAME, cls: 'p2', l: 'L' } } satisfies Record<string, Actor>

const CITY = ['Bengaluru, India', 'Mumbai, India', 'Pune, India', 'Hyderabad, India', 'Delhi, India', 'Chennai, India', 'Lisbon, Portugal', 'Berlin, Germany', 'Nairobi, Kenya', 'Singapore']
const DEV = ['Chrome on macOS', 'Safari on macOS', 'Firefox on Ubuntu', 'Edge on Windows', 'Phone app on iPhone', 'Phone app on Android']
/** Where a person usually signs in from (stable per name). */
export function home(n: string) {
  const i = [...n].reduce((a, c) => a + c.charCodeAt(0), 0)
  return { city: CITY[i % CITY.length]!, ip: ['203.0.113.', '198.51.100.', '192.0.2.'][i % 3]! + (20 + (i % 200)), dev: DEV[i % DEV.length]! }
}
const TASKS: [string, string, string][] = [
  ['Retry failed UPI callbacks', 'billing-api', 'Ishaan Mehta'], ['Refund to the original method', 'billing-api', 'Fatima Zahra'], ['GST invoice PDF layout', 'billing-api', 'Kavya Reddy'], ['Split payments in the cart', 'kirana-app', 'Pooja Shah'],
  ['Product page loading skeletons', 'dukaan-web', 'Lucía Fernández'], ['Move button tokens to the design system', 'design-system', 'Ritu Malhotra'], ['Sync wishlists across devices', 'dukaan-web', 'Simran Kaur'],
  ['Postgres 17 upgrade plan', 'ride-share-server', 'Rahul Verma'], ['Trace IDs in every log line', 'ride-share-server', 'Amara Nwosu'], ['Offline cart on Android', 'kirana-app', 'Samuel Mensah'],
  ['Hindi number formatting', 'kirana-app', 'Arjun Nair'], ['Push alerts for order updates', 'kirana-app', 'Vikram Singh'], ['Backfill November orders', 'data-pipelines', 'Mei Lin'], ['Daily sales dashboard query', 'data-pipelines', 'Priya Raman'],
  ['Rotate webhook signing secrets', 'billing-api', 'Aisha Bello'], ['Dependency audit for ride-share', 'ride-share-server', 'Zainab Yusuf'], ['UPI QR on the receipt', 'kirana-app', 'Tara Joshi'], ['Health checks for workers', 'ride-share-server', 'Kwame Asante'],
  ['Faster cold starts', 'ride-share-server', 'Omar Siddiqui'], ['Dark mode icons', 'kirana-app', 'Diego Alvarez'], ['Dedupe customer events', 'data-pipelines', 'Nadia Haddad'], ['Pin GitHub Actions to SHAs', 'billing-api', 'Adaeze Obi'],
  ['Secret scanning in CI', 'ride-share-server', 'Jonas Berg'], ['Card tokenisation tests', 'billing-api', 'Leila Karimi'], ['Accessible cart drawer', 'dukaan-web', 'Elif Demir'], ['Partition the orders table', 'data-pipelines', 'Marco Bianchi'],
  ['Wallet top-up limits', 'billing-api', 'Ananya Gupta'], ['Hindi language menu', 'kirana-app', 'Akashdeep'], ['Invoice GST rounding', 'billing-api', 'Akashdeep'], ['Lock down CORS on billing-api', 'billing-api', 'Sofia Petrova'],
]
const q2 = (x: string) => '\u201c' + x + '\u201d'

/** A log under construction: ids are made from the time and a counter. */
export class Log {
  events: AuditEvent[] = []
  private seq = 0
  add(e: NewEvent): AuditEvent {
    const ev: AuditEvent = { ...e, id: 'evt_' + ((e.t / 1000) | 0).toString(36) + (this.seq++).toString(36).padStart(3, '0'), ch: e.ch ?? [] }
    this.events.push(ev)
    return ev
  }
}

/** Fills where a person was signing in from, when the event doesn't say. */
export function withPlace(e: AuditEvent) {
  if (!e.ip && e.actor.kind === 'person') Object.assign(e, home(e.actor.n))
  return e
}

/** The week of sample events, newest first. */
export function seedLog(now = NOW0): Log {
  let rs = 7
  const rnd = () => {
    rs |= 0
    rs = (rs + 0x6d2b79f5) | 0
    let t = Math.imul(rs ^ (rs >>> 15), 1 | rs)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const pick = <X,>(a: readonly X[]) => a[Math.floor(rnd() * a.length)]!
  const log = new Log()
  const add = (e: NewEvent) => log.add(e)
  let thread = 0
  const ACTIVE = MEMBERS.filter((m) => m.status !== 'suspended' && m.n !== 'Neha Kapoor')

  function genTask(t0: number, [title, repo, by]: [string, string, string]) {
    const th = 'task' + ++thread
    const a = person(by)
    add({ t: t0, type: 'task', actor: a, s: s`started the task ${b(q2(title))} in ${code(repo)}`, repo, th, target: title, via: 'Web app' })
    const t1 = t0 + (30 + rnd() * 70) * MIN
    if (t1 < now) add({ t: t1, type: 'task', actor: AG.R, on: by, s: s`signed off on ${b(q2(title))} after ${Math.round(40 + rnd() * 400)} tests passed`, repo, th, target: title, via: 'Agent, on behalf of ' + by })
    const t2 = t1 + (20 + rnd() * 160) * MIN
    if (t2 < now && rnd() > 0.12) {
      add({ t: t2, type: 'pr', actor: a, s: s`opened pull request ${b('#PR')} in ${code(repo)} from ${q2(title)}`, repo, th, target: title, pr: true, via: 'Web app' })
      const t3 = t2 + (3 + rnd() * 26) * H
      if (t3 < now && rnd() > 0.3) add({ t: t3, type: 'pr', actor: SYS.gh, s: s`reports pull request ${b('#PR')} in ${code(repo)} was merged by ${b(rnd() > 0.5 ? by : 'Wei Chen')}`, repo, th, target: title, pr: true, via: 'GitHub App' })
    }
  }

  for (let d = 0; d < 7; d++) {
    const weekend = d < 2
    const xmas = d === 6
    const n = weekend ? 9 : xmas ? 12 : 30
    for (let i = 0; i < n; i++) {
      let h = Math.round(9 + Math.pow(rnd(), 0.9) * 11 + (rnd() - 0.5) * 3)
      h = Math.max(0, Math.min(23, h))
      const t = START + (d * 24 + h) * H + Math.floor(rnd() * 60) * MIN
      if (t > now - 20 * MIN) continue
      const r = rnd()
      const m = pick(ACTIVE)
      const hm = home(m.n)
      const gh = signinOf(m) === 'github'
      if (r < 0.3) add({ t, type: 'signin', actor: person(m.n), s: [gh ? 'signed in with GitHub' : 'signed in with Okta'], via: gh ? 'GitHub' : 'Okta single sign-on', ...hm })
      else if (r < 0.33) add({ t, type: 'signin', actor: person(m.n), s: ['couldn\u2019t sign in: the one-time code had expired'], fail: true, via: 'Okta single sign-on', ...hm })
      else if (r < 0.66) {
        const tk = TASKS[Math.floor(rnd() * TASKS.length)]!
        if (t < now) genTask(t, tk)
      } else if (r < 0.72) {
        const k = pick(['ci-deploy', 'linear-sync', 'nightly-backfill', 'sentry-triage'])
        const ad = pick(['Wei Chen', 'Aisha Bello', 'Rohan Das'])
        const text = rnd() > 0.4 ? s`created the API key ${b(k)} with access to start tasks` : s`rotated the secret ${code(pick(['STRIPE_WEBHOOK_SECRET', 'SENTRY_DSN', 'MAPS_API_KEY']))} in ${code(pick(['billing-api', 'kirana-app', 'ride-share-server']))}`
        add({ t, type: 'keys', actor: person(ad), s: text, via: 'Admin console', ch: [['Value', 'hidden', 'hidden']] })
      } else if (r < 0.78) {
        const ad = pick(['Meera Iyer', 'Wei Chen', 'Daniel Okafor'])
        const who = pick(ACTIVE).n
        const text = s`added ${b(who)} to ${pick(['Mobile', 'Platform', 'Data', 'Storefront'])}`
        const g = GNAME[M[who]!.groups[0]!]
        add({ t, type: 'people', actor: person(ad), s: text, via: 'Admin console', ch: [['Groups', g, g + ', ' + pick(['Mobile', 'Platform', 'Data'])]] })
      } else if (r < 0.84) {
        const actor = person(pick(['Akashdeep', 'Meera Iyer', 'Wei Chen']))
        const text = pick<Seg[]>([
          s`connected ${b('Linear')} to the workspace`,
          s`changed the Slack channel for approvals to ${code('#eng-approvals')}`,
          ['turned on weekly usage emails for group leads'],
          s`updated the billing contact to ${b('finance@kirana.example')}`,
        ])
        add({ t, type: 'ws', actor, s: text, via: 'Admin console' })
      } else if (r < 0.9) add({ t, type: 'signin', actor: person(m.n), s: ['signed out of all devices'], via: 'Web app', ...hm })
      else {
        const tk = TASKS[Math.floor(rnd() * TASKS.length)]!
        add({ t, type: 'task', actor: person(tk[2]), s: s`stopped the task ${b(q2(tk[0]))}. It used ${Math.round(4 + rnd() * 30)} minutes`, repo: tk[1], via: 'Web app', target: tk[0] })
      }
    }
  }

  // The events the admin overview shows, in the same words.
  const ago = (m: number) => now - m * MIN
  add({ t: ago(12), type: 'people', actor: person('Meera Iyer'), s: s`changed ${b('Rohan Das')} from Member to Admin`, via: 'Admin console', ip: '203.0.113.48', city: 'Bengaluru, India', dev: 'Chrome on macOS', ch: [['Role', 'Member', 'Admin'], ['Can change policies', 'No', 'Yes']] })
  add({ t: ago(38), type: 'people', actor: SYS.scim, s: s`created ${b('Neha Kapoor')} and added them to Payments`, via: 'SCIM 2.0 from Okta', ch: [['Status', null, 'Active'], ['Role', null, 'Member'], ['Groups', null, 'Payments']] })
  const th = 'task' + ++thread
  const RL = 'Rate limit the trips API'
  add({ t: ago(250), type: 'task', actor: person('Wei Chen'), s: s`started the task ${b(q2(RL))} in ${code('ride-share-server')}`, repo: 'ride-share-server', th, target: RL, via: 'Web app' })
  add({ t: ago(95), type: 'task', actor: AG.R, on: 'Wei Chen', s: s`signed off on ${b(q2(RL))} after 188 tests passed`, repo: 'ride-share-server', th, via: 'Agent, on behalf of Wei Chen' })
  add({ t: ago(84), type: 'task', actor: person('Kwame Asante'), s: s`approved ${b(q2(RL))} as the Platform reviewer`, repo: 'ride-share-server', th, via: 'Inbox' })
  add({ t: ago(60), type: 'pr', actor: person('Wei Chen'), s: s`opened pull request ${b('#482')} in ${code('ride-share-server')} from ${q2(RL)}`, repo: 'ride-share-server', th, pr: 482, via: 'Web app', ip: '198.51.100.71', city: 'Singapore', dev: 'Chrome on macOS' })
  add({ t: ago(180), type: 'policy', actor: person('Akashdeep'), s: s`turned on ${b('Require a human approval')} for ${code('billing-api')}`, repo: 'billing-api', via: 'Admin console', why: 'Card and UPI code should never merge with no person reading it.', ip: '203.0.113.12', city: 'Bengaluru, India', dev: 'Safari on macOS', ch: [['Review before a pull request', 'An approval from a teammate', 'An approval from a group lead']] })
  add({ t: ago(300), type: 'policy', actor: person('Aisha Bello'), s: s`added ${code('api.razorpay.example')} to the network allowlist of ${code('billing-api')} setup`, repo: 'billing-api', via: 'Environments', ch: [['Allowlist', 'registry.npmjs.org, github.com', 'registry.npmjs.org, github.com, api.razorpay.example']] })
  add({ t: ago(360), type: 'signin', actor: SYS.sso, s: s`blocked a GitHub sign-in for ${b('tomas.n@kirana.example')}: company sign-in is required for Platform`, fail: true, via: 'Okta single sign-on', ip: '192.0.2.144', city: 'Berlin, Germany', dev: 'Firefox on Ubuntu' })
  add({ t: Date.UTC(2026, 11, 22, 10, 40), type: 'policy', actor: person('Akashdeep'), s: s`gave ${b('Meera Iyer')} an exception: 5 tasks at once until January 10`, via: 'Policies', why: 'UPI launch week', ch: [['Tasks at once', '3 (Payments)', '5 until Jan 10']] })
  add({ t: Date.UTC(2026, 11, 23, 6, 5), type: 'policy', actor: person('Wei Chen'), s: s`gave ${b('Rahul Verma')} an exception: tasks may work 180 minutes until January 3`, via: 'Policies', why: 'Postgres 17 upgrade rehearsal', ch: [['Task length', '120 minutes', '180 minutes until Jan 3']] })
  add({ t: Date.UTC(2026, 11, 24, 12, 25), type: 'ws', actor: person('Akashdeep'), s: s`set the Payments budget to ${b('2,600 hours')} a month with an alert at 80%`, via: 'Billing', ch: [['Budget', '2,200 hours', '2,600 hours'], ['Alert', '90%', '80%'], ['At the budget', 'Pause new tasks', 'Ask an admin']] })
  add({ t: Date.UTC(2026, 11, 23, 8, 50), type: 'people', actor: person('Meera Iyer'), s: s`invited ${b('ravi.k@kirana.example')} to Payments as a Member`, via: 'Admin console', ch: [['Invitation', null, 'Pending, expires Dec 30']] })
  add({ t: Date.UTC(2026, 11, 20, 5, 15), type: 'people', actor: person('Daniel Okafor'), s: s`invited ${b('j.morales@kirana.example')} to Storefront as a Member`, via: 'Admin console', ch: [['Invitation', null, 'Pending, expires Dec 27']] })
  add({ t: Date.UTC(2026, 11, 19, 9, 30), type: 'people', actor: person('Wei Chen'), s: s`invited ${b('dev.patel@contractor.example')} to Platform as a Viewer`, via: 'Admin console', ch: [['Invitation', null, 'Pending, expires Dec 26']] })
  add({ t: Date.UTC(2026, 11, 24, 4, 0), type: 'keys', actor: person('Rohan Das'), s: s`added an ${b('AWS Bedrock')} key to the workspace vault`, via: 'Providers', ch: [['Providers with keys', 'Anthropic, OpenAI, Google AI Studio', 'Anthropic, OpenAI, Google AI Studio, AWS Bedrock']] })
  add({ t: Date.UTC(2026, 11, 21, 7, 10), type: 'policy', actor: person('Meera Iyer'), s: s`changed ${b('Tasks at once')} for Payments from 4 to 3`, via: 'Policies', why: 'Keep billing-api reviews manageable before the UPI launch.', ch: [['Tasks at once', '4', '3']] })

  // Number the pull requests in time order, then newest first.
  const ev = log.events
  ev.sort((x, y) => x.t - y.t)
  let pr = 431
  for (const e of ev) {
    if (e.pr === true) {
      if (e.actor.kind === 'person') e.prn = pr++
      else {
        const o = ev.find((x) => x.th === e.th && x.prn)
        e.prn = o ? o.prn : pr++
      }
      e.s = e.s.map((x) => (typeof x === 'object' && 'b' in x && x.b === '#PR' ? { b: '#' + e.prn } : x))
    } else if (e.pr) e.prn = e.pr
  }
  ev.reverse()
  ev.forEach(withPlace)
  return log
}

/** The "New workspace" preview: the first three events of a new workspace. */
export function emptyLog(now = NOW0): Log {
  const log = new Log()
  log.add({ t: now - 4 * MIN, type: 'ws', actor: person('Akashdeep'), s: s`connected the GitHub App to ${b('kirana-labs')} with access to 6 repositories`, via: 'Onboarding', ch: [['Repositories', null, '6 selected']] })
  log.add({ t: now - 7 * MIN, type: 'ws', actor: person('Akashdeep'), s: s`created the workspace ${b('Kirana Labs')} on the Team plan`, via: 'Onboarding', ch: [['Plan', null, 'Team, 1 seat']] })
  log.add({ t: now - 8 * MIN, type: 'signin', actor: person('Akashdeep'), s: ['signed in with Google Workspace'], via: 'Google Workspace', ip: '203.0.113.12', city: 'Bengaluru, India', dev: 'Safari on macOS' })
  return log
}

/** Events that arrive while the page is live, in turn. */
export const LIVE: (() => NewEvent)[] = [
  () => ({ t: 0, type: 'signin', actor: person('Kenji Watanabe'), s: ['signed in with Okta'], via: 'Okta single sign-on' }),
  () => ({ t: 0, type: 'task', actor: person('Felix Wagner'), s: s`started the task ${b('\u201cFaster app start on Android\u201d')} in ${code('kirana-app')}`, repo: 'kirana-app', via: 'Web app' }),
  () => ({ t: 0, type: 'task', actor: AG.R, on: 'Samuel Mensah', s: s`signed off on ${b('\u201cOffline cart on Android\u201d')} after 264 tests passed`, repo: 'kirana-app', via: 'Agent, on behalf of Samuel Mensah' }),
  () => ({ t: 0, type: 'pr', actor: person('Samuel Mensah'), s: s`opened pull request ${b('#483')} in ${code('kirana-app')} from \u201cOffline cart on Android\u201d`, repo: 'kirana-app', via: 'Phone app' }),
  () => ({ t: 0, type: 'people', actor: person('Neha Kapoor'), s: ['accepted the invitation and joined Payments'], via: 'Invitation link', ch: [['Status', 'Invited', 'Active']] }),
  () => ({ t: 0, type: 'signin', actor: person('Ananya Gupta'), s: ['signed in with Okta'], via: 'Okta single sign-on' }),
  () => ({ t: 0, type: 'task', actor: person('Sofia Petrova'), s: s`started the task ${b('\u201cLock down CORS on billing-api\u201d')} in ${code('billing-api')}`, repo: 'billing-api', via: 'Web app' }),
]

// ---------- export ----------
export type ColId = 'time' | 'actor' | 'email' | 'type' | 'action' | 'repo' | 'ip' | 'changes' | 'id'
export const COLS: [ColId, string][] = [
  ['time', 'Time (UTC)'], ['actor', 'Who'], ['email', 'Email'], ['type', 'Type'], ['action', 'What happened'],
  ['repo', 'Repository'], ['ip', 'IP address'], ['changes', 'Before and after'], ['id', 'Event ID'],
]
export type DestId = 'datadog' | 's3' | 'https'
export const DESTS: { id: DestId; n: string; d: string }[] = [
  { id: 'datadog', n: 'Datadog', d: 'Logs, in your Datadog site' },
  { id: 's3', n: 'Amazon S3', d: 'One JSON file per hour' },
  { id: 'https', n: 'HTTPS endpoint', d: 'Signed POST for each event' },
]
export const DD_SITES = ['US1 \u00b7 datadoghq.com', 'EU1 \u00b7 datadoghq.eu', 'AP1 \u00b7 ap1.datadoghq.com']
export const S3_REGIONS = ['ap-south-1 \u00b7 Mumbai', 'eu-central-1 \u00b7 Frankfurt', 'us-east-1 \u00b7 N. Virginia']
