import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { PoliciesPage } from '@/app/admin/policies/policies-page'

// /admin/policies: what agents may do, who may ask them and where their work
// may land. ?state=loading|empty|error previews the page's other states.
export const Route = createFileRoute('/_app/admin/policies')({
  head: () => ({ meta: [{ title: `Policies · Admin console · ${NAME}` }] }),
  component: PoliciesPage,
})
