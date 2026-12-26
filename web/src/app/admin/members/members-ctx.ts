// What the members page's parts read about the workspace: its name,
// company domain, plan and repositories. The sample workspace until the
// page has the server's (the live Filled state).
import { createContext, useContext } from 'react'
import { PRICE, REPOS, WORKSPACE } from '@/app/org/data'

export interface MembersCtx {
  /** The live workspace's id, or undefined on a preview state. */
  ws?: string
  name: string
  domain: string
  plan: string
  /** Every repository in the workspace (owner/name when live). */
  repos: string[]
  /** The company sign-in's name when it's on ("Okta"), or null. */
  idp: string | null
  /** The day company sign-in is required ("January 6"), or null. */
  enforceDay: string | null
  /** The seat price a month. */
  price: number
}

export const SAMPLE_CTX: MembersCtx = { name: WORKSPACE.name, domain: WORKSPACE.domain, plan: WORKSPACE.plan, repos: [...REPOS], idp: 'Okta', enforceDay: 'January 6', price: PRICE }

/** A prorated seat for what's left of this month, and the month's name. */
export function prorated(price: number, now = new Date()) {
  const days = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
  const left = days - now.getDate() + 1
  return { amount: Math.round((price * left) / days), month: now.toLocaleString('en-US', { month: 'long' }) }
}
export const MembersContext = createContext<MembersCtx>(SAMPLE_CTX)
export const useMembersCtx = () => useContext(MembersContext)
