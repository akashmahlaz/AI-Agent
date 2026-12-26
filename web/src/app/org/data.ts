// The sample team workspace every team and admin design shows: Kirana Labs,
// 48 members in 6 groups, their repositories, plan, hours and invites.
// Nothing here comes from the server yet. When it does, replace these
// exports with queries of the same shape and the pages keep working.

export type GroupId = 'payments' | 'storefront' | 'platform' | 'mobile' | 'data' | 'security'

export interface Group {
  id: GroupId
  /** Name as shown. */
  n: string
  /** The group's colour (dots, bars, lanes). */
  c: string
  lead: string
  repos: string[]
  /** One line on what the group owns. */
  d: string
  /** Live: the identity provider's group SCIM keeps it in step with, if any. */
  scim?: string | null
}

export type OrgRole = 'Owner' | 'Admin' | 'Member' | 'Viewer'
export type SignIn = 'okta' | 'github'
export type MemberStatus = 'active' | 'suspended' | 'new'

export interface Member {
  id: number
  /** Full name. */
  n: string
  /** Work email. */
  e: string
  role: OrgRole
  groups: GroupId[]
  /** Last active, in minutes ago (0 is now). */
  last: number
  signin: SignIn
  /** Live: how they sign in, in words ("Google", "Email and password", "GitHub"). */
  via?: string
  status: MemberStatus
  /** Agent hours used this month. */
  hrs: number
  /** Tasks this month. */
  tasks: number
  /** Live: pull requests merged this month, SCIM-provisioned, signed-in sessions. */
  merged?: number
  provisioned?: boolean
  sessions?: number
  joined: string
}

export interface Invite {
  e: string
  role: OrgRole
  groups: GroupId[]
  by: string
  sent: string
  st: 'pending' | 'bounced' | 'expired'
  exp: string
  /** From outside the company domain. */
  ext?: boolean
}

/** The workspace, its enterprise account and its plan. */
export const WORKSPACE = {
  id: 'kirana',
  name: 'Kirana Labs',
  /** The short tag next to the name in the sidebar. */
  plan: 'Team',
  enterprise: 'Kirana Group',
  domain: 'kirana.example',
  githubOrg: 'kirana-labs',
  renews: 'January 1',
  /** The signed-in person's role here. */
  myRole: 'Owner' as OrgRole,
}

/** The other workspace in the switcher: the person's own. */
export const PERSONAL = { id: 'personal', name: 'Personal', plan: 'Pro', note: 'just you' }

/** Team plan prices: $40 a member a month, 250 pooled hours each, extra hours $0.25. */
export const PRICE = 40
export const POOL = 250
export const EXTRA = 0.25
/** Unread items in the team inbox (the sidebar's badge). */
export const INBOX_UNREAD = 3

/** The monthly budget the owner set. */
export const BUDGET = 3000

export const GROUPS: Group[] = [
  { id: 'payments', n: 'Payments', c: '#ff8a5c', lead: 'Meera Iyer', repos: ['billing-api', 'kirana-app'], d: 'Checkout, UPI, invoices and refunds' },
  { id: 'storefront', n: 'Storefront', c: '#ff5c8a', lead: 'Daniel Okafor', repos: ['dukaan-web', 'design-system'], d: 'The shop on the web and its components' },
  { id: 'platform', n: 'Platform', c: '#7a8cff', lead: 'Wei Chen', repos: ['ride-share-server', 'kirana-app', 'data-pipelines'], d: 'APIs, infrastructure and developer tooling' },
  { id: 'mobile', n: 'Mobile', c: '#ffb35c', lead: 'Kenji Watanabe', repos: ['kirana-app', 'design-system'], d: 'The Android and iPhone apps' },
  { id: 'data', n: 'Data', c: '#3fb27f', lead: 'Priya Raman', repos: ['data-pipelines'], d: 'Pipelines, warehouse and reporting' },
  { id: 'security', n: 'Security', c: '#8a63d2', lead: 'Aisha Bello', repos: ['billing-api', 'ride-share-server'], d: 'Reviews, secrets and incident response' },
]

/** Groups by id. */
export const G = Object.fromEntries(GROUPS.map((g) => [g.id, g])) as Record<GroupId, Group>

/** The workspace's repositories, in the designs' order. */
export const REPOS = ['kirana-app', 'dukaan-web', 'billing-api', 'ride-share-server', 'design-system', 'data-pipelines'] as const
export type Repo = (typeof REPOS)[number]

