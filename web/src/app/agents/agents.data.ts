// The Agents page's shapes, words and development sample: the main agent's
// limits, the workspace's own agents, each repository's AGENTS.md, the
// workspace policy and the skills.

export type Route = 'Auto' | 'Deep' | 'Balanced' | 'Fast' | 'Your provider key'
export type Effort = 'Low' | 'Medium' | 'High'
export type Kind = 'review' | 'code' | 'test' | 'plan'
export type When = 'all' | 'glob' | 'mention'
export type MdState = 'ok' | 'draft' | 'none'

export const ROUTES: [Route, string][] = [
  ['Auto', 'Picks the right model for each step. Recommended.'],
  ['Deep', 'Slower, for hard problems and careful review'],
  ['Balanced', 'A good default for most steps'],
  ['Fast', 'Quick, for routine steps'],
  ['Your provider key', 'Uses the key in Connections, billed by your provider'],
]
export const routeNote = (r: Route) => ROUTES.find((x) => x[0] === r)![1]

/** Effort: [bars lit of 6, what it means]. */
export const EFF: Record<Effort, [number, string]> = {
  Low: [2, 'Quick passes. About 0.6× the workspace hours of Medium.'],
  Medium: [4, 'Balanced depth and speed.'],
  High: [6, 'Thinks longer and checks its own work. About 1.5× the hours of Medium.'],
}

/** A limit on the main agent: off until someone turns it on. */
export interface Limit {
  on: boolean
  num: number | null
}
export interface MainAgent {
  guards: { plan: Limit; files: Limit; tests: Limit }
  /** The workspace's own rule for it. */
  rule: string
  tasks: number
}
export const MAIN: MainAgent = {
  guards: { plan: { on: false, num: 400 }, files: { on: false, num: 40 }, tests: { on: false, num: null } },
  rule: '',
  tasks: 0,
}
/** Each limit in words: [what it does, why, the number's unit]. */
export const LIMITS: Record<keyof MainAgent['guards'], [string, string, string]> = {
  plan: ['Ask before a big change', 'It writes the plan first and waits for a person to approve it when the change will be larger than this.', 'lines'],
  files: ['Ask before touching many files', 'It stops before it commits a change to more files than this.', 'files'],
  tests: ['Run the whole test suite every time', 'Slower. By default it runs the tests near the change.', ''],
}

export interface Custom {
  k: string
  n: string
  c: string
  kind: Kind
  when: When
  glob: string
  repos: string[]
  route: Route
  eff: Effort
  on: boolean
  by: string
  tasks: number
  extra: string
}

export const CUSTOMS: Custom[] = [
  { k: 'S', n: 'Security check', c: 'p5', kind: 'review', when: 'glob', glob: '**/auth/**, **/payments/**, **/*session*', repos: ['kirana-app', 'billing-api', 'ride-share-server'], route: 'Deep', eff: 'High', on: true, by: 'Aisha Bello', tasks: 46,
    extra: 'Check every change to sign-in, sessions and payments. Flag secrets in code or logs, missing authorisation checks and unsafe redirects. Explain each finding with the line and a fix.' },
  { k: 'A', n: 'Accessibility checker', c: 'p6', kind: 'review', when: 'mention', glob: '', repos: ['dukaan-web', 'design-system'], route: 'Balanced', eff: 'Medium', on: false, by: 'Grace Mensah', tasks: 0,
    extra: 'Check new screens for keyboard access, labels, focus order and colour contrast of at least 4.5 to 1. Suggest the smallest fix for each problem.' },
]

export const KIND: Record<Kind, string> = { review: 'Reviews changes', code: 'Writes code', test: 'Tests', plan: 'Plans' }
export const KIND_NOTE: Record<Kind, string> = {
  review: 'Reads the diff and leaves notes on its lines',
  code: 'Takes over a part of the change',
  test: 'Runs its own checks and tries to break the change',
  plan: 'Writes a plan and no code',
}
export const WHEN_CHOICES: [When, string, string][] = [
  ['glob', 'When changed files match', 'For example, anything under auth or payments'],
  ['all', 'Every task', 'Uses more workspace hours on every task'],
  ['mention', 'Only when someone mentions it', 'In the task box, with its @name'],
]
export const SWATCHES = ['p5', 'p6', 'p1', 'p3', 'p2', 'p4']
export const AGENT_REPOS = ['kirana-app', 'dukaan-web', 'billing-api', 'ride-share-server', 'design-system', 'data-pipelines']
const SAMPLE_REPOS = [...AGENT_REPOS]

export const handle = (n: string) => '@' + n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
export const whenTxt = (a: Custom) => {
  if (a.when === 'all') return 'Joins every task'
  if (a.when === 'mention') return `Joins when someone writes ${handle(a.n)}`
  const parts = a.glob.split(',')
  return `Joins when changes touch ${parts.map((s) => s.trim()).filter(Boolean).slice(0, 2).join(', ')}${parts.length > 2 ? '…' : ''}`
}

// ---------- AGENTS.md ----------
export const POLICY: string[] = ['Never commit secrets, keys or customer data, even in tests.', 'Every change needs a test, or a sentence in the pull request saying why not.']

