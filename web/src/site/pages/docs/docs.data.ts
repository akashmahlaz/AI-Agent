/** Content of the docs page: navigation, tables and code samples. */

type NavBase = { label: string; keys: string; meta?: string }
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
      { hash: 'agents', label: 'How a task goes', keys: 'agent plan write test check steps' },
      { hash: 'own-agents', label: 'Agents of your own', keys: 'custom agent reviewer mention hand off specialist' },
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

export const STEPS: { name: string; does: string; note: string }[] = [
  { name: 'Read', does: 'Reads the code that matters and writes a short plan, so the change fits what is already there.', note: 'Ask for a plan only, and nothing changes until you say go.' },
  { name: 'Write', does: 'Makes the change in small edits that follow your code’s style. Every edit shows in the thread as a diff.', note: 'It uses your own formatter and linter when the repository has them.' },
  { name: 'Test', does: 'Runs your tests, adds the missing cases, and fixes the cause when something breaks.', note: 'Uses your own test commands, found in your repository or set in settings.' },
  { name: 'Check', does: 'Reads the whole change once more against what you asked for, then writes a short summary with what is worth your eyes.', note: 'If a check could not run, the summary says so.' },
]

/** The kinds of agents a workspace can add. */
export const KINDS: [name: string, does: string][] = [
  ['Plans', 'Reads the task and the code, and writes the steps. Changes nothing.'],
  ['Writes', 'Makes the part of the change it is given.'],
  ['Tests', 'Runs the tests, writes missing ones, and tries to break the change.'],
  ['Reviews', 'Reads the diff in a run of its own, leaves notes on lines and gives a verdict.'],
]

export const LIFECYCLE = [
  { icon: '▢', name: 'Prepared', note: 'Branch cloned, deps installed' },
  { icon: 'spin', name: 'Running', note: 'Work in progress' },
  { icon: '❚❚', name: 'Paused', note: 'State kept, resume any time' },
  { icon: '✓', name: 'Ready', note: 'Waiting for your review', color: 'var(--add)' },
  { icon: '○', name: 'Cleaned up', note: '14 days after the last change', color: 'var(--faint)' },
] as const

export const LIMITS = [
  ['CPU and memory', '4 vCPU, 8 GB', 'For everything the task runs'],
  ['Disk', '30 GB', 'Your repository plus build output'],
  ['Network', 'Public internet', 'Private networks are closed; teams can narrow it to chosen hosts'],
  ['Active time', '6 hours per run', 'Paused time does not count'],
  ['Parallel tasks', '3 on Pro, 6 per member on Team', 'More tasks wait in a queue'],
  ['Kept after finish', '14 days', 'Then the workspace is deleted'],
] as const

export const ROUTING = [
  ['Auto', 'Most tasks. Picks per step: quick for reading files, careful for writing code.', 'The default'],
  ['Fast', 'Small fixes, renames, test runs, follow-up edits.', 'Lower cost, less depth'],
  ['Deep', 'Hard bugs, large refactors, a last look at critical code.', 'Slower, higher cost'],
] as const

export const ENDPOINTS = [
  { verb: 'POST', cls: 'post', path: '/v1/tasks', what: 'Create a task' },
  { verb: 'GET', cls: 'get', path: '/v1/tasks/{id}', what: 'Get a task' },
  { verb: 'GET', cls: 'get', path: '/v1/tasks/{id}/events', what: 'Stream events' },
  { verb: 'GET', cls: 'get', path: '/v1/tasks/{id}/work', what: 'Take its changes along' },
  { verb: 'POST', cls: 'post', path: '/v1/tasks/{id}/messages', what: 'Send a follow-up' },
  { verb: 'DELETE', cls: 'del', path: '/v1/tasks/{id}', what: 'Stop and clean up' },
] as const

/** Error rows: status, code, then what to do (parts in `code` marks are shown as code). */
export const ERRORS = [
  ['401', 'invalid_token', ['Create a new token in Settings → API keys.']],
  ['403', 'repo_not_installed', ['Add the repository to the GitHub App.']],
  ['409', 'task_busy', ['The agent is still working. Send it when the task finishes.']],
  ['429', 'rate_limited', ['Wait for the seconds in ', { code: 'Retry-After' }, '.']],
  ['402', 'spend_limit', ['Raise the task cap or the provider limit.']],
] as const

/* Code samples. Colour marks are explained in ./code.tsx. */

