// Sample data for the Agents page: the built-in team, the custom agents,
// each repository's AGENTS.md, the workspace policy and the skills. Nothing
// here comes from the server yet: when it does, these become queries of the
// same shape.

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
  ['Your provider key', 'Uses the key in Settings, billed by your provider'],
]
export const routeNote = (r: Route) => ROUTES.find((x) => x[0] === r)![1]

/** Effort: [bars lit of 6, what it means]. */
export const EFF: Record<Effort, [number, string]> = {
  Low: [2, 'Quick passes. About 0.6× the workspace hours of Medium.'],
  Medium: [4, 'Balanced depth and speed.'],
  High: [6, 'Thinks longer and checks its own work. About 1.5× the hours of Medium.'],
}

export interface TeamOpt {
  t: string
  num?: number
  unit?: string
  on: boolean
}

/** One of the four built-in agents. `c` is its colour class (p1–p6). */
export interface BuiltIn {
  k: string
  n: string
  c: string
  role: string
  route: Route
  eff: Effort
  tasks: number
  hand: string
  opt: TeamOpt
  /** Why the option matters. */
  optNote: string
  extra: string
}

export const TEAM: BuiltIn[] = [
  { k: 'P', n: 'Planner', c: 'p1', role: 'Reads the task and the code, then writes a short plan the others follow.', route: 'Auto', eff: 'High', tasks: 312, hand: 'Hands the plan to the Coder.', opt: { t: 'Ask a person to approve the plan when a change is over', num: 400, unit: 'lines', on: true }, optNote: 'The task pauses and the plan shows in that person’s inbox.', extra: '' },
  { k: 'C', n: 'Coder', c: 'p2', role: 'Writes the change on a branch that starts with lc/, in small commits with clear messages.', route: 'Auto', eff: 'High', tasks: 318, hand: 'Hands the branch to the Tester.', opt: { t: 'Stop and ask when a change touches more than', num: 40, unit: 'files', on: true }, optNote: 'Big changes are easier to review in smaller pull requests.', extra: 'Prefer editing existing modules over adding new ones.' },
  { k: 'T', n: 'Tester', c: 'p3', role: 'Runs the tests, writes the missing ones and sends failures back to the Coder.', route: 'Balanced', eff: 'Medium', tasks: 318, hand: 'Sends failures back to the Coder, or passes to the Reviewer.', opt: { t: 'Run the full test suite, not only tests near the change', on: false }, optNote: 'Slower, but catches breakage far from the change.', extra: '' },
  { k: 'R', n: 'Reviewer', c: 'p4', role: 'Reads the diff like a senior engineer and writes the summary you review.', route: 'Deep', eff: 'High', tasks: 301, hand: 'Writes the review you read before opening the pull request.', opt: { t: 'Must approve before a person can open the pull request', on: true }, optNote: 'When off, a person can open the pull request even if the Reviewer has concerns.', extra: '' },
]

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
  { k: 'S', n: 'Security reviewer', c: 'p5', kind: 'review', when: 'glob', glob: '**/auth/**, **/payments/**, **/*session*', repos: ['kirana-app', 'billing-api', 'ride-share-server'], route: 'Deep', eff: 'High', on: true, by: 'Aisha Bello', tasks: 46,
    extra: 'Check every change to sign-in, sessions and payments. Flag secrets in code or logs, missing authorisation checks and unsafe redirects. Explain each finding with the line and a fix.' },
  { k: 'A', n: 'Accessibility checker', c: 'p6', kind: 'review', when: 'mention', glob: '', repos: ['dukaan-web', 'design-system'], route: 'Balanced', eff: 'Medium', on: false, by: 'Grace Mensah', tasks: 0,
    extra: 'Check new screens for keyboard access, labels, focus order and colour contrast of at least 4.5 to 1. Suggest the smallest fix for each problem.' },
]

export const KIND: Record<Kind, string> = { review: 'Reviews changes', code: 'Writes code', test: 'Tests', plan: 'Plans' }
export const KIND_NOTE: Record<Kind, string> = {
  review: 'Reads the diff after the Reviewer and adds findings',
  code: 'Takes over part of the change from the Coder',
  test: 'Adds its own checks after the Tester',
  plan: 'Adds to the plan before any code is written',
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
  who: string
  /** Where it lives; {N} is the product name. */
  src: string
  uses: number
  on: boolean
}
export const SKILLS: Skill[] = [
  { n: 'Write a database migration', d: 'Safe, reversible migrations that can run twice', who: 'PC', src: 'Workspace', uses: 41, on: true },
  { n: 'Check logs for personal data', d: 'Finds phone numbers, emails and card digits in log lines', who: 'RS', src: 'Workspace', uses: 33, on: true },
  { n: 'Add a feature flag', d: 'Wraps new behaviour so it can ship turned off', who: 'C', src: 'Workspace', uses: 28, on: true },
  { n: 'Translate interface text', d: 'Hindi, Tamil and Bengali, with the glossary', who: 'C', src: 'kirana-app/.{N}/skills/translate.md', uses: 17, on: true },
  { n: 'Profile a slow endpoint', d: 'Measure first, then change one thing at a time', who: 'CT', src: 'Workspace', uses: 9, on: true },
  { n: 'Release notes from merged work', d: 'Plain-language notes for shop owners', who: 'P', src: 'dukaan-web/.{N}/skills/notes.md', uses: 0, on: false },
]

const SAMPLE_POLICY = [...POLICY]
/** The live page swaps in the workspace's repositories and policy (the sample comes back with no argument). */
export function setWorkspaceFacts(repos?: string[], policy?: string[]) {
  AGENT_REPOS.splice(0, AGENT_REPOS.length, ...(repos ?? SAMPLE_REPOS))
  POLICY.splice(0, POLICY.length, ...(policy ?? SAMPLE_POLICY))
}
