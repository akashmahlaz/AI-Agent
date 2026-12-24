import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { ContactPage } from '@/site/pages/contact/contact-page'

/** The chosen path (sales, support or press) is the address's hash, as in /contact#support. */
export const Route = createFileRoute('/_site/contact')({
  head: () => ({
    meta: [{ title: `Contact · ${NAME}` }, { name: 'description', content: 'Reach sales, support or press. Every message is read by a person.' }],
  }),
  component: ContactPage,
})