export const AUTH_SH = `‹k›export‹/› API_URL=‹s›"https://lovecode.in"‹/›  ‹c›# the base URL‹/›
‹k›export‹/› API_TOKEN=‹s›"lcp_…"‹/›            ‹c›# from Settings → API keys; keep it secret‹/›`

export const CREATE_CURL = `curl -X POST ‹s›"$API_URL/v1/tasks"‹/› \\
  -H ‹s›"Authorization: Bearer $API_TOKEN"‹/› \\
  -H ‹s›"Content-Type: application/json"‹/› \\
  -d ‹s›'{
    "repo": "your-org/checkout",
    "branch": "main",
    "prompt": "Fix the flaky login test. Prove it with repeated runs.",
    "mode": "auto"
  }'‹/›`

export const CREATE_TS = `‹k›const‹/› res = ‹k›await‹/› ‹f›fetch‹/›(‹s›\`\${process.env.API_URL}/v1/tasks\`‹/›, {
  method: ‹s›'POST'‹/›,
  headers: {
    Authorization: ‹s›\`Bearer \${process.env.API_TOKEN}\`‹/›,
    ‹s›'Content-Type'‹/›: ‹s›'application/json'‹/›,
  },
  body: JSON.‹f›stringify‹/›({
    repo: ‹s›'your-org/checkout'‹/›,
    branch: ‹s›'main'‹/›,
    prompt: ‹s›'Fix the flaky login test. Prove it with repeated runs.'‹/›,
    mode: ‹s›'auto'‹/›,
  }),
})
‹k›const‹/› task = ‹k›await‹/› res.‹f›json‹/›()
console.‹f›log‹/›(task.id, task.status) ‹c›// task_01a2b943… running‹/›`

export const CREATE_PY = `‹k›import‹/› os, json, urllib.request

body = json.‹f›dumps‹/›({
    ‹s›"repo"‹/›: ‹s›"your-org/checkout"‹/›,
    ‹s›"branch"‹/›: ‹s›"main"‹/›,
    ‹s›"prompt"‹/›: ‹s›"Fix the flaky login test. Prove it with repeated runs."‹/›,
    ‹s›"mode"‹/›: ‹s›"auto"‹/›,
}).‹f›encode‹/›()

req = urllib.request.‹f›Request‹/›(
    os.environ[‹s›"API_URL"‹/›] + ‹s›"/v1/tasks"‹/›, data=body, method=‹s›"POST"‹/›,
    headers={‹s›"Authorization"‹/›: ‹s›"Bearer "‹/› + os.environ[‹s›"API_TOKEN"‹/›],
             ‹s›"Content-Type"‹/›: ‹s›"application/json"‹/›})
task = json.‹f›load‹/›(urllib.request.‹f›urlopen‹/›(req))
‹f›print‹/›(task[‹s›"id"‹/›], task[‹s›"status"‹/›])  ‹c›# task_01a2b943… running‹/›`

export const CREATE_RESPONSE = `{
  ‹k›"id"‹/›: ‹s›"task_01a2b943e9c8751ebbe62790446a6fb0"‹/›,
  ‹k›"title"‹/›: ‹s›"Fix the flaky login test"‹/›,
  ‹k›"status"‹/›: ‹s›"running"‹/›,
  ‹k›"repo"‹/›: ‹s›"your-org/checkout"‹/›,
  ‹k›"branch"‹/›: ‹s›"main"‹/›,
  ‹k›"changes"‹/›: { ‹k›"files"‹/›: ‹n›0‹/›, ‹k›"added"‹/›: ‹n›0‹/›, ‹k›"removed"‹/›: ‹n›0‹/› },
  ‹k›"pull_request"‹/›: ‹n›null‹/›,
  ‹k›"createdAt"‹/›: ‹s›"2026-12-24T09:12:04Z"‹/›
}`

export const EVENTS_SSE = `‹k›id‹/›: 20
‹k›event‹/›: agent.message
‹k›data‹/›: {‹s›"type"‹/›:‹s›"text-delta"‹/›,‹s›"data"‹/›:{‹s›"text"‹/›:‹s›"Two parts: session refresh, "‹/›}}

‹k›id‹/›: 21
‹k›event‹/›: agent.event
‹k›data‹/›: {‹s›"type"‹/›:‹s›"reasoning-delta"‹/›,‹s›"data"‹/›:{‹s›"text"‹/›:‹s›"The token expires "‹/›}}`
