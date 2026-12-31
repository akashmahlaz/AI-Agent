import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { SsoPage } from '@/app/admin/sso/sso-page'

// /admin/sso: verify the domain, connect the identity provider, provision
// with SCIM and enforce it. ?state=fresh|error|loading previews the page's
// other states.
export const Route = createFileRoute('/_app/admin/sso')({
  head: () => ({ meta: [{ title: `Single sign-on · Admin console · ${NAME}` }] }),
  component: SsoPage,
})
