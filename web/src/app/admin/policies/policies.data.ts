// The policies page's sample rules (design: policies.html): the workspace
// ceiling, each group's narrowed rules and the exceptions in force. Members,
// groups and repositories come from the shared sample workspace. Nothing here
// comes from the server yet: when it does, these exports become queries of
// the same shape.
import { GROUPS, MEMBERS, REPOS as ORG_REPOS, type OrgRole } from '@/app/org/data'

/** Rich text: plain strings, monospaced names and links to other pages. */
export type Seg = string | { mono: string } | { to: string; text: string }
export type Rich = Seg[]

export type RuleId =
  | 'providers' | 'keys' | 'personTasks' | 'groupTasks' | 'taskTime' | 'repos' | 'protected'
  | 'start' | 'prOpen' | 'review' | 'network' | 'share' | 'retention' | 'secrets'

/** A rule's value: a list, a choice or a number. */
export type Val = string | number | string[]

export interface Rule {
  id: RuleId
  cat: 'Models' | 'Capacity' | 'Repositories' | 'Who may act' | 'Network' | 'Data'
  type: 'set' | 'choice' | 'num' | 'review' | 'fixed'
  /** How two groups combine a list: only what both allow, either allows, or both lists together. */
  combine?: 'and' | 'or' | 'add'
  /** Every value a list can hold. */
  uni?: string[]
  mono?: boolean
  /** The sentence, with {v} where the value goes. */
  s?: string
  /** The sentence on the workspace scope, when it differs. */
  sw?: string
  name: string
  hint?: Rich
  unit?: string
  min?: number
  max?: number
  step?: number
  /** Choices, strictest first. */
  order?: string[]
  labels?: Record<string, string>
}

export const PROV = ['Anthropic', 'OpenAI', 'Google AI Studio', 'AWS Bedrock', 'Azure OpenAI', 'Vertex AI']
export const REPOS: string[] = [...ORG_REPOS]
export const DOMAINS = ['registry.npmjs.org', 'pypi.org', 'crates.io', 'proxy.golang.org', 'repo.maven.apache.org', 'github.com']
export const GN = GROUPS.map((g) => g.n)
export const GBN = Object.fromEntries(GROUPS.map((g) => [g.n, g]))
const G_ID = Object.fromEntries(GROUPS.map((g) => [g.id, g.n]))
export const GSIZE: Record<string, number> = Object.fromEntries(GROUPS.map((g) => [g.n, MEMBERS.filter((m) => m.groups.includes(g.id)).length]))
export const RANK: Record<string, number> = { Viewer: 0, Member: 1, Lead: 2, Admin: 3, Owner: 4 }
export const LV: Record<string, number> = { member: 1, lead: 2, admin: 3 }

const WHO = { admin: 'Only admins', lead: 'Group leads and admins', member: 'Members and above' }

