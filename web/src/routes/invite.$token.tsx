import { createFileRoute } from '@tanstack/react-router'
import { InvitePage } from '@/account/invite/invite'
import { NAME } from '@/lib/brand'

// /invite/$token: accept an invite to a team workspace. No sign-in needed to
// see it. ?state=joined|error|expired|wrong previews the page's other states.
export const Route = createFileRoute('/invite/$token')({
  head: () => ({ meta: [{ title: `Join Kirana Labs · ${NAME}` }] }),
  component: InvitePage,
})
