// What the members page's parts read about the workspace: its name,
// company domain, plan and repositories. The sample workspace until the
// page has the server's (the live Filled state).
import { createContext, useContext } from 'react'
import { REPOS, WORKSPACE } from '@/app/org/data'

export interface MembersCtx {
  /** The live workspace's id, or undefined on a preview state. */
  ws?: string
  name: string
  domain: string
  plan: string
  /** Every repository in the workspace (owner/name when live). */
  repos: string[]
}

export const SAMPLE_CTX: MembersCtx = { name: WORKSPACE.name, domain: WORKSPACE.domain, plan: WORKSPACE.plan, repos: [...REPOS] }
export const MembersContext = createContext<MembersCtx>(SAMPLE_CTX)
export const useMembersCtx = () => useContext(MembersContext)
