// The main column of the main window: the top bar, then the New task page
// or the task thread with the composer docked under it. Holds the run: it
// starts runs, follows their event stream and stops them.
import { useFullWidth } from '@/lib/sidebar'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { useThrottler } from '@tanstack/react-pacer'
import { preloadMarkdown } from '@/components/markdown'
import { queryClient } from '@/lib/query'
import { useLiveModels } from '@/app/org/use-live-models'
import { baseModel, conversationsQuery, githubQuery, githubReposQuery, meQuery, providersQuery, type ProvidersResponse, type ConversationDetail, type MessagePart } from '@/lib/queries'
import { agentRef, applyParts, contextLines, cancelRun, createRun, emptyStream, followRun, respondRun, uploadFile, type StreamState } from '@/lib/stream'
import { api, ApiError, post } from '@/lib/api'
import { reasoningFor, type ReasoningLevel } from '@/lib/reasoning'
import { Clock } from '@/components/icons'
import { AskContext } from './ask'
import { Composer, type Attachment } from './composer'
import { EmptyState } from './empty-state'
import { ChatList, liveTurns, type AnswerFn, type ChatActions } from './thread'
import { learnAgent, mentionedAgent } from './team'
import { RunStateCard } from './run-state'
import { TopBar, type ChangeCounts } from './top-bar'
import { REPO_RE } from './pickers'
import { arriveNext, takeArrival } from './arrive'
import { shapeOf, Sketching } from './design/sketching'
import { findPr } from './reply'
import { savePref } from '@/lib/prefs'
import type { DesignRun } from '@/lib/design'
import type { DesignMode } from './composer'
import { steer, ThreadDock, submitDrafts } from './delta/dock'
import { SelectionComment } from './delta/comments'
import { useThread } from './delta/use-thread'

export interface ChatProps {
  /** The open task; absent on the New task page. */
  conversation?: ConversationDetail
  /** The repository a new task starts with (owner/name). */
  startRepo?: string
  /** A run to attach to on mount (set right after a new task starts). */
  runId?: string
  /** More controls for the top bar (compaction). */
  extra?: ReactNode
  /** The task's workspace changes, for Review +N −M. */
  counts?: ChangeCounts | null
  /** The side panels: review and files. */
  panel?: { open: boolean; preview: boolean; onPreview: () => void; onReview: (path?: string) => void; onFiles: () => void; onPreload?: () => void }
  /** A message to send from outside the composer (the design canvas). */
  outbox?: { prompt: string; design?: DesignRun; n: number }
  /** The task's designs, for the composer's Design option. */
  designs?: { slug: string; title: string }[]
  /** Whether the agent is working, for the design canvas. */
  onBusy?: (busy: boolean) => void
  /** Every event of the run, as it arrives (the canvas draws from them). */
  onEvents?: (events: MessagePart[]) => void
  /** Files to attach to the next message from outside (a sketch). */
  fileOutbox?: { files: File[]; n: number }
  /** Design mode is open beside the chat: messages go to the designer. */
  designing?: DesignMode
  /** The composer's Design option opens Design mode (in a task). */
  onDesignMode?: () => void
  /** Design mode's canvas: it opens beside the conversation, which narrows
   * into the designer's column with the message box under it. */
  canvas?: ReactNode
  /** Design mode's line above the box (what the designer is doing, ideas,
   * the build bar), given the run's stop and a way to fill the box. */
  designAbove?: (api: { busy: boolean; stop: () => void; seed: (text: string) => void }) => ReactNode
  /** Shown at the end of the conversation (the design being built). */
  afterThread?: ReactNode
  /** Design mode's column beside the canvas: its Chat and Design files
   * tabs, and the files list when that tab is open. */
  designSide?: { tabs: ReactNode; files: ReactNode | null; folded: boolean }
}

interface TeamView {
  state: string
  /** The run going on now, and how far its reply is already saved as messages. */
  run?: { id: string; status: string; startedAt: string; waiting: string | null; savedSeq: number; savedAt: string | null } | null
  question: { id: string; runId: string; agent: string | null; question: string; options: string[]; context: unknown } | null
}

const hasModel = (p: ProvidersResponse) => !!(p.lovecode?.models.some((m) => !m.locked) || p.workspace?.length || p.profiles.some((x) => x.models.length))

