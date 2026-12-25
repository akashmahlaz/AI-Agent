import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { SupportPage } from '@/app/admin/support/support-page'

// /admin/support: open a ticket with its case file, and the conversation
// with support. ?state=loading|empty|error previews the tickets card's
// other states.
export const Route = createFileRoute('/_app/admin/support')({
  head: () => ({ meta: [{ title: `Support · Admin console · ${NAME}` }] }),
  component: SupportPage,
})
