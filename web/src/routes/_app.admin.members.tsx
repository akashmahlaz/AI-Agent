import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { MembersPage } from '@/app/admin/members/members-page'

// /admin/members: people, groups, pending invites and roles. ?state=loading|
// empty|error previews the page's other states; ?invite=1 opens the invite
// dialog; #groups, #invites and #roles open that tab.
export const Route = createFileRoute('/_app/admin/members')({
  head: () => ({ meta: [{ title: `Members · Admin console · ${NAME}` }] }),
  component: MembersPage,
})
