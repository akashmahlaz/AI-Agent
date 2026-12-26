import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { StaffPage } from '@/app/admin/support/staff-page'

// /support/staff: the support team's queue and replies. ?ticket= opens one.
export const Route = createFileRoute('/_app/support/staff')({
  head: () => ({ meta: [{ title: `Support queue · ${NAME}` }] }),
  component: StaffPage,
})
