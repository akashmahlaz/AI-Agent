import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { legalEntry } from '@/site/pages/legal/docs'
import { LegalPage } from '@/site/pages/legal/legal-page'
import { dpa } from '@/site/pages/legal/dpa.data'

const { doc } = legalEntry('dpa')

export const Route = createFileRoute('/_site/dpa')({
  head: () => ({ meta: [{ title: `${doc.title} · ${NAME}` }, { name: 'description', content: doc.description }] }),
  component: () => <LegalPage doc={dpa} />,
})
