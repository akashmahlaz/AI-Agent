/** Content of the docs page: navigation, tables and code samples. */

export type AgentRole = 'plan' | 'code' | 'test' | 'review'

type NavBase = { label: string; keys: string; agent?: AgentRole; meta?: string }
/** A link to a section on this page, or to another page of the site. */
export type NavItem = (NavBase & { hash: string }) | (NavBase & { to: '/changelog' | '/status' | '/security' | '/contact' })
export type NavGroup = { title: string; items: NavItem[] }

export const NAV: NavGroup[] = [
  {
    title: 'Get started',
    items: [
      { hash: 'overview', label: 'Overview', keys: 'home intro start' },
      { hash: 'quickstart', label: 'Quickstart', keys: 'first steps tutorial', meta: '5 min' },
      { hash: 'connect', label: 'Connect GitHub', keys: 'github app install permissions' },
      { hash: 'pick', label: 'Pick a repository and branch', keys: 'repository branch new branch' },
      { hash: 'first-task', label: 'Write your first task', keys: 'prompt write task composer' },
      { hash: 'review', label: 'Review and open a PR', keys: 'pull request merge diff' },
    ],
  },
  {
    title: 'Agents',
    items: [
      { hash: 'agents', label: 'How the team works', keys: 'team roles' },
      { hash: 'agents', label: 'Planner', keys: 'planner plan split', agent: 'plan' },
      { hash: 'agents', label: 'Coder', keys: 'coder code write', agent: 'code' },
      { hash: 'agents', label: 'Tester', keys: 'tester tests break', agent: 'test' },
      { hash: 'agents', label: 'Reviewer', keys: 'reviewer review comments', agent: 'review' },
      { hash: 'steer', label: 'Steer a running task', keys: 'mention steer phone interrupt' },
    ],
  },
  {
    title: 'Workspaces',
    items: [
      { hash: 'workspaces', label: 'What a workspace is', keys: 'sandbox isolation cloud' },
      { hash: 'lifecycle', label: 'Lifecycle and restarts', keys: 'restart pause resume snapshot' },
      { hash: 'limits', label: 'Limits', keys: 'cpu memory disk time quota' },
    ],
  },
  {
    title: 'Model providers',
    items: [
      { hash: 'providers', label: 'Bring your own keys', keys: 'keys byok bring your own' },
      { hash: 'routing', label: 'Auto, Fast and Deep', keys: 'auto fast deep model picker' },
      { hash: 'spend', label: 'Usage and spend limits', keys: 'usage cost budget' },
    ],
  },
  {
    title: 'API reference',
    items: [
      { hash: 'api', label: 'Authentication', keys: 'rest auth token' },
      { hash: 'endpoints', label: 'Endpoints', keys: 'endpoints list' },
      { hash: 'create-task', label: 'Create a task', keys: 'post create task curl', meta: 'POST' },
      { hash: 'events', label: 'Stream events', keys: 'stream sse events', meta: 'GET' },
      { hash: 'errors', label: 'Errors', keys: 'errors status codes rate limit' },
    ],
  },
  {
    title: 'More',
    items: [
      { to: '/changelog', label: 'Changelog', keys: 'releases updates new' },
      { to: '/status', label: 'System status', keys: 'uptime incidents outage' },
      { to: '/security', label: 'Security', keys: 'security compliance' },
      { to: '/contact', label: 'Contact support', keys: 'support help contact' },
    ],
  },
]

/** The page's top-level sections, in order, for the scroll spy and the right-hand contents. */
export const SECTIONS = [
  { id: 'overview', label: 'Overview' },
  { id: 'quickstart', label: 'Quickstart' },
  { id: 'agents', label: 'Agents' },
  { id: 'workspaces', label: 'Workspaces' },
  { id: 'providers', label: 'Model providers' },
  { id: 'api', label: 'API reference' },
] as const

export const QS_STEPS = [
  { title: 'Connect GitHub', hint: 'Install the GitHub App' },
  { title: 'Pick repo and branch', hint: 'Or create a new branch' },
  { title: 'Write the task', hint: 'Plain words, like to a teammate' },
  { title: 'Review, open a PR', hint: 'You decide what ships' },
] as const

export const QS_PROMPT =
  'The login test fails about one run in ten on CI. Find out why and fix it properly, and prove it with repeated runs. Don\u2019t change the public session API.'

export const PERMISSIONS = [
  ['Repository contents', 'read and write'],
  ['Pull requests', 'write'],
  ['Checks and commit statuses', 'read'],
  ['Metadata', 'read'],
] as const

export const REPOS = [
  { owner: 'your-org/', name: 'checkout', lang: 'TypeScript', selected: true },
  { owner: 'your-org/', name: 'billing-api', lang: 'Go', selected: false },
  { owner: 'your-org/', name: 'mobile', lang: 'Kotlin', selected: false },
] as const

