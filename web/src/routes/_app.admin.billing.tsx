import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { BillingPage } from '@/app/admin/billing/billing-page'

// /admin/billing: the workspace's plan, budgets, usage, invoices and tax
// details. ?state=loading|empty|error previews the page's other states.
export const Route = createFileRoute('/_app/admin/billing')({
  head: () => ({ meta: [{ title: `Billing · Admin console · ${NAME}` }] }),
  component: BillingPage,
})
