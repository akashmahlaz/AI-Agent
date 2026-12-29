// Sample data for the admin Roles page (design: roles.html): the plain
// permissions a role is built from, grouped by area, the built-in roles and
// the custom Contractor role, and the starting draft ("Release manager").
// People come from the shared workspace sample (@/app/org/data) until the
// page has the live workspace's (setPeople).
import { MEMBERS } from '@/app/org/data'

/** A person as this page needs them: name, current role (built-in or custom) and status. */
export interface RPerson {
  n: string
  role: string
  status: string
}
export const MEMBERS_SAMPLE: RPerson[] = MEMBERS
let PEOPLE: RPerson[] = import.meta.env.DEV ? MEMBERS : []
/** The people the page works with: the sample's, or the live workspace's. */
export const people = () => PEOPLE
export const setPeople = (list: RPerson[]) => {
  PEOPLE = list
}

/** How far a permission reaches: 0 plain, 1 notable, 2 "Wide reach", 3 Owner only. */
export type Risk = 0 | 1 | 2 | 3

export type AreaId = 'tasks' | 'repos' | 'prs' | 'members' | 'billing' | 'policies' | 'audit'

export interface Perm {
  k: string
  /** Label. */
  l: string
  /** One line under it. */
  d: string
  r: Risk
  a: AreaId
}

export interface Area {
  id: AreaId
  n: string
  p: Perm[]
}

const area = (id: AreaId, n: string, p: [string, string, string, Risk?][]): Area => ({
  id,
  n,
  p: p.map(([k, l, d, r]) => ({ k, l, d, r: r ?? 0, a: id })),
})

export const AREAS: Area[] = [
  area('tasks', 'Tasks', [
    ['t.read', 'See tasks in their groups', 'Transcripts, plans and diffs'],
    ['t.start', 'Start tasks', 'In repositories their groups can open'],
    ['t.all', 'See every task in the workspace', 'Across all six groups', 1],
    ['t.stop', 'Stop anyone\u2019s task in their groups', 'Ends the sandbox; nothing is lost'],
  ]),
  area('repos', 'Repositories', [
    ['r.env', 'Edit setup commands and the network allowlist', 'In environments for their groups', 1],
    ['r.secrets', 'Add and rotate secrets', 'Test values and shared ones; sealed, even from them', 1],
    ['r.live', 'Change what live sites get', 'Live values, and shared secrets live sites use', 1],
    ['r.connect', 'Connect new repositories', 'From your GitHub organization', 1],
  ]),
  area('prs', 'Pull requests', [
    ['p.open', 'Open pull requests from finished tasks', 'To branches their policy allows'],
    ['p.approve', 'Approve for their group', 'The human sign-off before a pull request'],
    ['p.release', 'Open pull requests to release/* branches', 'Protected branches stay protected in GitHub', 1],
  ]),
  area('members', 'Members', [
    ['m.invite', 'Invite people', 'Seats are billed when they accept'],
    ['m.roles', 'Change roles and groups', 'Including giving out this role', 2],
    ['m.remove', 'Suspend and remove people', 'Their running tasks stop', 2],
    ['m.tokens', 'Manage service accounts and tokens', 'On the API tokens page', 1],
    ['m.owner', 'Transfer ownership or delete the workspace', 'Only the Owner, never a custom role', 3],
  ]),
  area('billing', 'Billing', [
    ['b.usage', 'See usage and spend', 'By team, person and repository'],
    ['b.manage', 'Change plan, budgets and payment', 'And download invoices', 2],
  ]),
  area('policies', 'Policies', [
    ['po.read', 'See policies', 'What agents may do and where'],
    ['po.edit', 'Change policies and give exceptions', 'Never past the workspace ceiling', 2],
    ['po.sso', 'Change single sign-on and SCIM', 'Could lock people out', 2],
  ]),
  area('audit', 'Audit', [
    ['a.read', 'Read the audit log', 'Every sign-in, change and task', 1],
    ['a.export', 'Export the audit log', 'And stream it to your tools', 1],
  ]),
]

export const PERM: Record<string, Perm> = Object.fromEntries(AREAS.flatMap((a) => a.p.map((p) => [p.k, p])))
export const ALLK = Object.keys(PERM)

export const SIGN_DEFAULT = 'Okta, like everyone else'
export const SIGN_OPTIONS = [SIGN_DEFAULT, 'Okta or GitHub'] as const

