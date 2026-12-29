import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { ProvidersPage } from '@/app/admin/providers/providers-page'

// /admin/providers: company model-provider keys and the relay.
// ?state=loading|empty|error previews the page's other states.
export const Route = createFileRoute('/_app/admin/providers')({
  head: () => ({ meta: [{ title: `Company model keys · Admin console · ${NAME}` }] }),
  component: ProvidersPage,
})