// name, role, groups, last active (minutes ago), sign-in, status
const RAW: [string, OrgRole, GroupId[], number, SignIn, MemberStatus][] = [
  ['Akashdeep', 'Owner', ['platform', 'security'], 0, 'okta', 'active'],
  ['Meera Iyer', 'Admin', ['payments'], 12, 'okta', 'active'],
  ['Wei Chen', 'Admin', ['platform'], 3, 'okta', 'active'],
  ['Aisha Bello', 'Admin', ['security'], 40, 'okta', 'active'],
  ['Rohan Das', 'Admin', ['payments', 'platform'], 75, 'okta', 'active'],
  ['Daniel Okafor', 'Member', ['storefront'], 8, 'okta', 'active'],
  ['Kenji Watanabe', 'Member', ['mobile'], 22, 'okta', 'active'],
  ['Priya Raman', 'Member', ['data'], 5, 'okta', 'active'],
  ['Ishaan Mehta', 'Member', ['payments'], 1, 'okta', 'active'],
  ['Sara Lindqvist', 'Viewer', ['storefront'], 4320, 'github', 'active'],
  ['Lucía Fernández', 'Member', ['storefront'], 18, 'okta', 'active'],
  ['Tomás Novak', 'Member', ['platform'], 260, 'okta', 'active'],
  ['Fatima Zahra', 'Member', ['payments'], 31, 'okta', 'active'],
  ['Arjun Nair', 'Member', ['mobile'], 55, 'okta', 'active'],
  ['Hannah Weiss', 'Member', ['data'], 140, 'okta', 'active'],
  ['Zainab Yusuf', 'Member', ['security'], 95, 'okta', 'active'],
  ['Mateo Rossi', 'Member', ['storefront', 'mobile'], 600, 'okta', 'active'],
  ['Ananya Gupta', 'Member', ['payments'], 14, 'okta', 'active'],
  ['Oliver Byrne', 'Member', ['platform'], 1500, 'okta', 'active'],
  ['Nadia Haddad', 'Member', ['data'], 70, 'okta', 'active'],
  ['Samuel Mensah', 'Member', ['mobile'], 9, 'okta', 'active'],
  ['Yuki Tanaka', 'Member', ['storefront'], 330, 'okta', 'active'],
  ['Kavya Reddy', 'Member', ['payments'], 26, 'okta', 'active'],
  ['Liam O\u2019Connor', 'Viewer', ['data'], 10080, 'github', 'active'],
  ['Amara Nwosu', 'Member', ['platform'], 48, 'okta', 'active'],
  ['Diego Alvarez', 'Member', ['mobile'], 190, 'okta', 'active'],
  ['Sofia Petrova', 'Member', ['security'], 410, 'okta', 'active'],
  ['Rahul Verma', 'Member', ['platform'], 2, 'okta', 'active'],
  ['Elif Demir', 'Member', ['storefront'], 880, 'okta', 'active'],
  ['Noah Fischer', 'Member', ['data'], 2900, 'github', 'active'],
  ['Leila Karimi', 'Member', ['payments'], 66, 'okta', 'active'],
  ['Vikram Singh', 'Member', ['mobile', 'platform'], 37, 'okta', 'active'],
  ['Chloé Martin', 'Viewer', ['storefront'], 5760, 'okta', 'active'],
  ['Kwame Asante', 'Member', ['platform'], 120, 'okta', 'active'],
  ['Mei Lin', 'Member', ['data'], 16, 'okta', 'active'],
  ['Gabriel Silva', 'Member', ['mobile'], 21000, 'github', 'suspended'],
  ['Tara Joshi', 'Member', ['payments'], 44, 'okta', 'active'],
  ['Jonas Berg', 'Member', ['security'], 230, 'okta', 'active'],
  ['Ritu Malhotra', 'Member', ['storefront'], 28, 'okta', 'active'],
  ['Omar Siddiqui', 'Member', ['platform'], 510, 'github', 'active'],
  ['Ingrid Larsen', 'Viewer', ['data'], 7200, 'okta', 'active'],
  ['Neha Kapoor', 'Member', ['payments'], 0, 'okta', 'new'],
  ['Felix Wagner', 'Member', ['mobile'], 1300, 'okta', 'active'],
  ['Simran Kaur', 'Member', ['storefront'], 62, 'okta', 'active'],
  ['Marco Bianchi', 'Member', ['data', 'platform'], 175, 'okta', 'active'],
  ['Adaeze Obi', 'Member', ['security'], 85, 'okta', 'active'],
  ['Ethan Park', 'Viewer', ['mobile'], 16000, 'github', 'suspended'],
  ['Pooja Shah', 'Member', ['payments'], 7, 'okta', 'active'],
]
const HRS = [212, 341, 298, 166, 274, 312, 255, 287, 330, 4, 241, 118, 268, 196, 151, 177, 88, 290, 61, 205, 236, 142, 263, 0, 219, 133, 97, 305, 74, 22, 228, 247, 9, 159, 281, 0, 214, 126, 238, 102, 6, 3, 69, 222, 148, 171, 0, 266]
const JOINED = ['Sep 2026', 'Sep 2026', 'Sep 2026', 'Oct 2026', 'Sep 2026']
const SHORT_EMAIL = ['meera', 'wei', 'aisha', 'rohan', 'daniel', 'kenji', 'priya', 'ishaan', 'sara']
const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f\u2019']/g, '').toLowerCase()

