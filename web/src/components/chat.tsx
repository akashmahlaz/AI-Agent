import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { useThrottler } from '@tanstack/react-pacer'
import { useVirtualizer } from '@tanstack/react-virtual'
import { Markdown, preloadMarkdown } from '@/components/markdown'
import { queryClient } from '@/lib/query'
import {
  conversationsQuery,
  githubBranchesQuery,
  githubQuery,
  githubReposQuery,
  providersQuery,
  type ConversationDetail,
  type Message,
  type MessagePart,
} from '@/lib/queries'
import { applyParts, cancelRun, createRun, emptyStream, followRun, uploadFile, type Block, type StreamState } from '@/lib/stream'
import { post } from '@/lib/api'
import { connectGitHub } from '@/lib/github'
import { modelSupportsReasoning, reasoningFor, type ReasoningLevel } from '@/lib/reasoning'
import { useSidebar } from '@/lib/sidebar'
import { patchFiles } from '@/lib/diff'
import { ago, duration } from '@/lib/time'
import { NAME } from '@/lib/brand'
import * as Ic from '@/components/icons'
import './chat.css'

interface Props {
  /** The open chat; absent on the New task page. */
  conversation?: ConversationDetail
  /** A run to attach to on mount (set right after a new chat starts). */
  runId?: string
  /** Buttons for the right of the top bar (files, compact). */
  toolbar?: ReactNode
  /** Opens the files panel on its Changes tab. */
  onReview?: () => void
}

const REPO_RE = /^[\w.-]+\/[\w.-]+$/
const BRANCH_RE = /^(?!-)(?!.*\.\.)[\w./-]+$/
const EFFORT: Record<ReasoningLevel, string> = { none: 'Fast', auto: 'Medium effort', high: 'High effort' }
const IDEAS = ['Fix a failing test', 'Add tests for a module', 'Find slow database queries', 'Explain how this repo works']

