import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { InboxPage } from '@/app/inbox/inbox-page'

// /inbox: everything waiting on you in the team workspace.
// ?state=loading|empty|senderr|error previews the page's other states.
export const Route = createFileRoute('/_app/inbox')({
  head: () => ({ meta: [{ title: `Inbox · ${NAME}` }] }),
  component: InboxPage,
})
