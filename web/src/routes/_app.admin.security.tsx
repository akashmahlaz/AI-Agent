import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { SecurityPage } from '@/app/admin/security/security-page'

// /admin/security: session rules, the address allowlist, sessions and
// devices, two-step sign-in, the encryption key and security alerts.
// ?state=loading|fresh|error previews the page's other states.
export const Route = createFileRoute('/_app/admin/security')({
  head: () => ({ meta: [{ title: `Security · Admin console · ${NAME}` }] }),
  component: SecurityPage,
})
