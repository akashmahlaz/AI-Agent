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

export const PROVIDERS = [
  { value: '', label: 'Choose a provider' },
  { value: 'hosted', label: 'Hosted model provider' },
  { value: 'compat', label: 'Any compatible API, with a base URL' },
  { value: 'cloud', label: 'Models in your cloud account' },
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

/** Starting points for the first task. The repository isn't read here, so these fit any codebase. */
export const IDEAS = ['Fix a flaky test', 'Write tests for the code with none', 'Find slow database queries', 'Add a health check endpoint']

/** Decorative dots for the preview's repository list. */
export const DOTS = ['#3178c6', '#00add8', '#dea584', '#663399', '#2d8a52']

export const DEFAULT_BRANCH = 'lc/first-task'
