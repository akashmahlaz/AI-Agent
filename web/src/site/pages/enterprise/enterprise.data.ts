/** Content and example data for the enterprise page. */

import { NAME } from '@/lib/brand'

export type Region = 'us' | 'eu' | 'in'
export type History = '30' | '90' | '365'

export type Policy = { region: Region; providers: boolean; approval: boolean; parallel: number; history: History; stream: boolean }
export type PolicyKey = keyof Policy

export const START_POLICY: Policy = { region: 'eu', providers: true, approval: false, parallel: 6, history: '90', stream: true }

export const REGION_NAME: Record<Region, string> = { us: 'United States', eu: 'European Union', in: 'India' }
export const REGION_CODE: Record<Region, string> = { us: 'us-east', eu: 'eu-central', in: 'ap-south' }

/** Where the residency diagram says the work happens, per region. */
export const ZONE: Record<Region, [string, string]> = {
  us: ['Inside the United States', 'Virginia'],
  eu: ['Inside the European Union', 'Frankfurt'],
  in: ['Inside India', 'Mumbai'],
}

export const REGIONS: readonly { r: Region; code: string; name: string; cities: string }[] = [
  { r: 'us', code: 'US', name: 'United States', cities: 'Virginia and Oregon' },
  { r: 'eu', code: 'EU', name: 'European Union', cities: 'Frankfurt and Dublin' },
  { r: 'in', code: 'IN', name: 'India', cities: 'Mumbai and Hyderabad' },
]

/** What a developer would notice after each policy change. */
export function devText(st: Policy, changed: PolicyKey | null): string {
  switch (changed ?? 'region') {
    case 'region':
      return `New workspaces start in the ${REGION_NAME[st.region]}. Running tasks finish where they started.`
    case 'providers':
      return st.providers ? 'The model menu shows only the keys and endpoints admins added.' : 'Members can add their own model keys in Settings.'
    case 'approval':
      return st.approval ? 'The Open pull request button waits for a teammate to approve the review.' : 'Task owners open pull requests as soon as they’re happy.'
    case 'parallel':
      return `Each person can run up to ${st.parallel} task${st.parallel > 1 ? 's' : ''} at once. Extra tasks wait in a queue.`
    case 'history':
      return `Task threads and diffs are kept for ${st.history === '365' ? 'one year' : st.history + ' days'}, then deleted.`
    case 'stream':
      return st.stream ? 'Nothing changes for developers. Events flow to your log platform.' : 'Nothing changes for developers. Events stay in the audit log here.'
  }
}

/** The audit line written for each policy change. */
export function changeLine(st: Policy, k: PolicyKey): string {
  return {
    region: `data.region → ${REGION_CODE[st.region]}`,
    providers: `models.approved_only → ${st.providers}`,
    approval: `pull_requests.second_approval → ${st.approval}`,
    parallel: `limits.parallel_tasks_per_member → ${st.parallel}`,
    history: `data.history_days → ${st.history}`,
    stream: `audit.stream → ${st.stream}`,
  }[k]
}

export const START_TAIL = ['09:12:04  policy.updated  limits → 6', '09:30:41  member.added  via SCIM', '10:02:17  task.started  billing-api']

export const LAYERS: readonly { n: string; title: string; text: string; ring: string }[] = [
  {
    n: '01',
    title: 'Sealed workspace',
    ring: 'Sealed workspace',
    text: "Every task gets a fresh workspace with no network and no view of other tasks, other customers or the host. It's deleted when the task closes.",
  },
  {
    n: '02',
    title: 'Key custody',
    ring: 'Key custody',
    text: 'Model keys are encrypted at rest, never shown again after you add them, and never placed inside a workspace. Calls to your provider go through a narrow proxy that only knows your approved endpoints.',
  },
  {
    n: '03',
    title: 'Repository boundary',
    ring: 'Repository boundary',
    text: 'The GitHub App reads only the repositories you select. A workspace gets a copy of one branch. It cannot reach your repository directly.',
  },
  {
    n: '04',
    title: 'Human gate',
    ring: 'Human gate',
    text: 'Only a person can open a pull request, under their own name. Agents never push to your default branch and never merge.',
  },
]

export const SSO_POINTS: readonly [string, string][] = [
  ['Single sign-on', 'with SAML 2.0 or OpenID Connect, from any standard identity provider'],
  ['SCIM provisioning', 'creates, updates and removes members and groups automatically'],
  ['Verified domains', 'so anyone with your company email lands in your organization'],
  ['Enforced sign-in', 'turns off every other way to log in for your members'],
]

