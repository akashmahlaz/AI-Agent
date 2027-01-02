import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQuery, useSuspenseQuery } from '@tanstack/react-query'
import { Chat } from '@/app/chat'
import { ReviewPanel } from '@/app/review-panel'
import { changesQuery } from '@/app/changes'
import { Close, Fold } from '@/components/icons'
import type { DesignRun } from '@/lib/design'

import { useDesignMode } from '@/app/design/use-design-mode'
import { conversationQuery, type MessagePart } from '@/lib/queries'
import { apiFetch } from '@/lib/api'
import { queryClient } from '@/lib/query'
import { splitDiff } from '@/lib/diff'
import { ThreadBar } from '@/app/delta/bar'
import type { ThreadTab } from '@/app/delta/panel'
import { useFullWidth } from '@/lib/sidebar'

export const Route = createFileRoute('/_app/chat/$id')({
  validateSearch: (s: Record<string, unknown>): { run?: string; design?: string; view?: 'room' } => ({
    run: typeof s.run === 'string' ? s.run : undefined,
    design: typeof s.design === 'string' ? s.design : undefined,
    // Opens the shared thread beside the chat (the link people are sent).
    view: s.view === 'room' ? 'room' : undefined,
  }),
  loader: ({ context, params }) => context.queryClient.ensureQueryData(conversationQuery(params.id)),
  component: TaskPage,
})

// The files panel (and its editor) is a separate chunk, fetched on first open.
const WorkspacePanel = lazy(() => import('@/components/workspace-panel'))
const PreviewPanel = lazy(() => import('@/app/preview/panel').then((m) => ({ default: m.PreviewPanel })))
const preload = () => void import('@/components/workspace-panel')
const ThreadPanel = lazy(() => import('@/app/delta/panel').then((m) => ({ default: m.ThreadPanel })))
// Steps that can change the app's files.
const EDITS = new Set(['write_file', 'edit_file', 'apply_patch', 'create_file', 'exec'])
// Steps that leave the app running.
const SHOWS = new Set(['start_app', 'show_preview'])

/** Each task has its own page state: the canvas of one never shows in another. */
function TaskPage() {
  const { id } = Route.useParams()
  return <Task key={id} id={id} />
}

