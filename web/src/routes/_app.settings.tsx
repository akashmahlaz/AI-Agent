import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { githubQuery, memoryQuery, personaQuery, providersQuery, skillsQuery } from '@/lib/queries'
import { SECTIONS, SECTION_NAMES, type SectionId } from '@/app/settings/settings.data'
import { SettingsPage } from '@/app/settings/settings-page'

// /settings?section=account (the default), notifications, team, providers…
export const Route = createFileRoute('/_app/settings')({
  validateSearch: (search: Record<string, unknown>): { section?: SectionId } => ({
    section: SECTIONS.includes(search.section as SectionId) ? (search.section as SectionId) : undefined,
  }),
  loader: ({ context }) => {
    void context.queryClient.prefetchQuery(providersQuery)
    void context.queryClient.prefetchQuery(githubQuery)
    void context.queryClient.prefetchQuery(personaQuery)
    void context.queryClient.prefetchQuery(memoryQuery)
    void context.queryClient.prefetchQuery(skillsQuery)
  },
  head: ({ match }) => ({
    meta: [{ title: `${SECTION_NAMES[(match.search as { section?: SectionId }).section ?? 'account']} · Settings · ${NAME}` }],
  }),
  component: SettingsRoute,
})

function SettingsRoute() {
  const { section = 'account' } = Route.useSearch()
  return <SettingsPage section={section} />
}
