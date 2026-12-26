import { GROUPS as ORG_GROUPS, type GroupId } from '@/app/org/data'
import { NAME } from '@/lib/brand'

// Sample content for creating a company workspace (workspace-new.html).
// The live page (no ?state) checks the address with the server, lists the
// person's GitHub repositories (setGh) and creates the workspace for real.

/** The workspace address prefix: name.app/ */
export const HOST = `${NAME}.app/`

export interface GroupOpt {
  id: string
  n: string
  c: string
}

/** The six groups the design offers, from the shared workspace data. */
export const GROUPS: GroupOpt[] = ORG_GROUPS.map(({ id, n, c }) => ({ id, n, c }))
export const GROUP_COLOR = Object.fromEntries(GROUPS.map((g) => [g.id, g.c])) as Record<string, string>
export const GROUP_NAME = Object.fromEntries(GROUPS.map((g) => [g.id, g.n])) as Record<string, string>

/** Colours for groups you add yourself, in turn. */
export const EXTRA_C = ['#5cb8ff', '#d2a463', '#c75cff', '#5cc7b8']

/** The invitations the filled preview starts with. */
export const SAMPLE: Record<GroupId, string> = {
  payments: 'meera@kirana.example, ishaan@kirana.example, fatima.z@kirana.example, ananya.g@kirana.example',
  platform: 'wei@kirana.example, rohan@kirana.example, rahul.v@kirana.example, amara.n@kirana.example, tomas.n@kirana.example',
  storefront: 'daniel@kirana.example, lucia.f@kirana.example, yuki.t@kirana.example',
  mobile: 'kenji@kirana.example, arjun.n@kirana.example',
  data: 'priya@kirana.example, mei.l@kirana.example',
  security: 'aisha@kirana.example, zainab.y@kirana.example',
}

/** Repositories in the GitHub organization: name, language and purpose, the groups matched by name. */
export const GH_REPOS: [name: string, d: string, groups: GroupId[]][] = [
  ['kirana-app', 'TypeScript · The Android and iPhone app', ['payments', 'platform', 'mobile']],
  ['dukaan-web', 'TypeScript · The storefront for shop owners', ['storefront']],
  ['billing-api', 'Go · Invoices, GST and payouts', ['payments', 'security']],
  ['ride-share-server', 'Rust · Drivers, rides and live location', ['platform', 'security']],
  ['design-system', 'TypeScript · Shared components and tokens', ['storefront', 'mobile']],
  ['data-pipelines', 'Python · Pipelines, warehouse and reports', ['platform', 'data']],
  ['kirana-infra', 'HCL · Terraform for the shared AWS account', ['platform']],
  ['marketing-site', 'TypeScript · The public website', ['storefront']],
]
type GhRepo = [name: string, d: string, groups: string[]]
let LIVE_REPOS: { name: string; d: string }[] | null = null
let LIVE_ORG: string | null = null
/** The live repositories (from the person's GitHub) and the account they're under. */
export const setGh = (repos: { name: string; d: string }[], org: string) => {
  LIVE_REPOS = repos
  LIVE_ORG = org
}
/**
 * The repositories to pick from, each with the groups that will use it,
 * matched by name. Live, a repository no group's name matches goes to every
 * group, so nobody's agents are left without code.
 */
export const ghRepos = (groups: GroupOpt[]): GhRepo[] =>
  LIVE_REPOS
    ? LIVE_REPOS.map(({ name, d }) => {
        const hit = groups.filter((g) => name.toLowerCase().includes(g.n.toLowerCase())).map((g) => g.id)
        return [name, d, hit.length ? hit : groups.map((g) => g.id)]
      })
    : GH_REPOS
export const ghOrg = () => LIVE_ORG ?? 'kirana-labs'

/** Picked for you the first time GitHub connects. */
export const FIRST_PICK = ['kirana-app', 'dukaan-web', 'billing-api', 'ride-share-server']

/** Addresses another workspace already has. */
export const TAKEN = ['kirana', 'acme', 'admin', 'app', 'www', 'test']

export const STEPS = ['Company', 'People', 'GitHub', 'Plan', 'Rules', 'Ready'] as const

/** The caption above the picture, one per step. */
export const CAPS = ['Laying the foundation', 'Making room for your teams', 'Wiring in the code', 'Turning on the power', 'Putting up the guardrails', 'Lights on']

export const ROUTES = ['Auto', 'Deep', 'Balanced', 'Fast', 'Your provider key'] as const
export const PARALLEL = [3, 6, 10] as const

export interface Rules {
  review: boolean
  par: number
  net: boolean
  route: string
  /** The budget box as typed, like "3,000". */
  bud: string
}
export const DEFAULT_RULES: Rules = { review: true, par: 6, net: true, route: 'Auto', bud: '3,000' }

/** Seat price a month: monthly, or yearly paid up front. */
export const PRICE = { m: 40, y: 32 } as const
export const HOURS_EACH = 250
export const AV_TONES = ['#ffb38a', '#9db4ff', '#9fe0b5']

export const emails = (t: string) =>
  t
    .split(/[\s,;]+/)
    .map((x) => x.trim())
    .filter(Boolean)
export const validE = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)
export const slugify = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
export const n0 = (n: number) => n.toLocaleString('en-US')
export const budgetOf = (s: string) => +s.replace(/[^0-9]/g, '') || 0
