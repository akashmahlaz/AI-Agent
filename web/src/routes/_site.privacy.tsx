import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { legalEntry } from '@/site/pages/legal/docs'
import { LegalPage } from '@/site/pages/legal/legal-page'
import { privacy } from '@/site/pages/legal/privacy.data'

const { doc } = legalEntry('privacy')

export const Route = createFileRoute('/_site/privacy')({
  head: () => ({ meta: [{ title: `${doc.title} · ${NAME}` }, { name: 'description', content: doc.description }] }),
  component: () => <LegalPage doc={privacy} />,
})