export const ROLES: { agent: AgentRole; letter: string; name: string; handle: string; does: string; note: string; story?: boolean }[] = [
  { agent: 'plan', letter: 'P', name: 'Planner', handle: '@planner', does: 'Reads the code that matters, writes a plan, splits it into parts and hands each part out. Keeps the task on track and tells you when it needs a decision.', note: 'Does not write code. You can edit its plan before work starts.' },
  { agent: 'code', letter: 'C', name: 'Coder', handle: '@coder', does: 'Writes the change. On larger tasks several Coders take one part each and work in parallel on the same branch.', note: 'Runs your formatter and linter before handing work on.' },
  { agent: 'test', letter: 'T', name: 'Tester', handle: '@tester', does: 'Tries to break the change on purpose: edge cases, repeated runs, inputs nobody thought of. Writes new tests for what it finds and sends failures back to the Coder.', note: 'Uses your own test commands, found in your repository or set in settings.' },
  { agent: 'review', letter: 'R', name: 'Reviewer', handle: '@reviewer', does: 'Reads every changed line with fresh eyes, leaves comments where a human reviewer would, and blocks the task from reaching review if something is wrong.', note: 'Read the story behind it: ', story: true },
]

export const LIFECYCLE = [
  { icon: '▢', name: 'Prepared', note: 'Branch cloned, deps installed' },
  { icon: 'spin', name: 'Running', note: 'Agents at work' },
  { icon: '❚❚', name: 'Paused', note: 'State kept, resume any time' },
  { icon: '✓', name: 'Ready', note: 'Waiting for your review', color: 'var(--add)' },
  { icon: '○', name: 'Cleaned up', note: '14 days after the last change', color: 'var(--faint)' },
] as const

export const LIMITS = [
  ['CPU and memory', '4 vCPU, 8 GB', 'Shared by all agents on the task'],
  ['Disk', '30 GB', 'Your repository plus build output'],
  ['Network', 'None', 'Dependencies are installed before the run'],
  ['Active time', '6 hours per run', 'Paused time does not count'],
  ['Parallel tasks', '3 on Pro, 6 per member on Team', 'More tasks wait in a queue'],
  ['Kept after finish', '14 days', 'Then the workspace is deleted'],
] as const

export const ROUTING = [
  ['Auto', 'Most tasks. Picks per step: quick for reading files, careful for writing code.', 'The default'],
  ['Fast', 'Small fixes, renames, test runs, follow-up edits.', 'Lower cost, less depth'],
  ['Deep', 'Hard bugs, large refactors, the Reviewer on critical code.', 'Slower, higher cost'],
] as const

export const ENDPOINTS = [
  { verb: 'POST', cls: 'post', path: '/v1/tasks', what: 'Create a task' },
  { verb: 'GET', cls: 'get', path: '/v1/tasks/{id}', what: 'Get a task' },
  { verb: 'GET', cls: 'get', path: '/v1/tasks/{id}/events', what: 'Stream events' },
  { verb: 'POST', cls: 'post', path: '/v1/tasks/{id}/messages', what: 'Steer the team' },
  { verb: 'POST', cls: 'post', path: '/v1/tasks/{id}/pull-request', what: 'Open the PR' },
  { verb: 'DELETE', cls: 'del', path: '/v1/tasks/{id}', what: 'Stop and clean up' },
] as const

/** Error rows: status, code, then what to do (parts in `code` marks are shown as code). */
export const ERRORS = [
  ['401', 'invalid_token', ['Create a new token in Settings → API.']],
  ['403', 'repo_not_installed', ['Add the repository to the GitHub App.']],
  ['409', 'branch_exists', ['Pick another name for ', { code: 'branch.create' }, '.']],
  ['429', 'rate_limited', ['Wait for the seconds in ', { code: 'Retry-After' }, '.']],
  ['402', 'spend_limit', ['Raise the task cap or the provider limit.']],
] as const

/* Code samples. Colour marks are explained in ./code.tsx. */

export const PROVIDERS_YML = `‹c›# Optional: commit this file to set per-repository defaults.‹/›
‹k›default‹/›: auto
‹k›providers‹/›:
  - ‹k›name‹/›: primary
    ‹k›key‹/›: ‹s›\${secrets.PRIMARY_KEY}‹/›   ‹c›# stored in Settings, never in git‹/›
  - ‹k›name‹/›: self-hosted
    ‹k›base_url‹/›: ‹s›https://models.internal.your-org.dev/v1‹/›
    ‹k›key‹/›: ‹s›\${secrets.INTERNAL_KEY}‹/›
‹k›roles‹/›:
  ‹k›reviewer‹/›: deep      ‹c›# read every line slowly‹/›
  ‹k›tester‹/›: fast`

export const AUTH_SH = `‹k›export‹/› API_URL=‹s›"https://…"‹/›      ‹c›# from Settings → API‹/›
‹k›export‹/› API_TOKEN=‹s›"tok_live_…"‹/›  ‹c›# keep it secret‹/›`

