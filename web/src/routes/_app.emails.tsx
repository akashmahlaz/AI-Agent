import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { EmailsPage } from '@/app/gallery/emails/emails-page'

// /emails: the gallery of every email the product sends. #invite, #verify,
// #review (the default), #ask, #weekly, #budget, #receipt, #device and
// #deleted open one.
export const Route = createFileRoute('/_app/emails')({
  head: () => ({ meta: [{ title: `Emails · ${NAME}` }] }),
  component: EmailsPage,
})
