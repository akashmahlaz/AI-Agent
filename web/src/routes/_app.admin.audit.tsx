import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { AuditPage } from '@/app/admin/audit/audit-page'

// /admin/audit: who did what, and when. ?state=loading|empty|error previews
// the page's other states, ?event=<id> opens one event, ?type=<id> shows one type.
export const Route = createFileRoute('/_app/admin/audit')({
  head: () => ({ meta: [{ title: `Audit log · Admin console · ${NAME}` }] }),
  component: AuditPage,
})
