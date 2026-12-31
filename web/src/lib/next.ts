// Where someone was going when we asked them to sign in, kept in this tab.
// GitHub and Google come back without the page's address, and sign-up goes
// through an email code and setup: without this a terminal that waits for a
// yes (`love`) would wait for nothing.

import { safeNext } from '@/account/util'

const KEY = 'lc-next'
/** A terminal waits 15 minutes; nothing older is still wanted. */
const KEEP_MS = 30 * 60_000

export function keepNext(path: string | undefined) {
  const to = safeNext(path)
  if (!to) return
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ to, at: Date.now() }))
  } catch {
    // No storage: they land on the usual page.
  }
}

export function peekNext(): string | undefined {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as { to?: string; at?: number } | null
    return v?.at && Date.now() - v.at < KEEP_MS ? safeNext(v.to) : undefined
  } catch {
    return undefined
  }
}

/** Reads it once and drops it. */
export function takeNext(): string | undefined {
  const to = peekNext()
  try {
    sessionStorage.removeItem(KEY)
  } catch {
    // Nothing to do.
  }
  return to
}

/** Whether a terminal waits for this person's yes. */
export const terminalWaits = () => /^\/cli\?/.test(peekNext() ?? '')

/** Where a new account goes first: back to the terminal that waits, else setup. */
export const firstPage = () => (terminalWaits() ? takeNext()! : '/onboarding')
