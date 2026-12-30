/** Fixed content of the setup screen. Everything about the user's own GitHub comes from the server. */

export const STEPS = ['GitHub', 'Repository', 'Models', 'First task'] as const

/** What the GitHub App asks for. `code` parts show as code. */
export const PERMISSIONS: { ok: boolean; parts: (string | { code: string })[] }[] = [
  { ok: true, parts: [{ code: 'Contents' }, ' read and write. The team only writes to branches it creates.'] },
  { ok: true, parts: [{ code: 'Pull requests' }, ' read and write, so a pull request opens when you press the button.'] },
  { ok: true, parts: [{ code: 'Checks' }, ' and ', { code: 'Metadata' }, ' read only, to see your CI results.'] },
  { ok: false, parts: ['Never pushes to your default branch, and never sees your secrets.'] },
]

export const ACCESS = [
  { value: 'select', title: 'Only the ones I pick', note: 'Start with one or two. Add more whenever you like.', rec: true },
  { value: 'all', title: 'All repositories', note: 'Including ones you create later.', rec: false },
] as const
export type Access = (typeof ACCESS)[number]['value']

export const KEY_MODES = [
  { value: 'included', title: 'Use the included models', note: 'Ready now. Usage counts toward your plan.', rec: true },
  { value: 'own', title: 'Bring your own key', note: 'Use your account with a model provider. You pay them directly.', rec: false },
] as const
export type KeyMode = (typeof KEY_MODES)[number]['value']

/** Hosted providers by the ids the server saves them under (POST /providers), then custom endpoints. */
export const PROVIDERS = [
  { value: '', label: 'Choose a provider' },
  { value: 'openai', label: 'OpenAI' },
  { value: 'anthropic', label: 'Anthropic' },
  { value: 'google', label: 'Google AI Studio' },
  { value: 'openrouter', label: 'OpenRouter' },
  { value: 'deepseek', label: 'DeepSeek' },
  { value: 'groq', label: 'Groq' },
  { value: 'mistral', label: 'Mistral' },
  { value: 'compat', label: 'Any compatible API, with a base URL' },
  { value: 'self', label: 'Self-hosted endpoint' },
] as const
/** Providers that need a base URL. */
export const NEEDS_URL = ['compat', 'self']

export const MODES = [
  { value: 'Auto', note: 'Picks the right depth for each step.' },
  { value: 'Fast', note: 'Quick fixes and small changes.' },
  { value: 'Deep', note: 'Hard bugs and big refactors.' },
] as const
export type Mode = (typeof MODES)[number]['value']

/** Starting points while the repository's own ideas load (GET /integrations/github/profile), or if it can't be read. */
export const IDEAS = ['Fix a flaky test', 'Write tests for the code with none', 'Find slow database queries', 'Add a health check endpoint']

/** Starting points with no repository: something new. */
export const NEW_IDEAS = ['A landing page for my shop', 'A to-do app with sign-in', 'A dashboard from a CSV file', 'A small API with tests']

/** Dots for repositories whose language isn't known. */
export const DOTS = ['#3178c6', '#00add8', '#dea584', '#663399', '#2d8a52']

/** GitHub's colours for common languages. */
const LANG: Record<string, string> = {
  TypeScript: '#3178c6', JavaScript: '#f1e05a', Go: '#00add8', Rust: '#dea584', Python: '#3572a5', Ruby: '#701516', Java: '#b07219', Kotlin: '#a97bff',
  Swift: '#f05138', 'C#': '#178600', 'C++': '#f34b7d', C: '#555555', PHP: '#4f5d95', HTML: '#e34c26', CSS: '#663399', Shell: '#89e051', Dart: '#00b4ab',
  Elixir: '#6e4a7e', Vue: '#41b883', Svelte: '#ff3e00', Scala: '#c22d40', 'Objective-C': '#438eff',
}
export const langColor = (lang: string | null | undefined, i = 0) => (lang && LANG[lang]) || DOTS[i % DOTS.length]!

/** "updated 2 hours ago" from GitHub's last push. */
export function updatedAgo(iso: string | null | undefined, now = Date.now()) {
  if (!iso) return ''
  const m = Math.max(0, (now - Date.parse(iso)) / 60000)
  const p = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'} ago`
  if (m < 1) return 'updated just now'
  if (m < 60) return `updated ${p(Math.floor(m), 'minute')}`
  if (m < 1440) return `updated ${p(Math.floor(m / 60), 'hour')}`
  if (m < 1440 * 30) return `updated ${p(Math.floor(m / 1440), 'day')}`
  return `updated ${new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`
}

/** What setup learns from reading a repository (GET /integrations/github/profile). */
export type RepoProfile = { files: number; filesExact: boolean; tests: number; testRunner: string | null; ci: number; language: string | null; stack: string[]; ideas: string[] }

/** The composer's effort choice for each mode (Fast sends none). */
export const MODE_LEVEL = { Auto: 'auto', Fast: 'none', Deep: 'high' } as const
export const MODE_PREF = { Auto: 'auto', Fast: 'fast', Deep: 'deep' } as const

export const DEFAULT_BRANCH = 'lc/first-task'
