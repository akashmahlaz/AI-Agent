import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { SecurityPage } from '@/site/pages/security/security-page'

export const Route = createFileRoute('/_site/security')({
  head: () => ({
    meta: [
      { title: `Security and trust center · ${NAME}` },
      { name: 'description', content: 'How every task runs in its own sandbox, away from our keys, our servers and other tasks, and how we protect your code and data.' },
    ],
  }),
  component: SecurityPage,
})
