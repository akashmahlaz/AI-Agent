import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { legalEntry } from '@/site/pages/legal/docs'
import { LegalPage } from '@/site/pages/legal/legal-page'
import { acceptableUse } from '@/site/pages/legal/acceptable-use.data'

const { doc } = legalEntry('acceptable-use')

export const Route = createFileRoute('/_site/acceptable-use')({
  head: () => ({ meta: [{ title: `${doc.title} · ${NAME}` }, { name: 'description', content: doc.description }] }),
  component: () => <LegalPage doc={acceptableUse} />,
})
