import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { TokensPage } from '@/app/admin/tokens/tokens-page'

// /admin/tokens: service accounts and API tokens. ?state=loading|empty|error
// previews the page's other states.
export const Route = createFileRoute('/_app/admin/tokens')({
  head: () => ({ meta: [{ title: `API tokens · Admin console · ${NAME}` }] }),
  component: TokensPage,
})
