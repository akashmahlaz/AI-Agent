import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { PaymentsPage } from '@/app/console/payments'

export const Route = createFileRoute('/_app/console/payments')({
  head: () => ({ meta: [{ title: `Payments · Console · ${NAME}` }] }),
  component: PaymentsPage,
})
