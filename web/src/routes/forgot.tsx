import { createFileRoute } from '@tanstack/react-router'
import { ForgotPage } from '@/account/forgot'
import { NAME } from '@/lib/brand'

export const Route = createFileRoute('/forgot')({
  head: () => ({ meta: [{ title: `Reset your password · ${NAME}` }] }),
  component: ForgotPage,
})
