import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { legalEntry } from '@/site/pages/legal/docs'
import { LegalPage } from '@/site/pages/legal/legal-page'
import { cookies } from '@/site/pages/legal/cookies.data'

const { doc } = legalEntry('cookies')

export const Route = createFileRoute('/_site/cookies')({
  head: () => ({ meta: [{ title: `${doc.title} · ${NAME}` }, { name: 'description', content: doc.description }] }),
  component: () => <LegalPage doc={cookies} />,
})