/** The live workspace's name and company sign-in, for the builder's wording. */
let LABELS: { ws: string; idp: string } | null = null
export const setLabels = (l: { ws: string; idp: string | null } | null) => {
  LABELS = l ? { ws: l.ws, idp: l.idp ?? 'Single sign-on' } : null
}
/** A sign-in option or an access-ends label as the live workspace words it. */
export const liveLabel = (l: string) => (LABELS ? l.replace(/Okta/g, LABELS.idp).replace('Kirana Labs', LABELS.ws || 'the workspace') : l)
export const ENDS_OPTIONS: [number, string][] = [
  [0, 'Never, while they\'re in Kirana Labs'],
  [30, '30 days after it\'s given'],
  [90, '90 days after it\'s given'],
  [180, '180 days after it\'s given'],
]

export interface Role {
  n: string
  /** Colour of its square. */
  c: string
  d: string
  /** Built in: can't change. */
  fixed?: boolean
  custom?: boolean
  p: string[]
  ends?: number
  sign?: string
  /** For custom roles, the people who have it. Built-in roles count MEMBERS. */
  people?: string[]
}

export const BUILT_IN: Role[] = [
  { n: 'Owner', c: '#ff8a5c', d: 'Everything, including ownership and deleting the workspace.', fixed: true, p: ALLK },
  { n: 'Admin', c: '#7a8cff', d: 'Manages people, groups, policies and sign-in.', fixed: true, p: ALLK.filter((k) => !['m.owner', 'b.manage'].includes(k)) },
  { n: 'Member', c: '#8c8d96', d: 'Starts tasks and opens pull requests in their groups.', fixed: true, p: ['t.read', 't.start', 'p.open', 'b.usage', 'po.read'] },
  { n: 'Viewer', c: '#c9c7c3', d: 'Reads tasks and reviews. Can\u2019t start agents.', fixed: true, p: ['t.read', 'po.read'] },
]

export const CONTRACTOR: Role = {
  n: 'Contractor',
  c: '#3fb27f',
  d: 'Starts tasks in one group. Access ends after 90 days.',
  custom: true,
  p: ['t.read', 't.start', 'p.open'],
  ends: 90,
  sign: 'Okta or GitHub',
  people: ['Sara Lindqvist', 'Omar Siddiqui'],
}

/** The role being built. */
export interface Draft {
  n: string
  p: string[]
  ends: number
  sign: string
  people: string[]
}

export const DRAFT0: Draft = {
  n: 'Release manager',
  p: ['t.read', 't.start', 't.all', 'p.open', 'p.approve', 'p.release', 'b.usage', 'po.read', 'a.read'],
  ends: 0,
  sign: SIGN_DEFAULT,
  people: ['Rahul Verma', 'Kwame Asante', 'Rohan Das'],
}

/** "Built-in only": the empty draft that starts from Member. */
export const DRAFT_NOCUSTOM: Draft = { n: '', p: ['t.read', 't.start', 'p.open', 'po.read'], ends: 0, sign: SIGN_DEFAULT, people: [] }

export const DRAFT_COLOR = '#ff5c8a'

export const cloneDraft = (d: Draft): Draft => ({ ...d, p: [...d.p], people: [...d.people] })

/** A person's current built-in role. */
export const roleOf = (n: string) => PEOPLE.find((x) => x.n === n)?.role ?? 'Member'
export const countRole = (n: string) => PEOPLE.filter((m) => m.role === n).length
export const peopleIn = (r: Role) => (r.custom ? (r.people ?? []) : PEOPLE.filter((m) => m.role === r.n).map((m) => m.n))

/** Short labels for the gain/loss chips. */
export const shortLabel = (k: string) =>
  PERM[k]!.l.replace('Open pull requests from finished tasks', 'Open pull requests')
    .replace('Open pull requests to release/* branches', 'Release branches')
    .replace(' and the network allowlist', '')
    .replace('Change policies and give exceptions', 'Change policies')

/** "a, b and c" / "a, b or c". */
export const list = (a: string[], last = 'and') => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' ' + last + ' ' + a[a.length - 1])

/** How much of the workspace a set of permissions can change: 0–10 bars and a word. */
export function reach(p: string[]) {
  const score = p.reduce((a, k) => a + [1, 2, 4, 6][PERM[k]!.r]!, 0)
  const lv = Math.min(10, Math.ceil(score / 6.2))
  const word = lv <= 3 ? 'Narrow' : lv <= 6 ? 'Medium' : lv <= 8 ? 'Wide' : 'Nearly Admin'
  return { lv, word }
}
