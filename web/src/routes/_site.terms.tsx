import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { legalEntry } from '@/site/pages/legal/docs'
import { LegalPage } from '@/site/pages/legal/legal-page'
import { terms } from '@/site/pages/legal/terms.data'

const { doc } = legalEntry('terms')

export const Route = createFileRoute('/_site/terms')({
  head: () => ({ meta: [{ title: `${doc.title} · ${NAME}` }, { name: 'description', content: doc.description }] }),
  component: () => <LegalPage doc={terms} />,
})