function Task({ id }: { id: string }) {
  const { run, design: linked, view } = Route.useSearch()
  const navigate = Route.useNavigate()
  // Shown at once from the cache, and always checked: the task may have gone
  // on while another page was open.
  const { data } = useSuspenseQuery({ ...conversationQuery(id), staleTime: 0 })
  const [panel, setPanel] = useState<'review' | 'files' | 'preview' | 'thread' | null>(view === 'room' ? 'thread' : null)
  const [threadTab, setThreadTab] = useState<ThreadTab>('code')
  const [focus, setFocus] = useState<{ path?: string; n: number }>()
  const [compact, setCompact] = useState<{ busy: boolean; error?: string }>({ busy: false })

  // Design mode: the task turns into the canvas; the box stays put.
  const [busy, setBusy] = useState(false)
  const [outbox, setOutbox] = useState<{ prompt: string; design?: DesignRun; n: number }>()
  const [fileOutbox, setFileOutbox] = useState<{ files: File[]; n: number }>()
  const dm = useDesignMode({
    id,
    busy,
    linked,
    asked: data.messages.findLast((m) => m.role === 'user')?.content,
    running: !!run,
    onEnter: (slug) => {
      setPanel(null)
      void navigate({ search: (s) => ({ ...s, design: slug ?? 'new' }), replace: true })
    },
    onLeave: () => void navigate({ search: (s) => ({ ...s, design: undefined }), replace: true }),
    send: (prompt, design) => setOutbox((o) => ({ prompt, design, n: (o?.n ?? 0) + 1 })),
    attach: (files) => setFileOutbox((o) => ({ files, n: (o?.n ?? 0) + 1 })),
  })
  // The agent opened the app: it shows beside the chat, unless the person is
  // looking at something else. `edits` counts the steps that changed files.
  const [edits, setEdits] = useState(0)
  const designing = dm.open
  // Only a call's first event names its tool.
  const calls = useRef(new Map<string, string>())
  const showed = useRef(false)
  const show = () => {
    showed.current = true
    if (window.innerWidth > 1100) setPanel((p) => p ?? 'preview')
  }
  const onEvents = (events: MessagePart[]) => {
    dm.chat.onEvents?.(events)
    for (const e of events) {
      const call = e.data as { toolCallId?: string; toolName?: string } | undefined
      if (!call?.toolCallId) continue
      if (call.toolName) calls.current.set(call.toolCallId, call.toolName)
      const name = calls.current.get(call.toolCallId)
      // `start_app` has nothing to show until it is done.
      const shows = name === 'show_preview' ? e.type === 'tool-call-execute' || e.type === 'tool-call-output-available' : name === 'start_app' && e.type === 'tool-call-output-available'
      if (shows && !designing) {
        void queryClient.invalidateQueries({ queryKey: ['preview', id] })
        show()
      }
      if (e.type === 'tool-call-output-available' && name && EDITS.has(name)) setEdits((n) => n + 1)
    }
  }
  // Steps done before this page joined are saved, and never come as events.
  const last = data.messages.at(-1)
  const opened = busy && last?.role === 'assistant' && last.parts?.some((p) => p.type === 'tool-call-output-available' && SHOWS.has((p as { toolName?: string }).toolName ?? ''))
  useEffect(() => {
    if (opened && !designing && !showed.current) show()
  }, [opened, designing])
  // The panel gets the sidebar's space; the tasks stay in a slim rail.
  useFullWidth(!!panel, 'rail')
  // Design mode takes the whole task: no side panel beside the canvas.
  useEffect(() => {
    if (dm.open) setPanel(null)
  }, [dm.open])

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

  // Remember the last open side panel so Cmd/Ctrl+\ can toggle it back.
  const lastPanel = useRef<'review' | 'files' | 'preview' | 'thread'>('preview')
  useEffect(() => {
    if (panel) lastPanel.current = panel
  }, [panel])

  // Escape closes the open panel before it can stop the running reply.
  // Cmd/Ctrl+\ toggles the active side panel (preview, review, files, or thread).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && panel && !e.defaultPrevented) {
        e.preventDefault()
        setPanel(null)
        return
      }
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key === '\\' && !dm.open) {
        e.preventDefault()
        setPanel((p) => (p ? null : lastPanel.current))
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [panel, dm.open])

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
        open={panel === 'thread'}
        onOpen={(alone) => {
          setThreadTab(alone ? 'people' : 'code')
          setPanel((p) => (p === 'thread' ? null : 'thread'))
        }}
      />
      {dm.open && (
        <button type="button" className="dzmode" onClick={dm.toggle} title="Leave Design mode: the chat gets its full width back">
          <i />
          Design mode
          <Close s={11} />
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
          className="iconbtn spare"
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
        fileOutbox={fileOutbox}
        designs={dm.designs}
        onBusy={setBusy}
        onDesignMode={dm.toggle}
        {...dm.chat}
        onEvents={onEvents}
        panel={{
          open: panel === 'review' || panel === 'files',
          preview: panel === 'preview',
          onPreview: () => setPanel((p) => (p === 'preview' ? null : 'preview')),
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
      {panel === 'preview' && (
        <Suspense fallback={null}>
          <PreviewPanel key={id} id={id} busy={busy} changed={edits} onAsk={(prompt) => setOutbox((o) => ({ prompt, n: (o?.n ?? 0) + 1 }))} onClose={() => setPanel(null)} />
        </Suspense>
      )}
      {panel === 'thread' && (
        <Suspense fallback={null}>
          <ThreadPanel key={id} conversation={data} tab={threadTab} onTab={setThreadTab} onClose={() => setPanel(null)} />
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