const loadLevel = (): ReasoningLevel => {
  try {
    const saved = localStorage.getItem('lc-effort')
    return saved === 'none' || saved === 'high' ? saved : 'auto'
  } catch {
    return 'auto'
  }
}

export function Chat({ conversation, startRepo = '', runId, extra, counts = null, panel, outbox, designs, onBusy, onEvents, fileOutbox, designing, onDesignMode, canvas, designAbove, afterThread, designSide }: ChatProps) {
  const conversationId = conversation?._id
  const stored = useMemo(() => conversation?.messages ?? [], [conversation])
  const navigate = useNavigate()
  const [pending, setPending] = useState<{ prompt: string; design?: DesignRun } | null>(null)
  const [stream, setStream] = useState<StreamState | null>(null)
  // The run this page follows. A run just started is followed from its first
  // event; one found going on (the page was left, reloaded, or another tab
  // started it) from where its reply is saved, so nothing shows twice.
  const [follow, setFollow] = useState<{ id: string; seq: number; at: number } | null>(() =>
    runId && !stored.some((m) => m.runId === runId) ? { id: runId, seq: 0, at: 0 } : null,
  )
  const activeRun = follow?.id ?? null
  const setActiveRun = useCallback((id: string) => setFollow({ id, seq: 0, at: 0 }), [])
  // Runs that ended here: true for good, or when to look at one again that
  // is still waiting in line.
  const ended = useRef(new Map<string, true | number>())
  const [endedAt, setEndedAt] = useState(0)
  // What the live reply draws isn't drawn from the saved messages too.
  const messages = useMemo(
    () => (follow ? stored.filter((m) => m.role === 'user' || m.runId !== follow.id || Date.parse(m.createdAt) <= follow.at) : stored),
    [stored, follow],
  )
  // When the current run started, for "Working 12s". A run joined on load
  // started with the last message the user sent.
  const [runStart, setRunStart] = useState(() => {
    const last = messages.findLast((m) => m.role === 'user')
    return last ? Date.parse(last.createdAt) : Date.now()
  })
  const [error, setError] = useState<string | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  // What was sent last, so Retry asks the same way: a design stays a design.
  const lastSent = useRef<{ prompt: string; design?: DesignRun } | null>(null)
  // Coming from the New task page with Design on: the column slides in.
  const [arriving] = useState(() => !!conversationId && takeArrival())
  // Until there is a model, it asks again: an admin may be adding the first one.
  const { data: providers } = useQuery({ ...providersQuery, refetchInterval: (q) => (q.state.data && !hasModel(q.state.data) ? 15_000 : false) })
  const { data: me } = useQuery(meQuery)
  const models = useMemo(
    () => [
      ...new Set([
        ...(providers?.lovecode?.models ?? []).filter((m) => !m.locked).map((m) => m.id),
        ...(providers?.workspace ?? []).map((m) => m.id),
        ...(providers?.profiles ?? []).flatMap((p) => p.models.map((m) => `${p.provider}/${m}`)),
      ]),
    ],
    [providers],
  )
  const [picked, setModel] = useState('')
  // One that was stopped while this page was open isn't picked any more.
  const model = !providers || models.includes(baseModel(picked)) ? picked : ''
  useLiveModels()
  const [level, setLevel] = useState<ReasoningLevel>(loadLevel)
  // The repository and branches are chosen when a task starts and stay with it.
  const [repos, setRepos] = useState(startRepo ? [startRepo] : [])
  const [base, setBase] = useState('')
  const [workBranch, setWorkBranch] = useState('')
  // Prefer the saved default, but only if its provider is connected.
  const saved = providers?.defaultModel && models.includes(baseModel(providers.defaultModel)) ? providers.defaultModel : models[0]
  // With no credits left the work goes on with a model that takes none.
  const stuck = providers?.lovecode?.models.find((m) => m.id === baseModel(saved ?? ''))?.needsCredits
  const fallback = (stuck && providers?.lovecode?.defaultModel) || saved
  const chosenModel = model || fallback || ''
  // The task's shared thread: only its owner runs the agent from the
  // composer; teammates write to it through the thread.
  const shared = useThread(conversationId)
  const isOwner = !conversationId || !shared.data || shared.data.me.role === 'owner'

  // Tokens arrive far faster than the screen repaints, and every update
  // re-parses the reply's Markdown. Events collect in a buffer and are drawn
  // at most once per ~2 frames: the first one at once, the rest on the
  // trailing edge.
  const buffer = useRef<MessagePart[]>([])
  const tap = useRef(onEvents)
  tap.current = onEvents
  const throttler = useThrottler(
    () => {
      const events = buffer.current
      if (events.length === 0) return
      buffer.current = []
      for (const e of events) {
        const a = agentRef(e.agent)
        if (a) learnAgent(a)
      }
      setStream((s) => applyParts(s ?? emptyStream(), events))
    },
    { wait: 32, leading: true, trailing: true },
  )

  // Back from GitHub after Connect GitHub: refresh the status, report a
  // failure, and drop the marker from the address.
  useEffect(() => {
    const url = new URL(location.href)
    const outcome = url.searchParams.get('github')
    if (!outcome) return
    url.searchParams.delete('github')
    history.replaceState(history.state, '', url.pathname + url.search)
    void queryClient.invalidateQueries({ queryKey: githubQuery.queryKey })
    void queryClient.invalidateQueries({ queryKey: githubReposQuery.queryKey })
    if (outcome !== 'connected') setError("GitHub wasn't connected. Try Connect GitHub again.")
  }, [])

  // Follow the active run's event stream.
  useEffect(() => {
    if (!follow) return
    const run = follow
    const ctrl = new AbortController()
    let over = false
    setStream(emptyStream())
    // Show the task as running in the sidebar (a new task appears there now).
    void queryClient.invalidateQueries({ queryKey: ['runs'] })
    void queryClient.invalidateQueries({ queryKey: conversationsQuery.queryKey })
    followRun(
      run.id,
      (events) => {
        tap.current?.(events)
        buffer.current.push(...events)
        throttler.maybeExecute()
      },
      ctrl.signal,
      run.seq,
    )
      .then((end) => (over = end))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Lost the connection to the run'))
      .finally(async () => {
        if (ctrl.signal.aborted) {
          throttler.cancel()
          buffer.current = []
          return
        }
        throttler.flush()
        ended.current.set(run.id, over || Date.now() + 3000)
        if (conversationId)
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: ['conversation', conversationId] }),
            queryClient.invalidateQueries({ queryKey: ['team', conversationId] }),
          ])
        // The run may have changed files: refresh the panels and the counts.
        if (conversationId)
          void queryClient.invalidateQueries({
            predicate: (q) => ['files', 'changes', 'new-file', 'ship', 'preview'].includes(q.queryKey[0] as string) && q.queryKey[1] === conversationId,
          })
        void queryClient.invalidateQueries({ queryKey: ['runs'] })
        await queryClient.invalidateQueries({ queryKey: conversationsQuery.queryKey })
        setPending(null)
        setStream(null)
        setFollow(null)
        setEndedAt(Date.now())
        // Drop ?run= so a reload doesn't replay a finished run, keeping ?design= intact.
        if (conversationId && runId) {
          void navigate({ to: '/chat/$id', params: { id: conversationId }, search: (s) => ({ ...s, run: undefined }), replace: true })
        }
      })
    return () => ctrl.abort()
  }, [follow, conversationId, runId, navigate, throttler])

  // The task's own state, from the server: the run going on (so a page
  // opened in the middle of one joins it) and a question still waiting.
  const teamQ = useQuery({
    queryKey: ['team', conversationId],
    queryFn: () => api<TeamView>(`/agent/conversations/${conversationId}/team`),
    enabled: !!conversationId,
    staleTime: 0,
    // Not followed yet but going on, or one just ended: the server may carry
    // on with another (after a restart).
    refetchInterval: (q) => (activeRun ? false : q.state.data?.run || q.state.data?.state === 'running' ? 3000 : Date.now() - endedAt < 15_000 ? 2500 : false),
  })
  const going = teamQ.data?.run ?? null
  const seen = going ? ended.current.get(going.id) : undefined
  // Going on by itself, and not one this page saw end a moment ago.
  const joining = !follow && going && !going.waiting && seen !== true ? going : null
  const inLine = !stream && !pending ? going?.waiting : null
  const teamAt = teamQ.dataUpdatedAt
  useEffect(() => {
    if (!joining || (typeof seen === 'number' && Date.now() < seen)) return
    // The steps saved since this page last loaded the task.
    if (conversationId) void queryClient.invalidateQueries({ queryKey: ['conversation', conversationId] })
    setRunStart(Date.parse(joining.startedAt))
    setError(null)
    setFollow({ id: joining.id, seq: joining.savedSeq, at: joining.savedAt ? Date.parse(joining.savedAt) : 0 })
    // `teamAt` looks again after each answer from the server.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [joining?.id, teamAt, conversationId])

  // Files attached to the next message, uploaded as soon as they're picked.
  const [files, setFiles] = useState<Attachment[]>([])
  const uploading = files.some((f) => !f.url && !f.error)

  async function attach(list: FileList | File[]) {
    for (const file of Array.from(list).slice(0, 10)) {
      const key = `${file.name}-${file.size}-${Date.now()}`
      setFiles((f) => [...f, { key, name: file.name, type: file.type }])
      try {
        const up = await uploadFile(file, conversationId)
        setFiles((f) => f.map((x) => (x.key === key ? { ...x, url: up.url, type: up.contentType || x.type } : x)))
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'Upload failed'
        setFiles((f) => f.map((x) => (x.key === key ? { ...x, error: msg } : x)))
      }
    }
  }

  async function send(prompt: string, design?: DesignRun) {
    setError(null)
    setPending({ prompt, design })
    lastSent.current = { prompt, design }
    setRunStart(Date.now())
    const attached = files.filter((f) => f.url)
    try {
      const chosenRepo = conversationId ? undefined : repos[0]
      if (chosenRepo && !REPO_RE.test(chosenRepo)) throw new Error('Pick a repository as owner/name')
      // Teammates' waiting drafts go to the agent with this message.
      if (conversationId) await submitDrafts(conversationId)
      const run = await createRun({
        prompt,
        conversation_id: conversationId,
        model: chosenModel || undefined,
        reasoning_level: chosenModel ? reasoningFor(chosenModel, level) : undefined,
        repo: chosenRepo,
        also_repos: chosenRepo && repos.length > 1 ? repos.slice(1) : undefined,
        branch: chosenRepo ? base || undefined : undefined,
        work_branch: chosenRepo ? workBranch || undefined : undefined,
        channel: 'coding',
        // "@Name …" asks an agent the workspace made, alone.
        agent: conversationId ? mentionedAgent(prompt) : undefined,
        design,
        attachments: attached.length ? attached.map((f) => ({ url: f.url!, mimeType: f.type || undefined, name: f.name })) : undefined,
      })
      setFiles([])
      if (!conversationId) {
        if (design) arriveNext()
        // A design run opens Design mode on the new task.
        await navigate({ to: '/chat/$id', params: { id: run.conversation_id }, search: { run: run.run_id, design: design ? 'new' : undefined } })
        return
      }
      setActiveRun(run.run_id)
    } catch (e) {
      setPending(null)
      // Nothing was sent: the words go back in the box.
      setSeed((s) => ({ text: prompt, n: (s?.n ?? 0) + 1 }))
      setError(e instanceof Error ? e.message : 'Could not start the run')
      // The credits ended: the box moves on to a model that takes none.
      if (e instanceof ApiError && e.code === 'model_limit') void queryClient.invalidateQueries({ queryKey: ['providers'] })
    }
  }

  useEffect(preloadMarkdown, [])
  const busy = !!pending || !!activeRun || !!joining
  const stop = () => {
    const id = activeRun ?? joining?.id
    if (id) void cancelRun(id)
  }
  useEffect(() => onBusy?.(busy), [busy, onBusy])
  // A sketch from the canvas joins the next message.
  const sentFiles = useRef(0)
  useEffect(() => {
    if (!fileOutbox || fileOutbox.n === sentFiles.current) return
    sentFiles.current = fileOutbox.n
    void attach(fileOutbox.files)
    // attach reads the current state when called.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileOutbox])
  // The design canvas asks for a refine or a build.
  const sentOutbox = useRef(0)
  useEffect(() => {
    if (!outbox || outbox.n === sentOutbox.current || busy) return
    sentOutbox.current = outbox.n
    void send(outbox.prompt, outbox.design)
    // send reads the current state when called.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outbox, busy])
  const drawing = !!designing
  const drawingSlug = designing?.slug ?? null
  const actions = useMemo<ChatActions | undefined>(() => {
    if (!conversationId) return undefined
    const lastPrompt = messages.findLast((m) => m.role === 'user')?.content
    // In Design mode the designer goes on, never the coding agent.
    const again = (prompt: string) => {
      const sent = lastSent.current
      if (sent?.prompt === prompt && sent.design) return sent.design
      if (!drawing) return undefined
      return drawingSlug ? ({ action: 'refine', slug: drawingSlug } as const) : ({ action: 'explore', kind: 'flow', options: 1, device: 'auto' } as const)
    }
    return {
      confirm: (id, choice) => {
        void post(`/agent/conversations/${conversationId}/confirm`, { confirmationId: id, choice })
          .then(() => {
            if (choice.toLowerCase() === 'continue') void send('Continue from where you stopped.', again(''))
          })
          .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Could not send your choice'))
      },
      retry: () => lastPrompt && void send(lastPrompt, again(lastPrompt)),
    }
    // send is recreated each render but only reads current state when called.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId, messages, drawing, drawingSlug])
  // Escape stops the running reply, even while typing the next message.
  // A menu or panel that handles Escape first marks the event as used.
  useEffect(() => {
    if (!activeRun) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !e.isComposing && !e.defaultPrevented && void cancelRun(activeRun)
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [activeRun])

  // A new design keeps its canvas on screen until the task opens on it.
  const starting = !conversationId && !!pending?.design
  const empty = messages.length === 0 && (!pending || starting) && !stream

  const pr = useMemo(() => findPr(messages), [messages])
  const live = useMemo(() => {
    if (stream) return liveTurns(stream, busy)
    // Sent, and the run is starting.
    return busy ? liveTurns(emptyStream(), true) : null
  }, [stream, busy])
  const openQuestion = !activeRun && teamQ.data?.question ? { ...teamQ.data.question, context: contextLines(teamQ.data.question.context) } : null
  const answer = useMemo<AnswerFn>(
    () => async (q, a) => {
      await respondRun(q.runId, a, q.id)
      if (conversationId) {
        void queryClient.invalidateQueries({ queryKey: ['team', conversationId] })
        void queryClient.invalidateQueries({ queryKey: ['conversation', conversationId] })
      }
    },
    [conversationId],
  )
  // The message box floats over the thread and grows (a long message, drafts,
  // the build bar): the thread always ends above it.
  const dock = useCallback((el: HTMLDivElement | null) => {
    if (!el) return
    const ro = new ResizeObserver(() => el.parentElement?.style.setProperty('--dock', `${el.offsetHeight}px`))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const [seed, setSeed] = useState<{ text: string; n: number }>()
  // New task page: Design on shows the canvas around the box.
  const [newDesign, setNewDesign] = useState<{ on: boolean; text: string }>({ on: false, text: '' })

  useFullWidth(!!designing || (empty && newDesign.on))

  const composer = (
    <Composer
      busy={busy}
      placeholder={designing ? (designing.slug ? 'Ask the designer for a change' : 'Describe what to design') : empty ? 'Describe a task' : 'Ask for a change'}
      seed={seed}
      models={models}
      model={model}
      chosenModel={chosenModel}
      onModel={setModel}
      level={level}
      onLevel={(l) => {
        setLevel(l)
        try {
          savePref('lc-effort', l)
        } catch {
          /* private mode: the choice lasts for this page only */
        }
      }}
      conversation={conversation}
      repos={repos}
      onRepos={(list) => {
        setRepos(list)
        // The branches are those of the first one.
        if (list[0] === repos[0]) return
        setBase('')
        setWorkBranch('')
      }}
      base={base}
      workBranch={workBranch}
      onBranch={(b, created) => {
        if (created) setWorkBranch(b)
        else {
          setBase(b)
          setWorkBranch('')
        }
      }}
      files={files}
      uploading={uploading}
      onAttach={attach}
      onRemoveFile={(key) => setFiles((f) => f.filter((x) => x.key !== key))}
      onSend={(p, d) => void send(p, d)}
      onStop={stop}
      onSteer={
        conversationId && activeRun
          ? (text) =>
              steer(conversationId, text).catch((e: unknown) => {
                setError(e instanceof Error ? e.message : 'Could not send')
                throw e
              })
          : undefined
      }
      designs={designs}
      designing={designing}
      onDesignMode={onDesignMode}
      onDesignChange={conversationId ? undefined : (on, text) => setNewDesign({ on, text })}
    />
  )

  // The same function every time, or every turn in the thread draws again.
  const sendNow = useRef(send)
  sendNow.current = send
  const ask = useCallback((prompt: string) => void sendNow.current(prompt), [])

  return (
    <div className={designing && !empty ? `col designing${designSide?.folded ? ' folded' : ''}${arriving ? ' arriving' : ''}` : empty && newDesign.on ? 'col newdesign' : 'col'}>
      <TopBar
        extra={extra}
        task={
          conversation && !empty
            ? {
                conversation,
                busy,
                runStart,
                pr,
                counts,
                panelOpen: !!panel?.open,
                previewOpen: !!panel?.preview,
                onPreview: () => panel?.onPreview(),
                onReview: () => panel?.onReview(),
                onFiles: () => panel?.onFiles(),
                onPreload: panel?.onPreload,
                onAsk: (prompt) => void send(prompt),
              }
            : null
        }
      />
      {empty && newDesign.on && <NewCanvas text={pending?.prompt ?? newDesign.text} busy={starting} />}
      {empty ? (
        <EmptyState
          composer={composer}
          noModels={!!providers && models.length === 0}
          admin={me?.role === 'admin'}
          needsPlan={!!providers?.lovecode?.models.length}
          error={error}
          onIdea={(text) => setSeed((s) => ({ text, n: (s?.n ?? 0) + 1 }))}
        />
      ) : (
        <>
          {designing && canvas && <div className="dsbay">{canvas}</div>}
          {designing && designSide?.tabs}
          {designing && designSide?.files}
          <div ref={scroller} className={designing && designSide?.files ? 'scroll away' : 'scroll'}>
            <div className="said">
            <AskContext value={busy ? null : ask}>
            <ChatList
              scroller={scroller}
              conversationId={conversationId}
              messages={messages}
              pending={pending && messages.findLast((m) => m.role === 'user')?.content !== pending.prompt ? pending.prompt : null}
              live={live}
              busy={busy}
              error={error}
              actions={busy ? undefined : actions}
              onAnswer={answer}
              question={openQuestion}
              onReview={conversation?.repo ? panel?.onReview : undefined}
            />
            </AskContext>
            <div className="after">
              {inLine && <p className="in-line" role="status"><Clock s={14} />{inLine}</p>}
              {conversationId && <RunStateCard conversationId={conversationId} busy={busy} wait={stream?.wait} onRun={setActiveRun} />}
              {afterThread}
            </div>
            </div>
            {conversationId && <SelectionComment id={conversationId} scroller={scroller} />}
          </div>
          <div className="dock" ref={dock}>
            {designing &&
              designAbove?.({
                busy,
                stop,
                seed: (text) => setSeed((x) => ({ text, n: (x?.n ?? 0) + 1 })),
              })}
            {conversationId && <ThreadDock id={conversationId} busy={busy || !!shared.data?.running} />}
            {isOwner && composer}
            <p className={designing ? 'hint hidden' : 'hint'}>
              Agents work in a private cloud workspace for each task. Nothing reaches your repository until you push or open a pull request.
            </p>
          </div>
        </>
      )}
    </div>
  )
}

/** The canvas the New task page shows with Design on: one frame waiting,
 * shaped like what you describe. The real canvas opens with the task. */
function NewCanvas({ text, busy }: { text: string; busy: boolean }) {
  const shape = shapeOf(text)
  return (
    <div className="dsbay" aria-hidden>
      <div className="dz">
        <div className="dz-wait">
          {busy ? (
            <Sketching shape={shape} label="Starting" />
          ) : (
            <div className={`dz-frame0 ${shape}${text.trim() ? ' typing' : ''}`}>
              <i />
              <span>{shape === 'phone' ? '390 × 844' : shape === 'poster' ? '1080 × 1440' : '1440 × 900'}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
