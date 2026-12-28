import { createFileRoute } from '@tanstack/react-router'
import { Chat } from '@/app/chat'

export const Route = createFileRoute('/_app/chat/')({
  // A project's "New task" starts with its repository chosen.
  validateSearch: (s: Record<string, unknown>): { repo?: string } => ({
    repo: typeof s.repo === 'string' && /^[\w.-]+\/[\w.-]+$/.test(s.repo) ? s.repo : undefined,
  }),
  component: NewTask,
})

function NewTask() {
  const { repo } = Route.useSearch()
  return <Chat key={repo ?? ''} startRepo={repo} />
}
