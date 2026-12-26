import { createFileRoute, redirect } from '@tanstack/react-router'
import { WorkspaceNewPage } from '@/account/workspace-new/workspace-new'
import { getToken } from '@/lib/api'
import { NAME } from '@/lib/brand'

// /workspace/new: create a company workspace. Signed in, account style, no sidebar.
export const Route = createFileRoute('/workspace/new')({
  // ?plan=trial: the pricing page's "Start a 14-day trial" picks the trial.
  validateSearch: (s: Record<string, unknown>): { plan?: 'trial' } => (s.plan === 'trial' ? { plan: 'trial' } : {}),
  beforeLoad: ({ location }) => {
    if (!getToken()) throw redirect({ to: '/login', search: { next: location.href } })
  },
  head: () => ({ meta: [{ title: `Create a company workspace · ${NAME}` }] }),
  component: WorkspaceNewPage,
})