/** Which roles can do what: Owner, Admin, Member, Viewer. */
export const ROLES: readonly [string, boolean, boolean, boolean, boolean][] = [
  ['Follow tasks and read reviews', true, true, true, true],
  ['Start tasks on allowed repositories', true, true, true, false],
  ['Open pull requests from their own tasks', true, true, true, false],
  ['Add model keys and endpoints', true, true, false, false],
  ['Change policies and repository access', true, true, false, false],
  ['Read and export the audit log', true, true, false, false],
  ['Manage billing and single sign-on', true, false, false, false],
]

export type Kind = 'task' | 'pr' | 'access' | 'policy'
export const KIND_LABEL: Record<Kind, string> = { task: 'Task', pr: 'PR', access: 'Access', policy: 'Policy' }

export const AUDIT: readonly [string, Kind, string, string, string][] = [
  ['2026-12-24 10:42:18', 'pr', 'pull_request.opened', 'priya.n', 'kirana-app #128 · lc/upi-checkout → main'],
  ['2026-12-24 10:41:02', 'task', 'task.review_ready', NAME, 'Add UPI payments · 9 files, 212 tests passed'],
  ['2026-12-24 10:33:51', 'task', 'workspace.command', NAME, 'pnpm test checkout · exit 0'],
  ['2026-12-24 10:28:40', 'task', 'task.started', 'priya.n', 'kirana-app · new branch lc/upi-checkout'],
  ['2026-12-24 09:30:41', 'access', 'member.added', 'SCIM', 'arjun.k joined group platform-eng'],
  ['2026-12-24 09:12:04', 'policy', 'policy.updated', 'admin.r', 'limits.parallel_tasks_per_member 4 → 6'],
  ['2026-12-23 18:05:12', 'access', 'sso.enforced', 'owner.m', 'Password sign-in turned off for members'],
  ['2026-12-23 17:44:09', 'policy', 'provider.key_added', 'admin.r', 'Company gateway · key ending 7f3e'],
  ['2026-12-23 16:20:55', 'pr', 'pull_request.opened', 'sam.d', 'billing-api #311 · Invoice GST rounding'],
]

export const AUDIT_FILTERS: readonly [Kind | 'all', string][] = [
  ['all', 'All'],
  ['task', 'Tasks'],
  ['pr', 'Pull requests'],
  ['access', 'Access'],
  ['policy', 'Policy'],
]

export const AUDIT_NOTES: readonly [string, string][] = [
  ['Stream or export', 'Send events to your log platform over a signed webhook, or export CSV and JSON whenever you need them.'],
  ['Tamper-evident', 'Entries are append-only and chained, so a missing or altered line shows up.'],
  ['Agent actions too', 'Commands the agents ran and files they changed are logged per task, alongside the people involved.'],
]

export const NUMS: readonly [string, string][] = [
  ['500', 'parallel workspaces per organization, raised on request'],
  ['~8s', 'for a workspace to start with your branch ready'],
  ['99.9%', 'monthly uptime in the Enterprise agreement'],
  ['1 hour', 'first response for urgent issues, around the clock'],
]

export const PHASES: readonly { when: string; title: string; text: string; items: string[] }[] = [
  {
    when: 'Weeks 1–2',
    title: 'Pilot',
    text: 'One team, a handful of repositories, real tasks from their backlog.',
    items: ['Install the GitHub App on selected repositories', 'Add your approved model keys', 'Weekly check-in with our engineers'],
  },
  {
    when: 'Weeks 3–6',
    title: 'Expand',
    text: 'Connect your identity provider and set the policies you want everywhere.',
    items: ['Single sign-on and verified domains', 'Policies, roles and parallel limits', 'Security review with our team'],
  },
  {
    when: 'Week 7 onward',
    title: 'Organization',
    text: 'Open it to every team, with provisioning and logging running on their own.',
    items: ['SCIM provisioning and groups', 'Audit stream to your log platform', 'Data region and history retention'],
  },
]

export const NEXT_STEPS: readonly [string, string][] = [
  ['A short call', "about your teams, your repositories and what you'd want agents to take first."],
  ['A pilot plan', 'with the repositories, policies and success measures written down.'],
  ['A security walkthrough', 'with your reviewers, before anyone connects a repository.'],
  ['An agreement', 'with annual pricing, uptime terms and your data region.'],
]
