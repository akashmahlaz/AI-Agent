import { lazy, Suspense, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useSuspenseQuery } from '@tanstack/react-query'
import { FolderTree, FoldVertical, LoaderCircle } from 'lucide-react'
import { Chat } from '@/components/chat'
import { Button } from '@/components/ui/button'
import { conversationQuery } from '@/lib/queries'
import { apiFetch } from '@/lib/api'
import { queryClient } from '@/lib/query'

export const Route = createFileRoute('/_app/chat/$id')({
  validateSearch: (s: Record<string, unknown>): { run?: string } => ({
    run: typeof s.run === 'string' ? s.run : undefined,
  }),
  loader: ({ context, params }) => context.queryClient.ensureQueryData(conversationQuery(params.id)),
  component: ConversationPage,
})

// The files panel (and its editor) is a separate chunk, fetched on first open.
const WorkspacePanel = lazy(() => import('@/components/workspace-panel'))

function ConversationPage() {
  const { id } = Route.useParams()
  const { run } = Route.useSearch()
  const { data } = useSuspenseQuery(conversationQuery(id))
  const [files, setFiles] = useState(false)
  const [compact, setCompact] = useState<{ busy: boolean; error?: string }>({ busy: false })

  // Replaces all but the last 8 messages with a summary. The server streams
  // progress; only the end result matters here.
  async function runCompact() {
    setCompact({ busy: true })
    try {
      const res = await apiFetch(`/agent/conversations/${id}/compact?mode=llm`, { method: 'POST' })
      const body = await res.text()
      if (!res.ok) throw new Error(JSON.parse(body || '{}').message ?? 'Could not compact')
      const failed = /"type":"stream-error","data":\{"message":"([^"]*)/.exec(body)
      if (failed) throw new Error(failed[1])
      await queryClient.invalidateQueries({ queryKey: ['conversation', id] })
      setCompact({ busy: false })
    } catch (e) {
      setCompact({ busy: false, error: e instanceof Error ? e.message : 'Could not compact' })
    }
  }
  // Keyed by id so switching chats resets the composer and stream state.
  return (
    <div className="flex min-h-0 flex-1">
      <div className={files ? 'hidden min-w-0 flex-1 flex-col md:flex' : 'flex min-w-0 flex-1 flex-col'}>
        <Chat key={id} conversationId={id} messages={data.messages} runId={run} repo={data.repo ?? undefined} />
      </div>
      {files ? (
        <Suspense fallback={null}>
          <WorkspacePanel key={id} conversationId={id} onClose={() => setFiles(false)} />
        </Suspense>
      ) : (
        <div className="absolute right-2 top-2 z-10 flex items-center gap-1">
          {compact.error && <span className="max-w-60 truncate text-xs text-destructive">{compact.error}</span>}
          {data.messages.length > 12 && (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Compact chat"
              title="Summarize earlier messages to keep the agent fast"
              disabled={compact.busy}
              onClick={() => void runCompact()}
            >
              {compact.busy ? <LoaderCircle className="animate-spin" /> : <FoldVertical />}
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Show files"
            title="Files"
            onMouseEnter={() => void import('@/components/workspace-panel')}
            onClick={() => setFiles(true)}
          >
            <FolderTree />
          </Button>
        </div>
      )}
    </div>
  )
}
