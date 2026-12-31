import { createFileRoute } from '@tanstack/react-router'
import { AdminShell } from '@/app/admin/shell'

// The admin console: every /admin page renders inside the shared shell
// (top bar and the 14 tabs). Each page sets its own title with `head`.
export const Route = createFileRoute('/_app/admin')({
  component: AdminShell,
})