export const CREATE_CURL = `curl -X POST ‹s›"$API_URL/v1/tasks"‹/› \\
  -H ‹s›"Authorization: Bearer $API_TOKEN"‹/› \\
  -H ‹s›"Content-Type: application/json"‹/› \\
  -d ‹s›'{
    "repository": "your-org/checkout",
    "branch": { "base": "main", "create": "agents/fix-login-race" },
    "prompt": "Fix the flaky login test. Prove it with repeated runs.",
    "team": ["planner", "coder", "tester", "reviewer"],
    "mode": "auto"
  }'‹/›`

export const CREATE_TS = `‹k›const‹/› res = ‹k›await‹/› ‹f›fetch‹/›(‹s›\`\${process.env.API_URL}/v1/tasks\`‹/›, {
  method: ‹s›'POST'‹/›,
  headers: {
    Authorization: ‹s›\`Bearer \${process.env.API_TOKEN}\`‹/›,
    ‹s›'Content-Type'‹/›: ‹s›'application/json'‹/›,
  },
  body: JSON.‹f›stringify‹/›({
    repository: ‹s›'your-org/checkout'‹/›,
    branch: { base: ‹s›'main'‹/›, create: ‹s›'agents/fix-login-race'‹/› },
    prompt: ‹s›'Fix the flaky login test. Prove it with repeated runs.'‹/›,
    team: [‹s›'planner'‹/›, ‹s›'coder'‹/›, ‹s›'tester'‹/›, ‹s›'reviewer'‹/›],
    mode: ‹s›'auto'‹/›,
  }),
})
‹k›const‹/› task = ‹k›await‹/› res.‹f›json‹/›()
console.‹f›log‹/›(task.id, task.status) ‹c›// task_8f2k1q running‹/›`

export const CREATE_PY = `‹k›import‹/› os, json, urllib.request

body = json.‹f›dumps‹/›({
    ‹s›"repository"‹/›: ‹s›"your-org/checkout"‹/›,
    ‹s›"branch"‹/›: {‹s›"base"‹/›: ‹s›"main"‹/›, ‹s›"create"‹/›: ‹s›"agents/fix-login-race"‹/›},
    ‹s›"prompt"‹/›: ‹s›"Fix the flaky login test. Prove it with repeated runs."‹/›,
    ‹s›"team"‹/›: [‹s›"planner"‹/›, ‹s›"coder"‹/›, ‹s›"tester"‹/›, ‹s›"reviewer"‹/›],
    ‹s›"mode"‹/›: ‹s›"auto"‹/›,
}).‹f›encode‹/›()

req = urllib.request.‹f›Request‹/›(
    os.environ[‹s›"API_URL"‹/›] + ‹s›"/v1/tasks"‹/›, data=body, method=‹s›"POST"‹/›,
    headers={‹s›"Authorization"‹/›: ‹s›"Bearer "‹/› + os.environ[‹s›"API_TOKEN"‹/›],
             ‹s›"Content-Type"‹/›: ‹s›"application/json"‹/›})
task = json.‹f›load‹/›(urllib.request.‹f›urlopen‹/›(req))
‹f›print‹/›(task[‹s›"id"‹/›], task[‹s›"status"‹/›])  ‹c›# task_8f2k1q running‹/›`

export const CREATE_RESPONSE = `{
  ‹k›"id"‹/›: ‹s›"task_8f2k1q"‹/›,
  ‹k›"status"‹/›: ‹s›"running"‹/›,
  ‹k›"repository"‹/›: ‹s›"your-org/checkout"‹/›,
  ‹k›"branch"‹/›: ‹s›"agents/fix-login-race"‹/›,
  ‹k›"workspace"‹/›: { ‹k›"id"‹/›: ‹s›"ws_31ac9e"‹/›, ‹k›"network"‹/›: ‹s›"none"‹/› },
  ‹k›"agents"‹/›: [‹s›"planner"‹/›, ‹s›"coder"‹/›, ‹s›"tester"‹/›, ‹s›"reviewer"‹/›],
  ‹k›"pull_request"‹/›: ‹n›null‹/›,
  ‹k›"created_at"‹/›: ‹s›"2026-12-24T09:12:04Z"‹/›
}`

export const EVENTS_SSE = `‹k›event‹/›: agent.message
‹k›data‹/›: {‹s›"agent"‹/›:‹s›"planner"‹/›,‹s›"text"‹/›:‹s›"Split into 2 parts: session refresh, test."‹/›}

‹k›event‹/›: test.run
‹k›data‹/›: {‹s›"agent"‹/›:‹s›"tester"‹/›,‹s›"passed"‹/›:‹n›200‹/›,‹s›"failed"‹/›:‹n›0‹/›,‹s›"runs"‹/›:‹n›200‹/›}

‹k›event‹/›: task.status
‹k›data‹/›: {‹s›"status"‹/›:‹s›"ready_for_review"‹/›,‹s›"files"‹/›:‹n›4‹/›,‹s›"additions"‹/›:‹n›96‹/›,‹s›"deletions"‹/›:‹n›31‹/›}`