/** The 48 members, the signed-in owner first. */
export const MEMBERS: Member[] = RAW.map(([n, role, groups, last, signin, status], i) => {
  const [first = '', lastName = ''] = n.split(' ').map(plain)
  const local = i === 0 ? 'akashdeep' : first + (SHORT_EMAIL.includes(first) ? '' : '.' + (lastName[0] ?? ''))
  return {
    id: i,
    n,
    e: `${local}@${WORKSPACE.domain}`,
    role,
    groups,
    last,
    signin,
    status,
    hrs: HRS[i]!,
    tasks: Math.round(HRS[i]! / 6.5),
    joined: i < 5 ? JOINED[i]! : i === 41 ? 'Dec 24, 2026' : ['Oct 2026', 'Nov 2026', 'Sep 2026', 'Dec 2026'][i % 4]!,
  }
})

/** Invites sent and not yet accepted (3 pending, 1 bounced, 1 expired). */
export const INVITES: Invite[] = [
  { e: 'ravi.k@kirana.example', role: 'Member', groups: ['payments'], by: 'Meera Iyer', sent: '2 days ago', st: 'pending', exp: 'Expires in 5 days' },
  { e: 'j.morales@kirana.example', role: 'Member', groups: ['storefront'], by: 'Daniel Okafor', sent: '5 days ago', st: 'pending', exp: 'Expires in 2 days' },
  { e: 'dev.patel@contractor.example', role: 'Viewer', groups: ['platform'], by: 'Wei Chen', sent: '6 days ago', st: 'pending', exp: 'Expires tomorrow', ext: true },
  { e: 's.ahmed@kirana.exmaple', role: 'Member', groups: ['data'], by: 'Priya Raman', sent: 'Yesterday', st: 'bounced', exp: 'Could not be delivered' },
  { e: 'lena.h@kirana.example', role: 'Member', groups: ['mobile'], by: 'Akashdeep', sent: 'Dec 12', st: 'expired', exp: 'Expired Dec 19' },
]

/** Agent hours the whole workspace used this month, and its pool. */
export const HOURS_USED = MEMBERS.reduce((a, m) => a + m.hrs, 0)
export const HOURS_POOL = MEMBERS.length * POOL

/** A group's share of this month's hours (people in two groups count half in each). */
export const groupHours = (g: GroupId) =>
  Math.round(MEMBERS.filter((m) => m.groups.includes(g)).reduce((a, m) => a + m.hrs / m.groups.length, 0))

/** "Now", "12 min ago", "3h ago", "Yesterday", "3 days ago", "2 weeks ago"… */
export const ago = (m: number) =>
  m === 0
    ? 'Now'
    : m < 60
      ? m + ' min ago'
      : m < 1440
        ? Math.round(m / 60) + 'h ago'
        : m < 2880
          ? 'Yesterday'
          : m < 10080
            ? Math.round(m / 1440) + ' days ago'
            : m < 43200
              ? Math.round(m / 10080) + (Math.round(m / 10080) > 1 ? ' weeks ago' : ' week ago')
              : 'Over a month ago'

/** 1920 → "1,920". */
export const fmt = (n: number) => n.toLocaleString('en-US')
/** 1920 → "$1,920". */
export const money = (n: number) => '$' + Math.round(n).toLocaleString('en-US')
