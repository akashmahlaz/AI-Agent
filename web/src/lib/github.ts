import { api, post } from './api'

const BEGAN = 'lovecode:github-state'

/** Starts the GitHub App connect: install on the repos you choose, approve, come back to `back`. */
export async function connectGitHub(back = location.pathname + location.search) {
  const { url } = await api<{ url: string }>(`/integrations/github/connect?back=${encodeURIComponent(back)}`)
  try {
    sessionStorage.setItem(BEGAN, new URL(url).searchParams.get('state') ?? '')
  } catch {
    // Only needed where GitHub comes back without it.
  }
  location.assign(url)
}

/** GitHub's answer, finished signed in: the page to go to next. */
export async function finishGitHub(hash: string): Promise<string> {
  const q = new URLSearchParams(hash.replace(/^#/, ''))
  let state = q.get('state') ?? ''
  try {
    state ||= sessionStorage.getItem(BEGAN) ?? ''
  } catch {
    // The server says that it wasn't started here.
  }
  const r = await post<{ back?: string; install?: string }>('/integrations/github/finish', { code: q.get('code') ?? '', state, installation: q.get('installation') ?? '' })
  return r.install ?? r.back ?? '/chat'
}

/** GitHub's page for what the app may reach. Coming back from it, the list is read again. */
export function chooseRepos(url: string) {
  window.open(url, '_blank', 'noopener')
  window.addEventListener('focus', () => void import('./queries').then((q) => q.readReposAgain()), { once: true })
}