export const RULES: Rule[] = [
  { id: 'providers', cat: 'Models', type: 'set', combine: 'and', uni: PROV, s: 'Agents may think with {v}.', name: 'Model providers', hint: ['Keys stay in the workspace vault. Every call leaves through one audited gateway, never from the sandbox.'] },
  { id: 'keys', cat: 'Models', type: 'choice', order: ['ws', 'both'], labels: { ws: 'workspace keys only', both: 'workspace or personal keys' }, s: 'Model calls are paid with {v}.', name: 'Whose keys' },
  { id: 'personTasks', cat: 'Capacity', type: 'num', unit: 'tasks', min: 1, max: 20, s: 'Each person may run up to {v} at once.', name: 'Tasks at once', hint: ['Extra tasks wait in line and start on their own.'] },
  { id: 'groupTasks', cat: 'Capacity', type: 'num', unit: 'tasks', min: 1, max: 40, s: 'A group may run up to {v} at once, shared by its members.', name: 'Tasks at once per group' },
  { id: 'taskTime', cat: 'Capacity', type: 'num', unit: 'minutes', min: 15, max: 240, step: 15, s: 'A task may work for {v} before it pauses and asks a person.', name: 'Task length' },
  { id: 'repos', cat: 'Repositories', type: 'set', combine: 'or', uni: REPOS, mono: true, s: 'Agents may work in {v}.', sw: 'Connected repositories: {v}.', name: 'Repositories', hint: ['Agents clone a repository into the sandbox, read it, and work on their own branch.'] },
  { id: 'protected', cat: 'Repositories', type: 'set', combine: 'add', mono: true, s: 'Agents may never push to {v}.', name: 'Protected branches', hint: ['Agents always work on their own lc/ branches. A person merges into these.'] },
  { id: 'start', cat: 'Who may act', type: 'choice', order: ['admin', 'lead', 'member'], labels: WHO, s: '{v} may start tasks.', name: 'Who starts tasks', hint: ['Viewers follow tasks and comment, but never start one.'] },
  { id: 'prOpen', cat: 'Who may act', type: 'choice', order: ['admin', 'lead', 'member'], labels: WHO, s: '{v} may open the pull request a task prepares.', name: 'Who opens pull requests' },
  {
    id: 'review', cat: 'Who may act', type: 'review', order: ['two', 'lead', 'one', 'none'],
    labels: { two: 'two approvals, one from a group lead', lead: 'an approval from a group lead', one: 'an approval from a teammate', none: 'no human review' },
    name: 'Review before a pull request',
    hint: ['Approvals arrive in the reviewer\u2019s ', { to: '/inbox', text: 'inbox' }, '. A group can ask for more than its repositories do, never less.'],
  },
  {
    id: 'network', cat: 'Network', type: 'set', combine: 'and', uni: DOMAINS, mono: true, s: 'While installing dependencies, sandboxes may reach {v}.', name: 'Network allowlist',
    hint: ['Setup reaches only these. Agents reach the whole public internet while all the usual registries are on; take one off, and agents reach only what is left. A repository can add hosts for setup in  ', { to: '/environments', text: 'its environment' }, ', with an admin\u2019s approval.'],
  },
  { id: 'share', cat: 'Data', type: 'choice', order: ['off', 'ws', 'link'], labels: { off: 'with no one', ws: 'with people in the workspace', link: 'with anyone who has the link' }, s: 'Task pages can be shared {v}.', name: 'Sharing', hint: ['A ', { to: '/share/sample', text: 'shared task page' }, ' is read-only and never shows secrets or logs.'] },
  { id: 'retention', cat: 'Data', type: 'choice', order: ['30', '90', '180', '365'], labels: { 30: '30 days', 90: '90 days', 180: '180 days', 365: 'one year' }, s: 'Keep task transcripts and logs for {v}, then delete them.', name: 'Retention', hint: ['Diffs live on with the pull request in GitHub. The audit log is kept for one year on Team.'] },
  { id: 'secrets', cat: 'Data', type: 'fixed', s: 'Secrets are redacted from every transcript, log and export.', name: 'Secret redaction', hint: ['Always on. Values from the vault are replaced before anything is written down.'] },
]
export const R = Object.fromEntries(RULES.map((r) => [r.id, r])) as Record<RuleId, Rule>
export const CATS = [...new Set(RULES.map((r) => r.cat))]

/** The workspace's values (the ceiling), and the review each repository asks for. */
export type Values = Partial<Record<RuleId, Val>>
export interface Policy {
  WS: Values
  /** Review per repository, on the workspace. */
  RV: Record<string, string>
  /** Each group's own (narrowed) values; a group's `review` is one level. */
  GP: Record<string, Values>
}

