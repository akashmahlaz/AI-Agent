import { api } from './api'

/** Starts the GitHub App connect: install on the repos you choose, approve, come back. */
export async function connectGitHub() {
  // The server sets a cookie that ties GitHub's answer to this browser.
  const { url } = await api<{ url: string }>('/integrations/github/connect', { credentials: 'include' })
  location.assign(url)
}
