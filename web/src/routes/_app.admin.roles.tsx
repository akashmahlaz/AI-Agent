import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { RolesPage } from '@/app/admin/roles/roles-page'

// /admin/roles: build a role from plain permissions, see who gains or loses
// what, and compare roles side by side. ?state=loading|nocustom|error
// previews the page's other states.
export const Route = createFileRoute('/_app/admin/roles')({
  head: () => ({ meta: [{ title: `Roles · Admin console · ${NAME}` }] }),
  component: RolesPage,
})
