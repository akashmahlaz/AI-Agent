import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { CompliancePage } from '@/app/admin/compliance/compliance-page'

// /admin/compliance: exports, deletion requests, legal holds, retention and
// reports. ?state=loading|empty|error previews the page's other states.
export const Route = createFileRoute('/_app/admin/compliance')({
  head: () => ({ meta: [{ title: `Compliance · Admin console · ${NAME}` }] }),
  component: CompliancePage,
})
