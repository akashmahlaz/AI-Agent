import { createFileRoute, redirect } from '@tanstack/react-router'

// /admin/plan: old links to a team's plan and hours, which are in Settings.
export const Route = createFileRoute('/_app/admin/plan')({
  beforeLoad: () => {
    throw redirect({ to: '/settings', search: { section: 'usage' }, replace: true })
  },
})
