// Sample data for the admin "Runners and data region" page (design:
// runners.html). Nothing comes from the server yet: when it does, these
// exports become queries of the same shape.
import { REPOS, type Repo } from '@/app/org/data'
import { NAME } from '@/lib/brand'

export type Cloud = 'aws' | 'gcp' | 'az' | 'own'
export const CLOUDS: Cloud[] = ['aws', 'gcp', 'az', 'own']
export const CLOUD: Record<Cloud, string> = { aws: 'AWS', gcp: 'Google Cloud', az: 'Azure', own: 'Your own servers' }

// ---------- data region
export type RegionId = 'in' | 'eu' | 'us' | 'au'
export interface Region {
  id: RegionId
  n: string
  c: string
  code: string
}
export const REG: Region[] = [
  { id: 'in', n: 'India', c: 'Mumbai', code: 'ap-south-1' },
  { id: 'eu', n: 'European Union', c: 'Frankfurt', code: 'eu-central-1' },
  { id: 'us', n: 'United States', c: 'Virginia', code: 'us-east-1' },
  { id: 'au', n: 'Australia', c: 'Sydney', code: 'ap-southeast-2' },
]
export const regionOf = (id: RegionId) => REG.find((r) => r.id === id)!

// ---------- runner pools
export type Health = 'ok' | 'upd' | 'x'
/** name, health, CPU %, memory %, tasks, version, heartbeat */
export type Runner = [name: string, health: Health, cpu: number, mem: number, tasks: number, version: string, heartbeat: string]
export interface Pool {
  id: string
  c: Cloud
  where: string
  scale: string
  slots: number
  run: number
  queue: number
  wait: string
  added: string
  standby?: boolean
  down?: boolean
  draining?: boolean
  runners: Runner[]
}

export const seedPools = (): Pool[] => [
  {
    id: 'mumbai-prod', c: 'aws', where: 'ap-south-1 · Mumbai', scale: 'Autoscales 2 to 16', slots: 32, run: 23, queue: 0, wait: '—', added: 'Wei Chen, Sep 6',
    runners: [
      ['mum-01', 'ok', 62, 58, 4, '2.14.0', '3 s ago'], ['mum-02', 'ok', 71, 64, 4, '2.14.0', '1 s ago'], ['mum-03', 'ok', 48, 51, 3, '2.14.0', '6 s ago'], ['mum-04', 'ok', 80, 77, 4, '2.14.0', '2 s ago'],
      ['mum-05', 'ok', 35, 40, 2, '2.14.0', '9 s ago'], ['mum-06', 'ok', 55, 49, 3, '2.14.0', '4 s ago'], ['mum-07', 'ok', 66, 60, 3, '2.14.0', '1 s ago'], ['mum-08', 'upd', 12, 20, 0, '2.13.2', '11 s ago'],
    ],
  },
  {
    id: 'blr-datacenter', c: 'own', where: 'Bengaluru data centre · rack B4', scale: 'Fixed at 4', slots: 12, run: 7, queue: 0, wait: '—', added: 'Aisha Bello, Oct 20',
    runners: [['blr-01', 'ok', 58, 66, 2, '2.14.0', '2 s ago'], ['blr-02', 'ok', 61, 70, 2, '2.14.0', '5 s ago'], ['blr-03', 'ok', 44, 52, 2, '2.14.0', '3 s ago'], ['blr-04', 'ok', 29, 38, 1, '2.14.0', '7 s ago']],
  },
  { id: 'dr-chennai', c: 'az', where: 'South India · Chennai', scale: 'Standby: 0 until needed, up to 8', slots: 0, run: 0, queue: 0, wait: '—', added: 'Rohan Das, Nov 2', standby: true, runners: [] },
]

/** The pools as the "Runner offline" preview shows them: mumbai-prod silent, blr-datacenter busy. */
export const offlinePools = (): Pool[] => {
  const p = seedPools()
  p[0] = { ...p[0]!, down: true, run: 0, queue: 9, wait: '22 min' }
  p[1] = { ...p[1]!, run: 12, queue: 0, runners: p[1]!.runners.map(([n, h, cpu, mem, , v, hb]) => [n, h, Math.min(96, cpu + 30), Math.min(92, mem + 18), 3, v, hb]) }
  return p
}

// ---------- where each repository runs
export type Placement = 'only' | 'first' | 'cloud'
export const PLACEMENTS: [Placement, string][] = [
  ['only', 'Company runners only'],
  ['first', 'Company first'],
  ['cloud', `${NAME} cloud`],
]
const GROUPS_OF: Record<Repo, string> = {
  'kirana-app': 'Mobile, Payments, Platform',
  'dukaan-web': 'Storefront',
  'billing-api': 'Payments, Security',
  'ride-share-server': 'Platform, Security',
  'design-system': 'Storefront, Mobile',
  'data-pipelines': 'Data, Platform',
}
export const PLACE_ROWS = REPOS.map((r) => ({ repo: r, groups: GROUPS_OF[r] }))
export const SEED_PLACE: Record<Repo, Placement> = {
  'kirana-app': 'first',
  'dukaan-web': 'cloud',
  'billing-api': 'only',
  'ride-share-server': 'only',
  'design-system': 'cloud',
  'data-pipelines': 'only',
}

