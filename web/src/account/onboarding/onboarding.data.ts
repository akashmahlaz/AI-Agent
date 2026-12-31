/** Fixed content of the setup screen. Everything about the user's own GitHub comes from the server. */

export const STEPS = ['GitHub', 'Start'] as const

/** What the GitHub App asks for. `code` parts show as code. */
export const PERMISSIONS: { ok: boolean; parts: (string | { code: string })[] }[] = [
  { ok: true, parts: [{ code: 'Contents' }, ' read and write. lovecode only writes to branches it creates.'] },
  { ok: true, parts: [{ code: 'Pull requests' }, ' read and write, so a pull request opens when you press the button.'] },
  { ok: true, parts: [{ code: 'Checks' }, ' and ', { code: 'Metadata' }, ' read only, to see your CI results.'] },
  { ok: false, parts: ['Never pushes to your default branch, and never sees your secrets.'] },
]

export const ACCESS = [
  { value: 'select', title: 'Only the ones I pick', note: 'Start with one or two. Add more whenever you like.', rec: true },
  { value: 'all', title: 'All repositories', note: 'Including ones you create later.', rec: false },
] as const
export type Access = (typeof ACCESS)[number]['value']

export const PLACES = [
  { value: 'browser', title: 'In the browser', note: 'Works in the cloud, and goes on when you close this tab.' },
  { value: 'terminal', title: 'In my terminal', note: 'Works in the folders on your computer. macOS and Linux.' },
] as const
export type Place = (typeof PLACES)[number]['value']

export const INSTALL = 'curl -fsSL https://lovecode.in/install.sh | sh'

/** Dots for repositories whose language isn't known. */
const DOTS = ['#3178c6', '#00add8', '#dea584', '#663399', '#2d8a52']

/** GitHub's colours for common languages. */
const LANG: Record<string, string> = {
  TypeScript: '#3178c6', JavaScript: '#f1e05a', Go: '#00add8', Rust: '#dea584', Python: '#3572a5', Ruby: '#701516', Java: '#b07219', Kotlin: '#a97bff',
  Swift: '#f05138', 'C#': '#178600', 'C++': '#f34b7d', C: '#555555', PHP: '#4f5d95', HTML: '#e34c26', CSS: '#663399', Shell: '#89e051', Dart: '#00b4ab',
  Elixir: '#6e4a7e', Vue: '#41b883', Svelte: '#ff3e00', Scala: '#c22d40', 'Objective-C': '#438eff',
}
export const langColor = (lang: string | null | undefined, i = 0) => (lang && LANG[lang]) || DOTS[i % DOTS.length]!
