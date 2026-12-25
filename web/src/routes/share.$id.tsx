import { createFileRoute, redirect } from '@tanstack/react-router'
import { getToken } from '@/lib/api'
import { NAME } from '@/lib/brand'
import { SharePage } from '@/app/share/share-page'

// /share/$id: a read-only page for one task, shared with people in the
// workspace. No sidebar, but still behind sign-in.
// ?state=owner|nodiff|loading|expired|revoked|noaccess previews its other states.
export const Route = createFileRoute('/share/$id')({
  beforeLoad: ({ location }) => {
    if (!getToken()) throw redirect({ to: '/login', search: { next: location.href } })
  },
  head: () => ({ meta: [{ title: `Shared task · ${NAME}` }] }),
  component: SharePage,
})
