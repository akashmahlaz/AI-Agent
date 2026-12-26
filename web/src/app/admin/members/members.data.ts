// Page-only content for /admin/members (design: members.html): what each
// role means, what each role can do, and the sample activity lines in the
// member drawer. The people, groups and invites come from @/app/org/data.
import { MEMBERS, type Group, type Invite, type Member, type OrgRole } from '@/app/org/data'

/** A group as this page holds it: admins can rename groups and add new ones. */
export type PGroup = Omit<Group, 'id'> & { id: string }
/** A member as this page holds it (their groups may include a new group). */
export type Person = Omit<Member, 'groups'> & { groups: string[] }
export type PInvite = Omit<Invite, 'groups'> & { groups: string[]; /** The server's id, when live. */ id?: string }
export type GroupMap = Record<string, PGroup>

export const ROLES: OrgRole[] = ['Owner', 'Admin', 'Member', 'Viewer']

/** One line on each role, as the role dialog and the drawer explain it. */
export const ROLE_D: Record<OrgRole, string> = {
  Owner: 'Everything an admin can do, plus billing, deleting the workspace and handing over ownership. There is one owner.',
  Admin: 'Manages people, groups, policies, environments and single sign-on. Sees the audit log.',
  Member: 'Starts tasks in their groups, reviews the agents\u2019 work and opens pull requests.',
  Viewer: 'Reads tasks, plans and reviews in their groups. Can comment, can\u2019t start agents.',
}

export interface Cap {
  /** What they can do. */
  l: string
  roles: OrgRole[]
  /** A short note under it. */
  note?: string
}

/** The roles matrix: what each role can do. */
export const CAPS: Cap[] = [
  { l: 'Read tasks, plans and reviews in their groups', roles: ['Owner', 'Admin', 'Member', 'Viewer'], note: 'Comments too' },
  { l: 'Start tasks and hand work to the agents', roles: ['Owner', 'Admin', 'Member'], note: 'Uses the shared pool of hours' },
  { l: 'Open pull requests and approve where a policy asks', roles: ['Owner', 'Admin', 'Member'], note: 'Never on their own pull request' },
  { l: 'Invite people and manage groups', roles: ['Owner', 'Admin'] },
  { l: 'Change policies, environments and secrets', roles: ['Owner', 'Admin'], note: 'Every change lands in the audit log' },
  { l: 'Set up single sign-on and SCIM', roles: ['Owner', 'Admin'] },
  { l: 'Read the audit log', roles: ['Owner', 'Admin'] },
  { l: 'Billing, budgets and invoices', roles: ['Owner'] },
  { l: 'Delete the workspace or hand over ownership', roles: ['Owner'] },
]

export const has = (role: OrgRole, c: Cap) => c.roles.includes(role)

/** Sort order for the Role column. */
export const ROLE_ORDER: Record<OrgRole, number> = { Owner: 0, Admin: 1, Member: 2, Viewer: 3 }

/** Sample lines for a member's recent activity (picked by their id). */
export const RECENT = [
  'Opened pull request #482 in ride-share-server',
  'Started \u201cRate limit the trips API\u201d',
  'Approved \u201cInvoice GST rounding\u201d',
  'Commented on the plan for \u201cOffline cart\u201d',
  'Merged \u201cFaster search index\u201d',
  'Started \u201cBackfill November orders\u201d',
  'Reviewed \u201cHindi language menu\u201d',
]
export const RECENT_WHEN = ['2h', 'yesterday', '3d']

export type StatusFilter = 'active' | 'new' | 'suspended' | 'github'
export const STATUS_LABEL: Record<StatusFilter, string> = {
  active: 'Active',
  new: 'Joined this week',
  suspended: 'Suspended',
  github: 'GitHub sign-in only',
}

/** The longest hours bar in the table (the design measures from the starting list). */
export const MAX_HOURS = Math.max(...MEMBERS.map((m) => m.hrs))

/** "Meera" for one, "Meera and Wei" for two, "5 people" for more. */
export const names = (ms: Person[]) => (ms.length <= 2 ? ms.map((m) => first(m)).join(' and ') : ms.length + ' people')
export const first = (m: { n: string }) => m.n.split(' ')[0]!

/** "Payments and Platform". */
export const groupNames = (ids: string[], gm: GroupMap, sep = ' and ') => ids.map((g) => gm[g]?.n ?? g).join(sep)

/** An or a: "an admin", "a member". */
export const aRole = (r: OrgRole) => (r === 'Admin' ? 'an ' : 'a ') + r.toLowerCase()

/** Today's prorated share of a seat for the rest of December (7 of 31 days). */
export const PRORATED = (price: number) => Math.round((price * 7) / 31)

/** The four avatars on the "just you" empty state. */
export const EMPTY_FACES = ['Meera Iyer', 'Wei Chen', 'Daniel Okafor', 'Priya Raman']
