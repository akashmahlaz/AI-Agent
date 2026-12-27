import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQuery, useSuspenseQuery } from '@tanstack/react-query'
import { Chat } from '@/app/chat'
import { ReviewPanel, changesQuery } from '@/app/review-panel'
import { Fold, Palette } from '@/components/icons'
import { designsQuery, type DesignRun } from '@/lib/design'
import { conversationQuery } from '@/lib/queries'
import { apiFetch } from '@/lib/api'
import { queryClient } from '@/lib/query'
import { splitDiff } from '@/lib/diff'
import { ThreadBar } from '@/app/delta/people'

export const Route = createFileRoute('/_app/chat/$id')({
  validateSearch: (s: Record<string, unknown>): { run?: string; design?: string; view?: 'room' } => ({
    run: typeof s.run === 'string' ? s.run : undefined,
    design: typeof s.design === 'string' ? s.design : undefined,
    // The shared thread room (people, the file live, replay).
    view: s.view === 'room' ? 'room' : undefined,
  }),
  loader: ({ context, params }) => context.queryClient.ensureQueryData(conversationQuery(params.id)),
  component: TaskPage,
})

// The files panel (and its editor) is a separate chunk, fetched on first open.
const WorkspacePanel = lazy(() => import('@/components/workspace-panel'))
const preload = () => void import('@/components/workspace-panel')
// The shared thread room is its own chunk.
const Room = lazy(() => import('@/app/delta/room').then((m) => ({ default: m.Room })))
// The design canvas is its own chunk too.
const DesignStudio = lazy(() => import('@/app/design/studio'))

function TaskPage() {
  const { id } = Route.useParams()
  const { run, design: linked, view } = Route.useSearch()
  const navigate = Route.useNavigate()
  const { data } = useSuspenseQuery(conversationQuery(id))
  const [panel, setPanel] = useState<'review' | 'files' | null>(null)
  const [focus, setFocus] = useState<{ path?: string; n: number }>()
  const [compact, setCompact] = useState<{ busy: boolean; error?: string }>({ busy: false })

  // Design mode: the canvas (undefined: closed; null: the newest design).
  const [studio, setStudio] = useState<string | null | undefined>(linked)
  const [busy, setBusy] = useState(false)
  const [outbox, setOutbox] = useState<{ prompt: string; design?: DesignRun; n: number }>()
  const { data: designData } = useQuery(designsQuery(id, busy && studio === undefined))
  const designs = useMemo(() => (designData?.designs ?? []).map((d) => ({ slug: d.slug, title: d.title })), [designData])
  // Open the canvas when the designer draws a new design or redraws one.
  const seen = useRef<Map<string, number> | null>(null)
  useEffect(() => {
    if (!designData) return
    const now = new Map(designData.designs.map((d) => [d.slug, d.versionBy === 'agent' ? d.version : -1]))
    const before = seen.current
    seen.current = now
    if (!before || studio !== undefined) return
    const fresh = designData.designs.find((d) => !before.has(d.slug) || (d.versionBy === 'agent' && (before.get(d.slug) ?? -1) < d.version))
    if (fresh) setStudio(fresh.slug)
  }, [designData, studio])
  // A run just ended: look for the designer's work.
  useEffect(() => {
    if (!busy) void queryClient.invalidateQueries({ queryKey: ['designs', id] })
  }, [busy, id])

  // What the agent changed in the task's copy of the repo, as Review +A −D.
  // The review panel reads the same query, so opening it is instant.
  const { data: changes } = useQuery(changesQuery(id, !!data.repo))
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

  // Escape closes the open panel before it can stop the running reply.
  useEffect(() => {
    if (!panel) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      setPanel(null)
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [panel])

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

  const extra = (
    <>
      <ThreadBar
        id={id}
        onRoom={() => void navigate({ search: (s) => ({ ...s, view: 'room' }) })}
        onFollow={(path) => {
          setFocus((f) => ({ path, n: (f?.n ?? 0) + 1 }))
          setPanel('review')
        }}
      />
      {designs.length > 0 && (
        <button type="button" className="iconbtn" aria-label="Open the design canvas" title="Design canvas" onClick={() => setStudio(null)}>
          <Palette />
        </button>
      )}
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
    </>
  )

  if (view === 'room') {
    return (
      <div className="page">
        <Suspense fallback={null}>
          <Room key={id} conversation={data} onBack={() => void navigate({ search: (s) => ({ ...s, view: undefined }) })} />
        </Suspense>
      </div>
    )
  }

  // Keyed by id so switching tasks resets the composer and stream state.
  return (
    <div className="page">
      <Chat
        key={id}
        conversation={data}
        runId={run}
        extra={extra}
        counts={counts}
        outbox={outbox}
        designs={designs}
        onBusy={setBusy}
        panel={{
          open: !!panel,
          onReview: (path?: string) => {
            if (path) {
              setFocus((f) => ({ path, n: (f?.n ?? 0) + 1 }))
              setPanel('review')
            } else setPanel((p) => (p === 'review' ? null : 'review'))
          },
          onFiles: () => setPanel((p) => (p === 'files' ? null : 'files')),
          onPreload: preload,
        }}
      />
      {data.repo && (
        <ReviewPanel
          key={id}
          conversationId={id}
          open={panel === 'review'}
          focus={focus}
          messages={data.messages}
          onClose={() => setPanel(null)}
          onFiles={() => {
            preload()
            setPanel('files')
          }}
        />
      )}
      {studio !== undefined && (
        <Suspense fallback={null}>
          <DesignStudio
            key={id}
            conversationId={id}
            slug={studio}
            busy={busy}
            onSlug={setStudio}
            onClose={() => setStudio(undefined)}
            onRun={(prompt, design) => setOutbox((o) => ({ prompt, design, n: (o?.n ?? 0) + 1 }))}
          />
        </Suspense>
      )}
      {panel === 'files' && (
        <Suspense fallback={null}>
          <WorkspacePanel key={id} conversationId={id} initialTab={counts ? 'changes' : 'files'} onClose={() => setPanel(null)} />
        </Suspense>
      )}
    </div>
  )
}