export const MD: Record<string, { st: MdState; t: string }> = {
  'kirana-app': { st: 'ok', t: `# kirana-app

The customer app: React Native for phones and Next.js for the web checkout. Prices are in paise everywhere in code.

## All agents
- Use pnpm, never npm or yarn.
- Money is an integer number of paise. Never use floats for prices.
- Keep user-facing text in \`src/i18n/\`, and update Hindi and Tamil together.

## Planning
- Read \`docs/architecture.md\` before planning anything in \`src/checkout/\`.
- Split work over 400 lines into steps a person can review one at a time.

## Code
- Follow \`src/checkout/methods.ts\` when adding a payment method.
- Write clean code.
- No new dependencies without saying why in the pull request.

## Tests
- Run \`pnpm test\` and \`pnpm typecheck\` before handing off.
- Every bug fix gets a test that fails without the fix.
- Use the fake gateway in \`test/fakes/gateway.ts\`. Never call real payment services.

## Review
- Analytics event names must not change; dashboards depend on them.
- Flag any change in \`migrations/\` for a person to check.
` },
  'billing-api': { st: 'ok', t: `# billing-api

Invoices, GST and payouts. Go 1.23, Postgres 16.

## All agents
- Amounts are int64 paise. Round only when printing an invoice.
- Every handler takes a context and respects its deadline.

## Code
- Errors are wrapped with \`fmt.Errorf("…: %w", err)\`, never swallowed.
- New endpoints go in \`internal/http/\` with a request and response type.

## Tests
- Run \`make test\`; it starts Postgres from the environment.
- GST changes need a table test with at least five cases.

## Security
- Never log a full account number or PAN; mask all but the last four.
- Payout endpoints need the \`payouts:write\` scope check.

## Review
- Check that database migrations can run twice without harm.
` },
  'dukaan-web': { st: 'ok', t: `# dukaan-web

The storefront for shop owners. Next.js 15, Tailwind, design-system components only.

## All agents
- Use components from \`@kirana/design-system\`. Don't write new buttons or inputs.
- Pages must work at 360 pixels wide.

## Code
- Server components by default; add \`"use client"\` only when a page needs state.

## Tests
- Run \`pnpm test\` and \`pnpm e2e --project=mobile\`.

## Review
- Screenshots of changed pages go in the pull request description.
` },
  'ride-share-server': { st: 'draft', t: `# ride-share-server

Matching riders and drivers. Rust, Axum, PostGIS.

## All agents
- Run \`cargo clippy -- -D warnings\` before handing off.
- Distances are metres as u32. Never use floats for money.

## Tests
- Matching changes need a test with at least three drivers.
` },
  'design-system': { st: 'ok', t: `# design-system

Shared React components for every Kirana Labs app.

## All agents
- Every component needs a story and a keyboard test.
- Colours come from tokens in \`src/tokens.ts\`, never raw hex values.

## Review
- Breaking changes need a migration note in \`CHANGELOG.md\`.
` },
  'data-pipelines': { st: 'none', t: '' }
}

/** What "Suggest rules" writes for a repository with no AGENTS.md. */
export const SUGGESTED_MD = `# data-pipelines

Nightly jobs that move orders into the warehouse. Python 3.12, dbt.

## All agents
- Use \`uv\`, not pip, to add packages.
- Jobs must be safe to run twice on the same day.

## Code
- Put SQL in \`models/\`, never inline in Python.

## Tests
- Run \`make test\`; it uses the sample warehouse.
- New models need a dbt test for not-null keys.

## Review
- Reviewers asked 9 times for row counts before and after: include them.
`
export const BLANK_MD = '# data-pipelines\n\n## All agents\n- \n'
export const GEN_STEPS = ['Reading pyproject.toml and Makefile', 'Reading the last 50 merged pull requests', 'Reading review comments for repeated asks']
export const MD_NOTE = 'Saving opens a pull request that changes AGENTS.md. Nothing changes for the agents until someone merges it.'
export const VAGUE = /\b(clean|good|properly|nice|best practices|well written|correctly)\b/i

// ---------- skills ----------
export interface Skill {
  n: string
  d: string
  /** Where it lives; {N} is the product name. */
  src: string
  uses: number
  on: boolean
}
export const SKILLS: Skill[] = [
  { n: 'Write a database migration', d: 'Safe, reversible migrations that can run twice', src: 'Workspace', uses: 41, on: true },
  { n: 'Check logs for personal data', d: 'Finds phone numbers, emails and card digits in log lines', src: 'Workspace', uses: 33, on: true },
  { n: 'Add a feature flag', d: 'Wraps new behaviour so it can ship turned off', src: 'Workspace', uses: 28, on: true },
  { n: 'Translate interface text', d: 'Hindi, Tamil and Bengali, with the glossary', src: 'kirana-app/.{N}/skills/translate.md', uses: 17, on: true },
  { n: 'Profile a slow endpoint', d: 'Measure first, then change one thing at a time', src: 'Workspace', uses: 9, on: true },
  { n: 'Release notes from merged work', d: 'Plain-language notes for shop owners', src: 'dukaan-web/.{N}/skills/notes.md', uses: 0, on: false },
]

const SAMPLE_POLICY = [...POLICY]
/** The live page swaps in the workspace's repositories and policy (the sample comes back with no argument). */
export function setWorkspaceFacts(repos?: string[], policy?: string[]) {
  AGENT_REPOS.splice(0, AGENT_REPOS.length, ...(repos ?? SAMPLE_REPOS))
  POLICY.splice(0, POLICY.length, ...(policy ?? SAMPLE_POLICY))
}
