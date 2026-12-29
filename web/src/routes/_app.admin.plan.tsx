import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { AdminTop } from '@/app/admin/shell'
import { EmbeddedSection } from '@/app/settings/embed'
import { Usage } from '@/app/settings/sections/usage'

// /admin/plan: the team's plan, its hours this month and last, and its limits.
export const Route = createFileRoute('/_app/admin/plan')({
  head: () => ({ meta: [{ title: `Plan and usage · Admin console · ${NAME}` }] }),
  component: () => (
    <div className="wrap">
      <AdminTop />
      <EmbeddedSection>
        <Usage />
      </EmbeddedSection>
    </div>
  ),
})
