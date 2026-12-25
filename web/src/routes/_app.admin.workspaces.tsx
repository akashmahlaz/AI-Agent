import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { WorkspacesPage } from '@/app/admin/workspaces/workspaces-page'

// /admin/workspaces: the enterprise account above every workspace of the
// company (Kirana Group): drift from the company rules, moves between
// workspaces and one bill. ?state=loading|empty|error previews its other states.
export const Route = createFileRoute('/_app/admin/workspaces')({
  head: () => ({ meta: [{ title: `Enterprise account · Admin console · ${NAME}` }] }),
  component: WorkspacesPage,
})