export function Chat({ conversation, runId, toolbar, onReview }: Props) {
  const conversationId = conversation?._id
  const messages = useMemo(() => conversation?.messages ?? [], [conversation])
  const navigate = useNavigate()
  const sidebar = useSidebar()
  const [pending, setPending] = useState<{ prompt: string } | null>(null)
  const [stream, setStream] = useState<StreamState | null>(null)
  const [activeRun, setActiveRun] = useState<string | null>(runId ?? null)
  // When the current run started, for "Working 12s". A run joined on load
  // started with the last message the user sent.
  const [runStart, setRunStart] = useState(() => {
    const last = messages.findLast((m) => m.role === 'user')
    return last ? Date.parse(last.createdAt) : Date.now()
  })
  const [error, setError] = useState<string | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const { data: providers } = useQuery(providersQuery)
  const models = useMemo(
    () => (providers?.profiles ?? []).flatMap((p) => p.models.map((m) => `${p.provider}/${m}`)),
    [providers],
  )
  const [model, setModel] = useState<string>('')
  const [level, setLevel] = useState<ReasoningLevel>(() => {
    const saved = localStorage.getItem('lc-effort')
    return saved === 'none' || saved === 'high' ? saved : 'auto'
  })
  // The repo and branches are chosen when a chat starts and stay with it.
  const [newRepo, setNewRepo] = useState('')
  const [base, setBase] = useState('')
  const [workBranch, setWorkBranch] = useState('')
  // Prefer the saved default, but only if its provider is connected.
  const fallback = providers?.defaultModel && models.includes(providers.defaultModel) ? providers.defaultModel : models[0]
  const chosenModel = model || fallback || ''

  // Tokens arrive far faster than the screen repaints, and every update
  // re-parses the reply's Markdown. Events collect in a buffer and are drawn
  // at most once per ~2 frames: the first one at once (no added latency),
  // the rest on the trailing edge.
  const buffer = useRef<MessagePart[]>([])
  const throttler = useThrottler(
    () => {
      const events = buffer.current
      if (events.length === 0) return
      buffer.current = []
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
    if (!activeRun) return
    const ctrl = new AbortController()
    setStream(emptyStream())
    // Show the chat as running in the sidebar (a new chat appears there now).
    void queryClient.invalidateQueries({ queryKey: ['runs'] })
    void queryClient.invalidateQueries({ queryKey: conversationsQuery.queryKey })
    followRun(
      activeRun,
      (events) => {
        buffer.current.push(...events)
        throttler.maybeExecute()
      },
      ctrl.signal,
    )
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Lost the connection to the run'))
      .finally(async () => {
        if (ctrl.signal.aborted) {
          throttler.cancel()
          buffer.current = []
          return
        }
        throttler.flush()
        if (conversationId) await queryClient.invalidateQueries({ queryKey: ['conversation', conversationId] })
        // The run may have changed files: refresh the files panel and counts.
        if (conversationId)
          void queryClient.invalidateQueries({
            predicate: (q) => ['files', 'changes'].includes(q.queryKey[0] as string) && q.queryKey[1] === conversationId,
          })
        void queryClient.invalidateQueries({ queryKey: ['runs'] })
        await queryClient.invalidateQueries({ queryKey: conversationsQuery.queryKey })
        setPending(null)
        setStream(null)
        setActiveRun(null)
        // Drop ?run= so a reload doesn't replay a finished run.
        if (conversationId && runId) {
          void navigate({ to: '/chat/$id', params: { id: conversationId }, search: { run: undefined }, replace: true })
        }
      })
    return () => ctrl.abort()
  }, [activeRun, conversationId, runId, navigate, throttler])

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

  async function send(prompt: string) {
    setError(null)
    setPending({ prompt })
    setRunStart(Date.now())
    const attached = files.filter((f) => f.url)
    try {
      const chosenRepo = conversationId ? undefined : newRepo.trim() || undefined
      if (chosenRepo && !REPO_RE.test(chosenRepo)) throw new Error('Pick a repository as owner/name')
      const run = await createRun({
        prompt,
        conversation_id: conversationId,
        model: chosenModel || undefined,
        reasoning_level: chosenModel ? reasoningFor(chosenModel, level) : undefined,
        repo: chosenRepo,
        branch: chosenRepo ? base || undefined : undefined,
        work_branch: chosenRepo ? workBranch || undefined : undefined,
        channel: 'coding',
        attachments: attached.length
          ? attached.map((f) => ({ url: f.url!, mimeType: f.type || undefined, name: f.name }))
          : undefined,
      })
      setFiles([])
      if (!conversationId) {
        await navigate({ to: '/chat/$id', params: { id: run.conversation_id }, search: { run: run.run_id } })
        return
      }
      setActiveRun(run.run_id)
    } catch (e) {
      setPending(null)
      setError(e instanceof Error ? e.message : 'Could not start the run')
    }
  }

  useEffect(preloadMarkdown, [])
  const busy = !!pending || !!activeRun
  const actions = useMemo<ChatActions | undefined>(() => {
    if (!conversationId) return undefined
    const lastPrompt = messages.findLast((m) => m.role === 'user')?.content
    return {
      confirm: (id, choice) => {
        void post(`/agent/conversations/${conversationId}/confirm`, { confirmationId: id, choice })
          .then(() => {
            if (choice.toLowerCase() === 'continue') void send('Continue from where you stopped.')
          })
          .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Could not send your choice'))
      },
      retry: () => lastPrompt && void send(lastPrompt),
    }
    // send is recreated each render but only reads current state when called.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId, messages])
  // Escape stops the running reply, even while typing the next message.
  // A menu that handles Escape first marks the event as used.
  useEffect(() => {
    if (!activeRun) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !e.isComposing && !e.defaultPrevented && void cancelRun(activeRun)
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [activeRun])
  const empty = messages.length === 0 && !pending && !stream
  const pr = useMemo(() => findPr(messages), [messages])
  const [seed, setSeed] = useState<{ text: string; n: number }>()

  const composer = (
    <Composer
      busy={busy}
      placeholder={empty ? 'Describe a task' : 'Ask for a change'}
      seed={seed}
      models={models}
      model={model}
      chosenModel={chosenModel}
      onModel={setModel}
      level={level}
      onLevel={(l) => {
        setLevel(l)
        localStorage.setItem('lc-effort', l)
      }}
      conversation={conversation}
      newRepo={newRepo}
      onNewRepo={(r) => {
        setNewRepo(r)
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
      onSend={send}
      onStop={() => activeRun && void cancelRun(activeRun)}
    />
  )

  return (
    <div className="col">
      <div className="top">
        <button type="button" className="iconbtn menu" aria-label="Open sidebar" onClick={sidebar.show}>
          <Ic.Menu />
        </button>
        <div className="title">
          <b>{conversation && !empty ? conversation.title : 'New task'}</b>
          {conversation && !empty && <SubLine conversation={conversation} busy={busy} runStart={runStart} pr={pr} />}
        </div>
        {toolbar}
        {pr && (
          <a className="pr" href={pr.url} target="_blank" rel="noopener noreferrer">
            <Ic.PrIcon />
            View pull request
          </a>
        )}
      </div>
      {empty ? (
        <section className="empty" aria-label="New task">
          <h1>What should we build today?</h1>
          <p className="lead">
            {providers && models.length === 0 ? (
              <>
                <Link to="/settings">Connect a model provider</Link> to start.
              </>
            ) : (
              <>Describe the work. {NAME} reads your code, makes the change, and opens a pull request for your review.</>
            )}
          </p>
          {composer}
          <div className="ideas">
            {IDEAS.map((t) => (
              <button key={t} type="button" onClick={() => setSeed((s) => ({ text: t, n: (s?.n ?? 0) + 1 }))}>
                {t}
              </button>
            ))}
          </div>
          {error && <ErrorLine text={error} />}
        </section>
      ) : (
        <>
          <div ref={scroller} className="scroll">
            <ChatList
              scroller={scroller}
              conversationId={conversationId}
              messages={messages}
              pending={
                pending && !messages.some((m) => m.role === 'user' && m.content === pending.prompt) ? pending.prompt : null
              }
              stream={stream}
              busy={busy}
              error={error}
              actions={busy ? undefined : actions}
              onReview={onReview}
            />
          </div>
          <div className="dock">
            {composer}
            <p className="hint">Each task runs in its own private cloud workspace. Nothing reaches your repository until a pull request is opened.</p>
          </div>
        </>
      )}
    </div>
  )
}

/** "kirana-app · lc/upi-checkout · Working 12s" under the title. */
function SubLine({ conversation, busy, runStart, pr }: { conversation: ConversationDetail; busy: boolean; runStart: number; pr: PrInfo | null }) {
  const branch = conversation.workBranch || conversation.branch
  const parts: ReactNode[] = []
  if (conversation.repo) parts.push(<span key="r" title={conversation.repo}>{conversation.repo.split('/')[1]}</span>)
  if (branch) parts.push(<span key="b" className="mono br">{branch}</span>)
  const updated = ago(conversation.updatedAt)
  parts.push(
    <span key="s" className="live">
      {busy ? (
        <>
          Working <Elapsed since={runStart} />
        </>
      ) : pr ? (
        pr.number !== undefined ? `Pull request #${pr.number}` : 'Pull request open'
      ) : updated === 'now' ? (
        'Updated just now'
      ) : (
        `Updated ${/\d$/.test(updated) ? updated : updated + ' ago'}`
      )}
    </span>,
  )
  // The dot before the branch hides with the branch on phones.
  return (
    <small>
      {parts.flatMap((p, i) =>
        i === 0 ? [p] : [<span key={`s${i}`} className={branch && i === parts.length - 2 ? 'sep2' : undefined}>·</span>, p],
      )}
    </small>
  )
}

/** Time since `since`, ticking once a second. */
function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  return <>{duration(Math.max(0, now - since))}</>
}

type Row =
  | { key: string; kind: 'message'; message: Message; who: boolean; last: boolean }
  | { key: string; kind: 'pending'; text: string }
  | { key: string; kind: 'live'; state: StreamState; who: boolean }
  | { key: string; kind: 'edits'; edits: Edit[] }
  | { key: string; kind: 'worked'; ms: number }
  | { key: string; kind: 'error'; text: string }

interface Edit {
  path: string
  added?: number
  removed?: number
}

// Parsed parts per stored message, shared by the rows and the message view.
const parsedCache = new WeakMap<Message, StreamState>()
function parsed(m: Message): StreamState {
  let s = parsedCache.get(m)
  if (!s) parsedCache.set(m, (s = applyParts(emptyStream(), m.parts ?? [])))
  return s
}
const isReply = (m: Message) => m.role !== 'user' && m.role !== 'system'

/** The files a turn's edit tools changed, from the tools' own inputs. */
function editsOf(replies: Message[]): Edit[] {
  const byPath = new Map<string, Edit>()
  for (const m of replies)
    for (const b of parsed(m).blocks) {
      if (b.kind !== 'tool' || b.state !== 'done') continue
      const a = argsOf(b)
      if (b.name === 'apply_patch' && typeof a.diff === 'string') {
        for (const f of patchFiles(a.diff)) {
          const e = byPath.get(f.path)
          if (!e) byPath.set(f.path, { ...f })
          else if (e.added !== undefined) {
            e.added += f.added
            e.removed = (e.removed ?? 0) + f.removed
          }
        }
      } else if (b.name === 'write_file' && typeof a.path === 'string') {
        byPath.set(a.path, { path: a.path })
      }
    }
  return [...byPath.values()]
}

// Only the messages on screen are in the DOM, so a 500-message chat costs
// about as much memory and layout work as a short one. End anchoring keeps
// the view pinned to the bottom while a reply streams, unless the user has
// scrolled up to read.
function ChatList(props: {
  scroller: React.RefObject<HTMLDivElement | null>
  conversationId?: string
  messages: Message[]
  pending: string | null
  stream: StreamState | null
  busy: boolean
  error: string | null
  /** Set when the last reply can be acted on (nothing is running). */
  actions?: ChatActions
  onReview?: () => void
}) {
  const { scroller, conversationId, messages, pending, stream, busy, error, actions, onReview } = props
  const rows = useMemo(() => {
    const r: Row[] = []
    // A turn is a user message and the replies that follow it. Each turn
    // ends with the files it edited and how long it took.
    let userAt: number | null = null
    let replies: Message[] = []
    const close = (endKey: string, live: boolean) => {
      if (replies.length && !live) {
        const edits = editsOf(replies)
        if (edits.length) r.push({ key: `e-${endKey}`, kind: 'edits', edits })
        const ms = userAt === null ? 0 : Date.parse(replies[replies.length - 1]!.createdAt) - userAt
        if (ms >= 1000) r.push({ key: `w-${endKey}`, kind: 'worked', ms })
      }
      replies = []
    }
    messages.forEach((m, i) => {
      if (m.role === 'user') {
        close(m._id, false)
        userAt = Date.parse(m.createdAt)
      }
      const reply = isReply(m)
      const prev = messages[i - 1]
      r.push({ key: m._id, kind: 'message', message: m, who: reply && !(prev && isReply(prev)), last: false })
      if (reply) replies.push(m)
    })
    close('end', busy)
    const lastReply = r.findLastIndex((x) => x.kind === 'message' && isReply(x.message))
    if (lastReply >= 0) (r[lastReply] as Extract<Row, { kind: 'message' }>).last = true
    if (pending) r.push({ key: 'pending', kind: 'pending', text: pending })
    const tail = messages[messages.length - 1]
    if (stream) r.push({ key: 'live', kind: 'live', state: stream, who: !!pending || !tail || !isReply(tail) })
    if (error) r.push({ key: 'error', kind: 'error', text: error })
    return r
  }, [messages, pending, stream, busy, error])

  const narrow = typeof window !== 'undefined' && window.innerWidth <= 820
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => 120,
    getItemKey: (index) => rows[index]!.key,
    paddingStart: narrow ? 20 : 28,
    // Room under the last message for the composer that floats over it.
    paddingEnd: 200,
    scrollPaddingEnd: 178,
    anchorTo: 'end',
    followOnAppend: true,
    scrollEndThreshold: 80,
    overscan: 6,
  })

  // Open each conversation at its latest message.
  const opened = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (rows.length === 0 || opened.current === conversationId) return
    opened.current = conversationId
    virtualizer.scrollToIndex(rows.length - 1, { align: 'end' })
  }, [conversationId, rows.length, virtualizer])

  // Stay at the bottom while rows arrive, are measured and a reply grows,
  // unless the user scrolled up. A click inside (opening a tool row, say)
  // stops following until the view is scrolled back down; sending a
  // message always comes back down.
  const stick = useRef(true)
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const onScroll = () => (stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120)
    const onDown = () => (stick.current = false)
    el.addEventListener('scroll', onScroll, { passive: true })
    el.addEventListener('pointerdown', onDown)
    return () => {
      el.removeEventListener('scroll', onScroll)
      el.removeEventListener('pointerdown', onDown)
    }
  }, [scroller])
  useEffect(() => {
    if (pending) stick.current = true
  }, [pending])
  const total = virtualizer.getTotalSize()
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [scroller, rows.length, total])

  return (
    <div className="thread">
      <div className="rows" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map((item) => {
          const row = rows[item.index]!
          return (
            <div
              key={item.key}
              ref={virtualizer.measureElement}
              data-index={item.index}
              className="row"
              style={{ transform: `translateY(${item.start}px)` }}
            >
              {row.kind === 'message' ? (
                <StoredMessage message={row.message} who={row.who} actions={row.last ? actions : undefined} />
              ) : row.kind === 'pending' ? (
                <div className="u">{row.text}</div>
              ) : row.kind === 'live' ? (
                <Turn who={row.who}>
                  <Blocks state={row.state} live />
                </Turn>
              ) : row.kind === 'edits' ? (
                <Edits edits={row.edits} onReview={onReview} />
              ) : row.kind === 'worked' ? (
                <div className="worked">Worked for {duration(row.ms)}</div>
              ) : (
                <ErrorLine text={row.text} />
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

interface Attachment {
  key: string
  name: string
  type: string
  url?: string
  error?: string
}

export interface ChatActions {
  confirm: (id: string, choice: string) => void
  retry: () => void
}

function Turn({ who, children }: { who: boolean; children: ReactNode }) {
  return (
    <div className="turn">
      {who && (
        <div className="who">
          <span className="mark" />
          {NAME}
        </div>
      )}
      {children}
    </div>
  )
}

const StoredMessage = memo(function StoredMessage({ message, who, actions }: { message: Message; who: boolean; actions?: ChatActions }) {
  if (message.role === 'system') return <SummaryCard text={message.content} />
  if (message.role === 'user') return <div className="u">{message.content}</div>
  const state = parsed(message)
  const text = state.blocks.map((b) => (b.kind === 'text' ? b.text : '')).join('\n\n').trim() || message.content
  return (
    <Turn who={who}>
      {state.blocks.length === 0 && message.content ? <Markdown text={message.content} /> : <Blocks state={state} onConfirm={actions?.confirm} />}
      <MessageActions text={text} onRetry={actions?.retry} failed={state.blocks.at(-1)?.kind === 'error'} />
    </Turn>
  )
})

// A compacted chat keeps a summary in place of its earlier messages.
function SummaryCard({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="summ">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="think">
        <Ic.ChevR />
        Summary of earlier messages
      </button>
      {open && (
        <div className="turn">
          <Markdown text={text} />
        </div>
      )}
    </div>
  )
}

function MessageActions({ text, onRetry, failed }: { text: string; onRetry?: () => void; failed?: boolean }) {
  const [copied, setCopied] = useState(false)
  if (!text && !onRetry) return null
  // Retry stays in view after a failed reply; otherwise both show on hover.
  return (
    <div className={'acts-row' + (onRetry && failed ? ' keep' : '')}>
      {text && (
        <button
          type="button"
          className="iconbtn"
          aria-label={copied ? 'Copied' : 'Copy reply'}
          onClick={() => {
            navigator.clipboard.writeText(text).then(
              () => {
                setCopied(true)
                setTimeout(() => setCopied(false), 1500)
              },
              () => {}, // the browser refused clipboard access; nothing to undo
            )
          }}
        >
          {copied ? <Ic.Check /> : <Ic.Copy />}
        </button>
      )}
      {onRetry && (
        <button type="button" className="iconbtn" aria-label="Retry" onClick={onRetry}>
          <Ic.Retry />
        </button>
      )}
    </div>
  )
}

function ErrorLine({ text }: { text: string }) {
  return (
    <p role="alert" className="errline">
      <Ic.Alert s={14} /> {text}
    </p>
  )
}

/** "Edited 3 files +41 −17": the files a turn changed. */
function Edits({ edits, onReview }: { edits: Edit[]; onReview?: () => void }) {
  const added = edits.reduce((n, e) => n + (e.added ?? 0), 0)
  const removed = edits.reduce((n, e) => n + (e.removed ?? 0), 0)
  return (
    <div className="diffcard">
      <div className="h">
        <Ic.Doc />
        <b>
          Edited {edits.length} {edits.length === 1 ? 'file' : 'files'}
        </b>
        {added > 0 && <span className="a">+{added}</span>}
        {removed > 0 && <span className="d">−{removed}</span>}
        {onReview && (
          <button type="button" className="btn" onClick={onReview}>
            Review
          </button>
        )}
      </div>
      <ul className="files">
        {edits.slice(0, 3).map((e) => (
          <li key={e.path}>
            <span>{e.path}</span>
            {e.added === undefined ? (
              <span className="n">written</span>
            ) : (
              <>
                {e.added > 0 && <span className="a">+{e.added}</span>}
                {(e.removed ?? 0) > 0 && <span className="d">−{e.removed}</span>}
              </>
            )}
          </li>
        ))}
        {edits.length > 3 && (
          <li className="more">
            +{edits.length - 3} more {edits.length - 3 === 1 ? 'file' : 'files'}
          </li>
        )}
      </ul>
    </div>
  )
}

function Blocks({ state, live, onConfirm }: { state: StreamState; live?: boolean; onConfirm?: ChatActions['confirm'] }) {
  const last = state.blocks[state.blocks.length - 1]
  const running = live && !state.done
  // Something on screen already moves (thinking, a running tool, text with a
  // caret); otherwise say that the agent is at work.
  const moving =
    last &&
    ((last.kind === 'reasoning' && !last.done) ||
      (last.kind === 'tool' && last.state === 'running') ||
      (last.kind === 'text' && state.openText === state.blocks.length - 1))
  return (
    <>
      {state.blocks.map((b, i) =>
        b.kind === 'confirm' ? (
          <ConfirmCard key={i} block={b} onChoose={onConfirm} />
        ) : (
          <BlockView key={i} block={b} live={live} streaming={running && i === state.blocks.length - 1} />
        ),
      )}
      {running && !moving && (
        <span className="think shimmer" key={`w${state.blocks.length}`}>
          {state.status ?? <WaitLabel />}
        </span>
      )}
    </>
  )
}

function WaitLabel() {
  const [since] = useState(Date.now)
  return (
    <>
      Thinking… <Elapsed since={since} />
    </>
  )
}

// How long thinking and tools took is known only while they stream. These
// keep it for this visit, so a finished reply still says "Thought for 6s".
const reasonMs = new Map<string, number>()
const toolMs = new Map<string, number>()
const reasonKey = (t: string) => `${t.length}:${t.slice(0, 160)}`

const BlockView = memo(function BlockView({ block, live, streaming }: { block: Block; live?: boolean; streaming?: boolean }) {
  switch (block.kind) {
    case 'text':
      return (
        <div className={streaming ? 'streaming' : undefined}>
          <Markdown text={block.text} live={streaming} />
        </div>
      )
    case 'reasoning':
      return <Reasoning block={block} live={live} />
    case 'tool': {
      const pr = block.name === 'publish_changes' ? prLink(block.result) : null
      return pr ? <PullRequestCard {...pr} /> : <ToolRow block={block} live={live} />
    }
    case 'error':
      return <ErrorLine text={block.text} />
    case 'warning':
      return (
        <p className="warnline">
          <Ic.Alert s={14} /> {block.text}
        </p>
      )
    default:
      return null
  }
})

function Reasoning({ block, live }: { block: Extract<Block, { kind: 'reasoning' }>; live?: boolean }) {
  const [open, setOpen] = useState(false)
  if (live && !block.done)
    return (
      <span className="think shimmer">
        Thinking… <Elapsed since={block.start} />
      </span>
    )
  const key = reasonKey(block.text)
  if (live && block.ms !== undefined) reasonMs.set(key, block.ms)
  const ms = live ? block.ms : reasonMs.get(key)
  if (!block.text.trim()) return ms === undefined ? null : <span className="think">Thought for {duration(ms)}</span>
  return (
    <>
      <button type="button" className="think" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {ms === undefined ? 'Thought' : `Thought for ${duration(ms)}`} <Ic.ChevR />
      </button>
      {open && <div className="reason">{block.text}</div>}
    </>
  )
}

function ConfirmCard({ block, onChoose }: { block: Extract<Block, { kind: 'confirm' }>; onChoose?: ChatActions['confirm'] }) {
  return (
    <div className="ccard">
      <div>
        <b>{block.title}</b>
        {block.message && <p>{block.message}</p>}
      </div>
      {onChoose && (
        <div className="acts">
          {block.buttons.map((label, i) => (
            <button key={label} type="button" className={'btn' + (i === 0 ? ' primary' : '')} onClick={() => onChoose(block.id, label)}>
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

type PrInfo = { url: string; number?: number; updated: boolean }

function prLink(result: unknown): PrInfo | null {
  if (!result || typeof result !== 'object') return null
  const r = result as Record<string, unknown>
  // Only GitHub pull request links are shown as a link.
  if (typeof r.pr_url !== 'string' || !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(r.pr_url)) return null
  return { url: r.pr_url, number: typeof r.pr_number === 'number' ? r.pr_number : undefined, updated: r.updated_existing === true }
}

/** The chat's latest pull request, if it opened one. */
function findPr(messages: Message[]): PrInfo | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!
    if (!isReply(m)) continue
    const blocks = parsed(m).blocks
    for (let j = blocks.length - 1; j >= 0; j--) {
      const b = blocks[j]!
      if (b.kind === 'tool' && b.name === 'publish_changes') {
        const pr = prLink(b.result)
        if (pr) return pr
      }
    }
  }
  return null
}

function PullRequestCard({ url, number, updated }: PrInfo) {
  return (
    <a className="diffcard" href={url} target="_blank" rel="noopener noreferrer">
      <div className="h">
        <Ic.PrIcon s={15} />
        <b>{updated ? 'Pull request updated' : 'Pull request opened'}</b>
        {number !== undefined && <span className="muted">#{number}</span>}
        <span className="btn">
          View <Ic.Out s={12} />
        </span>
      </div>
    </a>
  )
}

// File edits show as highlighted code: a patch as a diff, a written file
// in its own language.
const EXT_LANG: Record<string, string> = {
  ts: 'ts', tsx: 'tsx', js: 'js', mjs: 'js', cjs: 'js', jsx: 'jsx', json: 'json', rs: 'rust', py: 'python',
  go: 'go', sql: 'sql', sh: 'shell', bash: 'shell', yml: 'yaml', yaml: 'yaml', toml: 'toml', css: 'css', html: 'html',
}

function fenced(lang: string, body: string) {
  const longest = Math.max(2, ...(body.match(/`+/g) ?? []).map((m) => m.length))
  const fence = '`'.repeat(longest + 1)
  return `${fence}${lang}\n${body.length > 20_000 ? body.slice(0, 20_000) + '\n… (cut for display)' : body}\n${fence}`
}

type ToolBlock = Extract<Block, { kind: 'tool' }>
const argsOf = (b: ToolBlock) => (b.args && typeof b.args === 'object' ? (b.args as Record<string, unknown>) : {})

function editAsCode(b: ToolBlock): string | null {
  const a = argsOf(b)
  if (b.name === 'apply_patch' && typeof a.diff === 'string') return fenced('diff', a.diff)
  if (b.name === 'write_file' && typeof a.contents === 'string') {
    const ext = typeof a.path === 'string' ? (a.path.split('.').pop() ?? '').toLowerCase() : ''
    return fenced(EXT_LANG[ext] ?? '', a.contents)
  }
  return null
}

const SHELL_KEYS = ['stdout', 'stderr', 'output']

/** The readable text of a tool's output. */
function outputText(result: unknown): string {
  if (result === undefined || result === null) return ''
  if (typeof result === 'string') return result
  if (typeof result === 'object') {
    const r = result as Record<string, unknown>
    const picked = [...SHELL_KEYS, 'text', 'message'].map((k) => (typeof r[k] === 'string' ? (r[k] as string) : '')).filter(Boolean)
    if (picked.length) return picked.join('\n')
  }
  return JSON.stringify(result, null, 2)
}

const lastLines = (s: string, n = 2) =>
  s
    .split('\n')
    .map((l) => l.trimEnd())
    .filter((l) => l.trim())
    .slice(-n)

/** The 1 to 2 lines a collapsed tool row shows: new code, or the end of a command's output. */
function tailOf(b: ToolBlock): string {
  const a = argsOf(b)
  if (b.name === 'apply_patch' && typeof a.diff === 'string')
    return lastLines(a.diff.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => '+ ' + l.slice(1)).join('\n')).join('\n')
  if (b.name === 'write_file' && typeof a.contents === 'string')
    return lastLines(a.contents).map((l) => '+ ' + l).join('\n')
  if (typeof b.result === 'string') return /read/.test(b.name) ? '' : lastLines(b.result).join('\n')
  const r = b.result as Record<string, unknown> | undefined
  if (r && typeof r === 'object' && SHELL_KEYS.some((k) => typeof r[k] === 'string')) return lastLines(outputText(r)).join('\n')
  return ''
}

/** "Ran `npm test`" with the code part in bold, as the design writes it. */
function labelOf(b: ToolBlock): ReactNode {
  if (b.name === 'apply_patch') {
    const a = argsOf(b)
    const files = typeof a.diff === 'string' ? patchFiles(a.diff) : []
    if (files.length)
      return (
        <>
          {b.state === 'running' ? 'Editing' : 'Edited'} <b>{files[0]!.path}</b>
          {files.length > 1 && ` and ${files.length - 1} more`}
        </>
      )
  }
  return (b.label || b.name).split(/`([^`]+)`/).map((p, i) => (i % 2 ? <b key={i}>{p}</b> : p))
}

function ToolIcon({ name }: { name: string }) {
  if (/write|patch|edit/.test(name)) return <Ic.Pencil className="ic" />
  if (/exec|run|shell|command|task/.test(name)) return <Ic.Term className="ic" />
  if (/search|find|grep/.test(name)) return <Ic.SearchIc s={15} className="ic" />
  if (/list|dir|contents/.test(name)) return <Ic.Folder className="ic" />
  if (/read|file/.test(name)) return <Ic.Doc className="ic" />
  if (/web|http|fetch|url/.test(name)) return <Ic.Globe className="ic" />
  return <Ic.Wrench className="ic" />
}

function ToolRow({ block, live }: { block: ToolBlock; live?: boolean }) {
  const [open, setOpen] = useState(false)
  if (live && block.ms !== undefined) toolMs.set(block.id, block.ms)
  const ms = live ? block.ms : toolMs.get(block.id)
  const tail = block.state === 'error' ? '' : tailOf(block)
  const code = open ? editAsCode(block) : null
  const full = open && !code ? outputText(block.result) || (block.args !== undefined ? JSON.stringify(block.args, null, 2) : '') : ''
  return (
    <div className={'tool' + (open ? ' open' : '')}>
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {block.state === 'running' ? (
          <span className="spin" role="img" aria-label="Running" />
        ) : block.state === 'error' ? (
          <Ic.Alert className="ic err" />
        ) : (
          <ToolIcon name={block.name} />
        )}
        <span className="name">{labelOf(block)}</span>
        {live && block.state === 'running' ? (
          <span className="dur">
            <Elapsed since={block.start} />
          </span>
        ) : (
          ms !== undefined && <span className="dur">{duration(ms)}</span>
        )}
        <Ic.ChevR className="chev" />
      </button>
      {!open && block.state === 'error' && block.error && <div className="tail err">{block.error}</div>}
      {!open && tail && <div className="tail">{tail}</div>}
      {open &&
        (code ? (
          <div className="full code">
            <Markdown text={code} />
          </div>
        ) : (
          <div className="full">
            {full.length > 8000 ? full.slice(0, 8000) + '\n… (cut for display)' : full}
            {block.error && <span className="err">{(full ? '\n' : '') + block.error}</span>}
          </div>
        ))}
    </div>
  )
}

// Closes a menu on a click outside it or on Escape. Escape is marked as
// used so it doesn't also stop the running reply.
function useMenu() {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])
  const onKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key !== 'Escape' || !open) return
      e.preventDefault()
      setOpen(false)
    },
    [open],
  )
  return { open, setOpen, ref, onKeyDown }
}

function ConnectGitHub({ app }: { app: boolean }) {
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({})
  async function connect() {
    if (!app) return setState({ error: "The GitHub App isn't set up on this server yet" })
    setState({ busy: true })
    try {
      await connectGitHub()
    } catch (e) {
      setState({ error: e instanceof Error ? e.message : 'Could not connect GitHub' })
    }
  }
  return (
    <button type="button" className="chip" onClick={() => void connect()} disabled={state.busy} title={state.error}>
      {state.busy ? <span className="spin" /> : <Ic.GitHub />}
      <b>Connect GitHub</b>
      {state.error && <span className="err">{state.error}</span>}
    </button>
  )
}

const check = <Ic.Check className="ck" />

function RepoChip({ value, onChange, manageUrl }: { value: string; onChange: (v: string) => void; manageUrl?: string | null }) {
  const menu = useMenu()
  const [q, setQ] = useState('')
  const { data, isLoading, error } = useQuery({ ...githubReposQuery, enabled: menu.open })
  const query = q.trim().toLowerCase()
  const repos = (data?.repos ?? []).filter((r) => !query || r.full_name.toLowerCase().includes(query)).slice(0, 100)
  const pick = (r: string) => {
    onChange(r)
    menu.setOpen(false)
    setQ('')
  }
  return (
    <div className="cw" ref={menu.ref} onKeyDown={menu.onKeyDown}>
      <button
        type="button"
        className="chip"
        aria-haspopup="listbox"
        aria-expanded={menu.open}
        aria-label={value ? `Repository ${value}` : 'Choose a repository'}
        onClick={() => menu.setOpen((o) => !o)}
      >
        <Ic.GitHub />
        <b>{value ? value.split('/')[1] : 'Choose repository'}</b>
        <Ic.ChevD />
      </button>
      {menu.open && (
        <div className="pop" role="listbox" aria-label="Repositories">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                const typed = q.trim()
                if (repos[0]) pick(repos[0].full_name)
                else if (REPO_RE.test(typed)) pick(typed)
              }
            }}
            placeholder="Find a repository"
            aria-label="Find a repository"
            autoFocus
          />
          <div className="lab">Your repositories</div>
          <div className="list">
            {isLoading && <div className="lab">Loading your repositories…</div>}
            {error && <div className="lab">Couldn't load your repositories. Type owner/name and press Enter.</div>}
            {repos.map((r) => (
              <button key={r.full_name} type="button" className="opt" role="option" aria-selected={r.full_name === value} onClick={() => pick(r.full_name)}>
                <span>{r.full_name.split('/')[1]}</span>
                {r.full_name === value ? check : <small>{r.full_name.split('/')[0] + (r.private ? ' · private' : '')}</small>}
              </button>
            ))}
            {data && repos.length === 0 && (
              <div className="lab">{REPO_RE.test(q.trim()) ? 'Press Enter to use this repository' : 'No repository matches'}</div>
            )}
            {value && (
              <button type="button" className="opt" onClick={() => pick('')}>
                <span>Work without a repository</span>
              </button>
            )}
          </div>
          <hr />
          <button
            type="button"
            className="opt create"
            onClick={() => (manageUrl ? void window.open(manageUrl, '_blank', 'noopener') : void connectGitHub())}
          >
            <Ic.Plus s={14} />
            Connect more repositories on GitHub
          </button>
        </div>
      )}
    </div>
  )
}

function BranchChip({ repo, base, work, onPick }: { repo: string; base: string; work: string; onPick: (b: string, created: boolean) => void }) {
  const menu = useMenu()
  const [q, setQ] = useState('')
  const { data, isLoading, error } = useQuery(githubBranchesQuery(repo))
  const from = base || data?.default || 'main'
  const typed = q.trim()
  const all = data?.branches ?? []
  const list = all.filter((b) => !typed || b.toLowerCase().includes(typed.toLowerCase())).slice(0, 100)
  const canCreate = !!typed && BRANCH_RE.test(typed) && !all.includes(typed) && typed !== work
  const pick = (b: string, created: boolean) => {
    onPick(b, created)
    menu.setOpen(false)
    setQ('')
  }
  return (
    <div className="cw" ref={menu.ref} onKeyDown={menu.onKeyDown}>
      <button
        type="button"
        className="chip"
        aria-haspopup="listbox"
        aria-expanded={menu.open}
        aria-label={`Branch ${work || from}`}
        onClick={() => menu.setOpen((o) => !o)}
      >
        <Ic.Branch />
        <b className="mono">{work || from}</b>
        <Ic.ChevD />
      </button>
      {menu.open && (
        <div className="pop" role="listbox" aria-label="Branches">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return
              e.preventDefault()
              if (canCreate) pick(typed, true)
              else if (list[0]) pick(list[0], false)
            }}
            placeholder="Find or create a branch"
            aria-label="Find or create a branch"
            autoFocus
          />
          <div className="lab">Branches in {repo.split('/')[1]}</div>
          <div className="list">
            {isLoading && <div className="lab">Loading branches…</div>}
            {error && <div className="lab">Couldn't load branches. Type a name to create one.</div>}
            {work && (
              <button type="button" className="opt mono" role="option" aria-selected onClick={() => pick(work, true)}>
                <span>{work}</span>
                <small>new, from {from}</small>
                {check}
              </button>
            )}
            {list.map((b) => (
              <button key={b} type="button" className="opt mono" role="option" aria-selected={!work && b === from} onClick={() => pick(b, false)}>
                <span>{b}</span>
                {!work && b === from ? check : b === data?.default ? <small>default</small> : null}
              </button>
            ))}
          </div>
          {canCreate ? (
            <>
              <hr />
              <button type="button" className="opt create" onClick={() => pick(typed, true)}>
                <Ic.Plus s={14} />
                <span>
                  Create branch <b className="mono">{typed}</b> from {from}
                </span>
              </button>
            </>
          ) : (
            !typed && (
              <>
                <hr />
                <div className="lab">Type a name to create a new branch</div>
              </>
            )
          )}
        </div>
      )}
    </div>
  )
}

function ModelChip(props: {
  models: string[]
  model: string
  chosenModel: string
  onModel: (m: string) => void
  level: ReasoningLevel
  onLevel: (l: ReasoningLevel) => void
}) {
  const menu = useMenu()
  const thinks = !!props.chosenModel && modelSupportsReasoning(props.chosenModel)
  const short = (m: string) => m.slice(m.indexOf('/') + 1)
  if (props.models.length === 0) return null
  return (
    <div className="cw" ref={menu.ref} onKeyDown={menu.onKeyDown}>
      <button type="button" className="chip effort" aria-haspopup="menu" aria-expanded={menu.open} aria-label="Model and effort" onClick={() => menu.setOpen((o) => !o)}>
        <span>{props.model ? short(props.model) : 'Auto'}</span>
        {thinks && (
          <>
            <span className="ef" style={{ opacity: 0.5 }}>
              ·
            </span>
            <span className="ef">{EFFORT[props.level]}</span>
          </>
        )}
        <Ic.ChevD />
      </button>
      {menu.open && (
        <div className="pop right" role="menu">
          <div className="lab">Model</div>
          <div className="list">
            <button type="button" className="opt" role="menuitemradio" aria-checked={!props.model} onClick={() => props.onModel('')}>
              <span>Auto</span>
              {!props.model ? check : <small>your default</small>}
            </button>
            {props.models.map((m) => (
              <button key={m} type="button" className="opt" role="menuitemradio" aria-checked={props.model === m} onClick={() => props.onModel(m)}>
                <span>{short(m)}</span>
                {props.model === m ? check : <small>{m.slice(0, m.indexOf('/'))}</small>}
              </button>
            ))}
          </div>
          {thinks && (
            <>
              <hr />
              <div className="lab">Effort</div>
              {(['none', 'auto', 'high'] as const).map((l) => (
                <button key={l} type="button" className="opt" role="menuitemradio" aria-checked={props.level === l} onClick={() => props.onLevel(l)}>
                  <span>{EFFORT[l]}</span>
                  {props.level === l && check}
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  )
}

function Composer(props: {
  busy: boolean
  placeholder: string
  seed?: { text: string; n: number }
  models: string[]
  model: string
  chosenModel: string
  onModel: (m: string) => void
  level: ReasoningLevel
  onLevel: (l: ReasoningLevel) => void
  /** The open chat: its repo and branch show read-only. */
  conversation?: ConversationDetail
  newRepo: string
  onNewRepo: (repo: string) => void
  base: string
  workBranch: string
  onBranch: (b: string, created: boolean) => void
  files: Attachment[]
  uploading: boolean
  onAttach: (files: FileList | File[]) => void
  onRemoveFile: (key: string) => void
  onSend: (prompt: string) => void
  onStop: () => void
}) {
  // A note left on the home page before signing up comes along once.
  const [text, setText] = useState(() => {
    const draft = sessionStorage.getItem('operon:draft') ?? ''
    if (draft) sessionStorage.removeItem('operon:draft')
    return draft
  })
  const ref = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const { data: gh, isLoading: ghLoading } = useQuery({ ...githubQuery, enabled: !props.conversation })
  useEffect(() => {
    if (!props.seed) return
    setText(props.seed.text)
    ref.current?.focus()
  }, [props.seed])
  const submit = () => {
    const prompt = text.trim()
    if (!prompt || props.busy || props.uploading) return
    props.onSend(prompt)
    setText('')
  }
  // Grow with the content up to a cap, without a resize library.
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, 200) + 'px'
  }, [text])

  const c = props.conversation
  const chatBranch = c?.workBranch || c?.branch
  return (
    <form
      className="composer"
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return
        e.preventDefault()
        props.onAttach(e.dataTransfer.files)
      }}
    >
      {props.files.length > 0 && (
        <ul className="att">
          {props.files.map((f) => (
            <li key={f.key} className={f.error ? 'bad' : undefined} title={f.error ?? f.name}>
              {f.url || f.error ? <Ic.Doc s={13} /> : <span className="spin" />}
              <span>{f.name}</span>
              <button type="button" aria-label={`Remove ${f.name}`} onClick={() => props.onRemoveFile(f.key)}>
                <Ic.Close s={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <textarea
        ref={ref}
        rows={1}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onPaste={(e) => {
          // Pasted screenshots and files attach; pasted text stays text.
          if (!e.clipboardData.files.length) return
          e.preventDefault()
          props.onAttach(e.clipboardData.files)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            submit()
          }
        }}
        placeholder={props.placeholder}
        aria-label="Message"
      />
      <div className="crow">
        {c ? (
          <>
            {c.repo && (
              <span className="chip" title={c.repo}>
                <Ic.GitHub />
                <b>{c.repo.split('/')[1]}</b>
              </span>
            )}
            {c.repo && chatBranch && (
              <span className="chip" title="Branch">
                <Ic.Branch />
                <b className="mono">{chatBranch}</b>
              </span>
            )}
          </>
        ) : ghLoading ? null : gh?.connected ? (
          <>
            <RepoChip value={props.newRepo} onChange={props.onNewRepo} manageUrl={gh.manageUrl} />
            {REPO_RE.test(props.newRepo) && (
              <BranchChip key={props.newRepo} repo={props.newRepo} base={props.base} work={props.workBranch} onPick={props.onBranch} />
            )}
          </>
        ) : (
          <ConnectGitHub app={!!gh?.app} />
        )}
        <span className="sp" />
        <ModelChip
          models={props.models}
          model={props.model}
          chosenModel={props.chosenModel}
          onModel={props.onModel}
          level={props.level}
          onLevel={props.onLevel}
        />
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files?.length) props.onAttach(e.target.files)
            e.target.value = ''
          }}
        />
        <button type="button" className="iconbtn" aria-label="Attach a file" onClick={() => picker.current?.click()}>
          <Ic.Attach />
        </button>
        {props.busy ? (
          <button type="button" className="send" onClick={props.onStop} aria-label="Stop">
            <Ic.Stop />
          </button>
        ) : (
          <button type="submit" className="send" disabled={!text.trim() || props.uploading} aria-label="Send">
            <Ic.Send />
          </button>
        )}
      </div>
    </form>
  )
}
