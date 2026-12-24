import { createFileRoute } from '@tanstack/react-router'
import { VerifyPage } from '@/account/verify'
import { NAME } from '@/lib/brand'

export const Route = createFileRoute('/verify')({
  head: () => ({ meta: [{ title: `Check your email · ${NAME}` }] }),
  component: VerifyPage,
})
