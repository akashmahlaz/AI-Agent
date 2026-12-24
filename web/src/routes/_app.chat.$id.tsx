import { lazy, Suspense, useMemo, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQuery, useSuspenseQuery } from '@tanstack/react-query'
import { Chat } from '@/components/chat'
import { Doc, Fold } from '@/components/icons'
import { conversationQuery } from '@/lib/queries'
import { api, apiFetch } from '@/lib/api'
import { queryClient } from '@/lib/query'
import { splitDiff } from '@/lib/diff'

export const Route = createFileRoute('/_app/chat/$id')({
  validateSearch: (s: Record<string, unknown>): { run?: string } => ({
    run: typeof s.run === 'string' ? s.run : undefined,
  }),
  loader: ({ context, params }) => context.queryClient.ensureQueryData(conversationQuery(params.id)),
  component: ConversationPage,
})

// The files panel (and its editor) is a separate chunk, fetched on first open.
const WorkspacePanel = lazy(() => import('@/components/workspace-panel'))
const preload = () => void import('@/components/workspace-panel')

function ConversationPage() {
  const { id } = Route.useParams()
  const { run } = Route.useSearch()
  const { data } = useSuspenseQuery(conversationQuery(id))
  const [panel, setPanel] = useState<'files' | 'changes' | null>(null)
  const [compact, setCompact] = useState<{ busy: boolean; error?: string }>({ busy: false })

  // What the agent changed in this chat's copy of the repo, as Review +A −D.
  // Same query as the panel's Changes tab, so opening it is instant.
  const { data: changes } = useQuery({
    queryKey: ['changes', id],
    queryFn: () => api<{ repo: boolean; diff: string; untracked: string[] }>(`/agent/conversations/${id}/changes`),
    enabled: !!data.repo,
  })
  const counts = useMemo(() => {
    if (!changes?.repo) return null
    const files = splitDiff(changes.diff)
    if (files.length + changes.untracked.length === 0) return null
    return {
      added: files.reduce((s, f) => s + f.added, 0),
      removed: files.reduce((s, f) => s + f.removed, 0),
      created: changes.untracked.length,
    }
  }, [changes])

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

  const toolbar = (
    <>
      {compact.error && (
        <span className="toperr" role="alert">
          {compact.error}
        </span>
      )}
      {data.messages.length > 12 && (
        <button
          type="button"
          className="iconbtn"
          aria-label="Compact chat"
          title="Summarize earlier messages to keep the agent fast"
          disabled={compact.busy}
          onClick={() => void runCompact()}
        >
          {compact.busy ? <span className="spin" /> : <Fold />}
        </button>
      )}
      <button
        type="button"
        className="review"
        aria-pressed={!!panel}
        aria-label={counts ? 'Review changes' : 'Files'}
        onMouseEnter={preload}
        onFocus={preload}
        onClick={() => setPanel((p) => (p ? null : counts ? 'changes' : 'files'))}
      >
        {counts ? (
          <>
            <span className="lbl">Review</span>
            {counts.added + counts.removed === 0 ? (
              <span className="a">{counts.created} new</span>
            ) : (
              <>
                <span className="a">+{counts.added}</span>
                <span className="d">−{counts.removed}</span>
              </>
            )}
          </>
        ) : (
          <>
            <Doc />
            <span className="lbl">Files</span>
          </>
        )}
      </button>
    </>
  )

  // Keyed by id so switching chats resets the composer and stream state.
  return (
    <div className="page">
      <Chat
        key={id}
        conversation={data}
        runId={run}
        toolbar={toolbar}
        onReview={data.repo ? () => setPanel('changes') : undefined}
      />
      {panel && (
        <Suspense fallback={null}>
          <WorkspacePanel key={`${id}-${panel}`} conversationId={id} initialTab={panel} onClose={() => setPanel(null)} />
        </Suspense>
      )}
    </div>
  )
}