export const DEFAULT: Policy = {
  WS: { providers: ['Anthropic', 'OpenAI', 'Google AI Studio', 'AWS Bedrock'], keys: 'both', personTasks: 6, groupTasks: 16, taskTime: 120, repos: [...REPOS], protected: ['main', 'release/*'], start: 'member', prOpen: 'member', network: [...DOMAINS], share: 'ws', retention: '90' },
  RV: { 'kirana-app': 'one', 'dukaan-web': 'one', 'billing-api': 'lead', 'ride-share-server': 'one', 'design-system': 'none', 'data-pipelines': 'none' },
  GP: {
    Payments: { providers: ['Anthropic', 'OpenAI'], keys: 'ws', personTasks: 3, groupTasks: 12, taskTime: 90, repos: GBN.Payments!.repos, protected: ['hotfix/*'], review: 'two', network: ['registry.npmjs.org', 'github.com'] },
    Storefront: { personTasks: 4, repos: GBN.Storefront!.repos },
    Platform: { repos: GBN.Platform!.repos, protected: ['production'], review: 'lead' },
    Mobile: { providers: ['Anthropic', 'OpenAI', 'Google AI Studio'], personTasks: 4, repos: GBN.Mobile!.repos, network: ['registry.npmjs.org', 'repo.maven.apache.org', 'github.com'] },
    Data: { repos: GBN.Data!.repos, network: ['pypi.org', 'github.com'] },
    Security: { personTasks: 2, repos: GBN.Security!.repos, prOpen: 'lead', share: 'off', retention: '30' },
  },
}

/** The "New workspace" preview: two repositories, everything reviewed, no group rules. */
export const EMPTY: Policy = {
  WS: { ...DEFAULT.WS, repos: ['kirana-app', 'dukaan-web'] },
  RV: Object.fromEntries(REPOS.map((r) => [r, 'one'])),
  GP: Object.fromEntries(GN.map((g) => [g, {}])),
}

export interface Person {
  id: string
  name: string
  first: string
  mail: string
  role: OrgRole
  /** Groups this person leads. */
  lead: string[]
  groups: string[]
  rank: number
}

/** Everyone who isn't suspended, with the groups they lead. */
export const PEOPLE: Person[] = MEMBERS.filter((m) => m.status !== 'suspended').map((m) => {
  const lead = GROUPS.filter((g) => g.lead === m.n).map((g) => g.n)
  return { id: 'p' + m.id, name: m.n, first: m.n.split(' ')[0]!, mail: m.e, role: m.role, lead, groups: m.groups.map((id) => G_ID[id]!), rank: Math.max(RANK[m.role]!, lead.length ? 2 : 0) }
})
export const P = Object.fromEntries(PEOPLE.map((p) => [p.id, p])) as Record<string, Person>
export const pid = (n: string) => PEOPLE.find((p) => p.name === n)!.id
export const AKASH = pid('Akashdeep')
export const MEERA = pid('Meera Iyer')

/** Who "you" are and how many people the workspace has: the sample's, or the live workspace's. */
export const ME = { id: AKASH, first: 'Akashdeep', name: 'Akashdeep', role: 'Owner', members: 48 }

/** "Today" in the sample (exceptions run from here, for at most 90 days). */
export const TODAY = new Date('2026-12-25T00:00:00')

export interface Exception {
  id: number | string
  person: string
  rule: 'personTasks' | 'taskTime'
  value: number
  until: string
  by: string
  why: string
}

export const EXCEPTIONS: Exception[] = [
  { id: 1, person: pid('Meera Iyer'), rule: 'personTasks', value: 5, until: '2027-01-10', by: 'Akashdeep', why: 'UPI launch week' },
  { id: 2, person: pid('Rahul Verma'), rule: 'taskTime', value: 180, until: '2027-01-03', by: 'Wei Chen', why: 'Postgres 17 upgrade rehearsal' },
]

/** The request checker's actions and their targets ("branch@repo" for pull requests). */
export const ACTS = {
  pr: { label: 'open a pull request into', objs: ['main@billing-api', 'hotfix/upi-timeout@billing-api', 'release/2.4@kirana-app', 'develop@kirana-app', 'develop@design-system'] },
  repo: { label: 'start a task in', objs: REPOS },
  prov: { label: 'think with', objs: PROV },
  net: { label: 'install packages from', objs: DOMAINS },
  par: { label: 'run this many tasks at once:', objs: ['2', '3', '4', '5', '8'] },
} as const
export type Act = keyof typeof ACTS
