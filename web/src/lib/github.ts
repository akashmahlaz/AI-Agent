import { api, post } from './api'

const BEGAN = 'lovecode:github-state'

/**
 * Starts the GitHub App connect: install on the repos you choose, approve, come back to `back`.
 * `add`: one more account next to those connected; GitHub asks which.
 */
export async function connectGitHub(back = location.pathname + location.search, add = false) {
  const { url } = await api<{ url: string }>(`/integrations/github/connect?back=${encodeURIComponent(back)}${add ? '&add=true' : ''}`)
  try {
    sessionStorage.setItem(BEGAN, new URL(url).searchParams.get('state') ?? '')
  } catch {
    // Only needed where GitHub comes back without it.
  }
  location.assign(url)
}
export const addGitHub = () => connectGitHub(undefined, true)

export interface GitHubEnd {
  /** The page to go to next. */
  next: string
  /** Nothing new came: these were connected already, and `install` adds another. */
  already?: string[]
  install?: string
}

/** GitHub's answer, finished signed in. */
export async function finishGitHub(hash: string): Promise<GitHubEnd> {
  const q = new URLSearchParams(hash.replace(/^#/, ''))
  let state = q.get('state') ?? ''
  try {
    state ||= sessionStorage.getItem(BEGAN) ?? ''
  } catch {
    // The server says that it wasn't started here.
  }
  const r = await post<{ back?: string; install?: string; already?: string[] }>('/integrations/github/finish', { code: q.get('code') ?? '', state, installation: q.get('installation') ?? '' })
  const back = r.back ?? '/chat'
  if (r.install && r.already?.length) return { next: back, already: r.already, install: r.install }
  return { next: r.install ?? back }
}

/** GitHub's page for what the app may reach. Coming back from it, the list is read again. */
export function chooseRepos(url: string) {
  window.open(url, '_blank', 'noopener')
  window.addEventListener('focus', () => void import('./queries').then((q) => q.readReposAgain()), { once: true })
}