// ---------- the wall: one task traced from clone to pull request
export type Mode = 'out' | 'in'
export type NodeId = 'gh' | 'sb' | 's3' | 'md' | 'lc' | 'op'
export type WireId = 'w1' | 'w2'
/** title, detail, bytes, label shown instead of a size */
export type Entry = [title: string, detail: string, bytes: number, label?: string]
export interface Step {
  t: string
  n: NodeId[]
  w?: WireId
  d?: 'go' | 'back'
  in?: Entry
  out?: Entry
}
export const traceSteps = (mode: Mode): Step[] => {
  const model: Entry = mode === 'in'
    ? ['Model requests, 38 of them', 'to inference.kirana.example', 2.4e6]
    : ['Model requests, 38 of them', 'to Anthropic. They contain the code the agents read.', 2.4e6]
  return [
    { t: 'Cloning kirana-app at main', n: ['gh', 'sb'], w: 'w1', d: 'go', in: ['Repository clone', 'straight from GitHub to mum-07', 182e6] },
    { t: 'Planner reads 41 files and writes a plan', n: ['sb', mode === 'in' ? 'md' : 'op'], w: mode === 'in' ? undefined : 'w2', d: 'go', [mode === 'in' ? 'in' : 'out']: model },
    { t: `Status to ${NAME}: “Planning”, “Coding”, timings`, n: ['sb', 'lc'], w: 'w2', d: 'go', out: ['Status updates, 64 of them', 'step names, timings, line counts. No code.', 18e3] },
    { t: 'Coder edits 9 files, Tester runs the suite 3 times', n: ['sb'], in: ['Builds and 3 test runs', 'in a sandbox with no network', 0, '412 tests'] },
    { t: 'Saving the diff and transcript to your bucket', n: ['sb', 's3'], in: ['Diff and transcript', 's3://kirana-lc-artifacts, ap-south-1', 1.1e6] },
    { t: 'Meera reads the diff in the app', n: ['s3'], in: ['Meera reviews +186 −12', 'through a link mum-07 signs, valid 15 min', 0, 'link'] },
    { t: 'Pushing branch lc/hindi-menu to GitHub', n: ['sb', 'gh'], w: 'w1', d: 'back', in: ['Branch pushed', 'from the runner to GitHub, never through us', 46e3] },
  ]
}
export const size = (b: number) => (b >= 1e6 ? (b / 1e6).toFixed(b >= 1e8 ? 0 : 1) + ' MB' : b >= 1e3 ? Math.round(b / 1e3) + ' KB' : b + ' B')

// ---------- connect a pool
export const REGION_OPTS: Record<Cloud, string[]> = {
  aws: ['ap-south-1 · Mumbai', 'ap-south-2 · Hyderabad', 'eu-central-1 · Frankfurt', 'us-east-1 · Virginia'],
  gcp: ['asia-south1 · Mumbai', 'asia-south2 · Delhi', 'europe-west3 · Frankfurt', 'us-east4 · Virginia'],
  az: ['Central India · Pune', 'South India · Chennai', 'Germany West Central', 'East US'],
  own: ['Bengaluru data centre', 'Other location'],
}
export type Tool = 'Terraform' | 'CloudFormation' | 'Helm' | 'Docker' | 'Linux service'
export const TOOLS: Record<Cloud, [Tool, Tool]> = {
  aws: ['Terraform', 'CloudFormation'],
  gcp: ['Terraform', 'Helm'],
  az: ['Terraform', 'Helm'],
  own: ['Docker', 'Linux service'],
}
/** A new one-time join token (sample; the real one comes from the server). */
export const newToken = () => 'lcr_join_' + Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 12)

/**
 * The install command, as lines of parts: plain text, a comment (`k`) or the
 * join token (`t`, highlighted while it is still shown).
 */
export type Part = string | { k: string } | { t: string }
export function installCommand(tool: Tool, cloud: Cloud, pool: string, region: string, token: string): Part[] {
  const r = region.split(' · ')[0]!
  const t = { t: token }
  const mod = cloud === 'gcp' ? 'google' : cloud === 'az' ? 'azurerm' : 'aws'
  switch (tool) {
    case 'Terraform':
      return [{ k: '# main.tf' }, `\nmodule "${NAME}_runners" {\n  source      = "${NAME}/runners/${mod}"\n  pool_name   = "${pool}"\n  region      = "${r}"\n  min_runners = 2\n  max_runners = 16\n  join_token  = "`, t, `"\n}\n`, { k: '# then' }, '\nterraform apply']
    case 'CloudFormation':
      return [`aws cloudformation deploy \\\n  --stack-name ${pool} --region ${r} \\\n  --template-url https://templates.${NAME}.example/runners.yaml \\\n  --parameter-overrides PoolName=${pool} JoinToken=`, t, ' \\\n  --capabilities CAPABILITY_IAM']
    case 'Helm':
      return [`helm repo add ${NAME} https://charts.${NAME}.example\nhelm install runners ${NAME}/runner \\\n  --namespace ${NAME} --create-namespace \\\n  --set pool=${pool} \\\n  --set joinToken=`, t]
    case 'Docker':
      return [`docker run -d --name ${NAME}-runner --restart unless-stopped \\\n  --privileged -v /var/lib/${NAME}:/data \\\n  -e POOL=${pool} \\\n  -e JOIN_TOKEN=`, t, ` \\\n  ghcr.io/${NAME}/runner:2.14`]
    case 'Linux service':
      return [`curl -fsSL https://get.${NAME}.example/runner | sudo sh\nsudo ${NAME}-runner join --pool ${pool} --token `, t, `\nsudo systemctl enable --now ${NAME}-runner`]
  }
}
