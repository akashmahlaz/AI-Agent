import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { useThrottler } from '@tanstack/react-pacer'
import { useVirtualizer } from '@tanstack/react-virtual'
import { ArrowUp, Check, ChevronRight, CircleAlert, ExternalLink, FolderGit2, GitPullRequest, LoaderCircle, Square, Wrench } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Markdown, preloadMarkdown } from '@/components/markdown'
import { queryClient } from '@/lib/query'
import { conversationsQuery, githubQuery, githubReposQuery, providersQuery, type Message, type MessagePart } from '@/lib/queries'
import { applyParts, cancelRun, createRun, emptyStream, followRun, type Block, type StreamState } from '@/lib/stream'
import { cn } from '@/lib/utils'

interface Props {
  conversationId?: string
  messages?: Message[]
  /** A run to attach to on mount (set right after a new chat starts). */
  runId?: string
  /** owner/name of the repo this chat works on, if any. */
  repo?: string
}

const REPO_RE = /^[\w.-]+\/[\w.-]+$/

export function Chat({ conversationId, messages = [], runId, repo }: Props) {
  const navigate = useNavigate()
  const [pending, setPending] = useState<{ prompt: string } | null>(null)
  const [stream, setStream] = useState<StreamState | null>(null)
  const [activeRun, setActiveRun] = useState<string | null>(runId ?? null)
  const [error, setError] = useState<string | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const { data: providers } = useQuery(providersQuery)
  const models = useMemo(
    () => (providers?.profiles ?? []).flatMap((p) => p.models.map((m) => `${p.provider}/${m}`)),
    [providers],
  )
  const [model, setModel] = useState<string>('')
  // The repo is chosen when a chat starts and stays with it.
  const [newRepo, setNewRepo] = useState('')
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

  // Follow the active run's event stream.
  useEffect(() => {
    if (!activeRun) return
    const ctrl = new AbortController()
    setStream(emptyStream())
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

  async function send(prompt: string) {
    setError(null)
    setPending({ prompt })
    try {
      const chosenRepo = conversationId ? undefined : newRepo.trim() || undefined
      if (chosenRepo && !REPO_RE.test(chosenRepo)) throw new Error('Pick a repository as owner/name')
      const run = await createRun({
        prompt,
        conversation_id: conversationId,
        model: chosenModel || undefined,
        repo: chosenRepo,
        channel: 'coding',
      })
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
  // Escape stops the running reply, even while typing the next message.
  useEffect(() => {
    if (!activeRun) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !e.isComposing && void cancelRun(activeRun)
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [activeRun])
  const empty = messages.length === 0 && !pending && !stream

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto">
        {empty ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
            <img src="/logo.webp" alt="" width={44} height={44} className="size-11" />
            <h1 className="text-2xl font-semibold tracking-tight">What should we build?</h1>
            <p className="max-w-md text-sm text-muted-foreground">
              Describe the change. The agent reads your repo, writes the code and opens a pull request.
            </p>
            {providers && models.length === 0 && (
              <p className="text-sm">
                <Link to="/settings" className="font-medium text-primary hover:underline">
                  Connect a model provider
                </Link>{' '}
                to start.
              </p>
            )}
            {error && <ErrorLine text={error} />}
          </div>
        ) : (
          <ChatList
            scroller={scroller}
            conversationId={conversationId}
            messages={messages}
            pending={pending && !messages.some((m) => m.role === 'user' && m.content === pending.prompt) ? pending.prompt : null}
            stream={stream}
            error={error}
          />
        )}
      </div>
      <Composer
        busy={busy}
        models={models}
        model={chosenModel}
        onModel={setModel}
        repo={repo}
        newRepo={conversationId ? undefined : newRepo}
        onNewRepo={setNewRepo}
        onSend={send}
        onStop={() => activeRun && void cancelRun(activeRun)}
      />
    </div>
  )
}

type Row =
  | { key: string; kind: 'message'; message: Message }
  | { key: string; kind: 'pending'; text: string }
  | { key: string; kind: 'live'; state: StreamState }
  | { key: string; kind: 'error'; text: string }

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
  error: string | null
}) {
  const { scroller, conversationId, messages, pending, stream, error } = props
  const rows = useMemo(() => {
    const r: Row[] = messages.map((m) => ({ key: m._id, kind: 'message', message: m }))
    if (pending) r.push({ key: 'pending', kind: 'pending', text: pending })
    if (stream) r.push({ key: 'live', kind: 'live', state: stream })
    if (error) r.push({ key: 'error', kind: 'error', text: error })
    return r
  }, [messages, pending, stream, error])

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => 120,
    getItemKey: (index) => rows[index]!.key,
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

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-6 pt-14">
      <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map((item) => {
          const row = rows[item.index]!
          return (
            <div
              key={item.key}
              ref={virtualizer.measureElement}
              data-index={item.index}
              className="absolute left-0 top-0 w-full pb-6"
              style={{ transform: `translateY(${item.start}px)` }}
            >
              {row.kind === 'message' ? (
                <StoredMessage message={row.message} />
              ) : row.kind === 'pending' ? (
                <UserBubble text={row.text} />
              ) : row.kind === 'live' ? (
                <Blocks state={row.state} live />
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

const StoredMessage = memo(function StoredMessage({ message }: { message: Message }) {
  const state = useMemo(
    () => (message.role === 'user' ? null : applyParts(emptyStream(), message.parts ?? [])),
    [message.role, message.parts],
  )
  if (!state) return <UserBubble text={message.content} />
  if (state.blocks.length === 0 && message.content) return <Markdown text={message.content} />
  return <Blocks state={state} />
})

function ErrorLine({ text }: { text: string }) {
  return (
    <p role="alert" className="flex items-center gap-2 text-sm text-destructive">
      <CircleAlert className="size-4 shrink-0" /> {text}
    </p>
  )
}

function UserBubble({ text }: { text: string }) {
  return (
    <div className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-primary px-4 py-2.5 text-sm text-primary-foreground">
      {text}
    </div>
  )
}

function Blocks({ state, live }: { state: StreamState; live?: boolean }) {
  return (
    <div className="grid gap-3 text-[15px]">
      {state.blocks.map((b, i) => (
        <BlockView key={i} block={b} live={live && !state.done && i === state.blocks.length - 1} />
      ))}
      {live && !state.done && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <LoaderCircle className="size-4 animate-spin" /> {state.status ?? 'Working…'}
        </p>
      )}
    </div>
  )
}

const BlockView = memo(function BlockView({ block, live }: { block: Block; live?: boolean }) {
  switch (block.kind) {
    case 'text':
      return <Markdown text={block.text} live={live} />
    case 'reasoning':
      return (
        <details className="rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
          <summary className="cursor-pointer select-none">{block.done ? 'Thought' : 'Thinking…'}</summary>
          <p className="mt-2 whitespace-pre-wrap">{block.text}</p>
        </details>
      )
    case 'tool': {
      const pr = block.name === 'publish_changes' ? prLink(block.result) : null
      return pr ? <PullRequestCard url={pr.url} number={pr.number} updated={pr.updated} /> : <ToolCard block={block} />
    }
    case 'error':
      return (
        <p className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          <CircleAlert className="mt-0.5 size-4 shrink-0" /> {block.text}
        </p>
      )
  }
})

function prLink(result: unknown): { url: string; number?: number; updated: boolean } | null {
  if (!result || typeof result !== 'object') return null
  const r = result as Record<string, unknown>
  // Only GitHub pull request links are shown as a link.
  if (typeof r.pr_url !== 'string' || !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(r.pr_url)) return null
  return { url: r.pr_url, number: typeof r.pr_number === 'number' ? r.pr_number : undefined, updated: r.updated_existing === true }
}

function PullRequestCard({ url, number, updated }: { url: string; number?: number; updated: boolean }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="flex items-center gap-3 rounded-lg border bg-card px-3 py-2.5 text-sm hover:border-ring"
    >
      <GitPullRequest className="size-4 shrink-0 text-success" />
      <span className="min-w-0 flex-1">
        <span className="font-medium">{updated ? 'Pull request updated' : 'Pull request opened'}</span>
        {number !== undefined && <span className="text-muted-foreground"> #{number}</span>}
      </span>
      <ExternalLink className="size-4 shrink-0 text-muted-foreground" />
    </a>
  )
}

function ToolCard({ block }: { block: Extract<Block, { kind: 'tool' }> }) {
  const [open, setOpen] = useState(false)
  const Icon = block.state === 'running' ? LoaderCircle : block.state === 'error' ? CircleAlert : Check
  return (
    <div className="rounded-lg border bg-card text-sm">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left"
        aria-expanded={open}
      >
        <Wrench className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate">{block.label || block.name}</span>
        <Icon
          className={cn(
            'size-4 shrink-0',
            block.state === 'running' && 'animate-spin text-muted-foreground',
            block.state === 'error' && 'text-destructive',
            block.state === 'done' && 'text-success',
          )}
        />
        <ChevronRight className={cn('size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')} />
      </button>
      {open && (
        <div className="grid gap-2 border-t px-3 py-2">
          {block.args !== undefined && <Json label="Input" value={block.args} />}
          {block.error && <p className="text-destructive">{block.error}</p>}
          {block.result !== undefined && <Json label="Output" value={block.result} />}
        </div>
      )}
    </div>
  )
}

function Json({ label, value }: { label: string; value: unknown }) {
  // Large tool outputs are cut for display only; nothing is lost server-side.
  const text = useMemo(() => {
    const s = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
    return s.length > 8000 ? s.slice(0, 8000) + '\n… (cut for display)' : s
  }, [value])
  return (
    <div>
      <p className="mb-1 text-xs font-medium text-muted-foreground">{label}</p>
      <pre className="max-h-72 overflow-auto rounded-md bg-muted p-2 font-mono text-xs">{text}</pre>
    </div>
  )
}

// A plain input with a native datalist: the browser draws the suggestions,
// so the picker costs a few hundred bytes. Repos load on first focus only.
function RepoPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [wanted, setWanted] = useState(false)
  const { data: gh } = useQuery(githubQuery)
  const { data } = useQuery({ ...githubReposQuery, enabled: wanted && !!gh?.connected })
  if (!gh?.connected) return null
  return (
    <label className="flex h-8 min-w-0 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground focus-within:bg-muted hover:bg-muted">
      <FolderGit2 className="size-3.5 shrink-0" />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => setWanted(true)}
        list="operon-repos"
        placeholder="No repository"
        aria-label="Repository"
        spellCheck={false}
        autoComplete="off"
        className="w-36 min-w-0 bg-transparent outline-none placeholder:text-muted-foreground"
      />
      <datalist id="operon-repos">
        {data?.repos.map((r) => <option key={r.full_name} value={r.full_name} />)}
      </datalist>
    </label>
  )
}

function Composer(props: {
  busy: boolean
  models: string[]
  model: string
  onModel: (m: string) => void
  /** The chat's repo, shown read-only once a chat has started. */
  repo?: string
  /** The repo picked for a new chat; undefined once the chat exists. */
  newRepo?: string
  onNewRepo: (repo: string) => void
  onSend: (prompt: string) => void
  onStop: () => void
}) {
  const [text, setText] = useState('')
  const ref = useRef<HTMLTextAreaElement>(null)
  const submit = () => {
    const prompt = text.trim()
    if (!prompt || props.busy) return
    props.onSend(prompt)
    setText('')
  }
  // Grow with the content up to a cap, without a resize library.
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, 240) + 'px'
  }, [text])

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-4">
      <form
        className="rounded-2xl border bg-card p-2 shadow-sm focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/30"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <textarea
          ref={ref}
          rows={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              submit()
            }
          }}
          placeholder="Ask the agent to change your code…"
          aria-label="Message"
          className="block max-h-60 w-full resize-none bg-transparent px-2 py-1.5 text-[15px] outline-none placeholder:text-muted-foreground"
        />
        <div className="flex items-center justify-between gap-2 pt-1">
          <div className="flex min-w-0 items-center gap-1">
          {props.repo ? (
            <span className="flex h-8 min-w-0 items-center gap-1.5 px-2 text-xs text-muted-foreground" title="Repository">
              <FolderGit2 className="size-3.5 shrink-0" />
              <span className="truncate">{props.repo}</span>
            </span>
          ) : props.newRepo !== undefined ? (
            <RepoPicker value={props.newRepo} onChange={props.onNewRepo} />
          ) : null}
          <select
            value={props.model}
            onChange={(e) => props.onModel(e.target.value)}
            aria-label="Model"
            className="h-8 min-w-0 max-w-48 truncate rounded-md bg-transparent px-2 text-xs text-muted-foreground hover:bg-muted"
          >
            {props.model && !props.models.includes(props.model) && <option value={props.model}>{props.model}</option>}
            {props.models.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
          </div>
          {props.busy ? (
            <Button type="button" size="icon-sm" variant="secondary" onClick={props.onStop} aria-label="Stop">
              <Square className="fill-current" />
            </Button>
          ) : (
            <Button type="submit" size="icon-sm" disabled={!text.trim()} aria-label="Send">
              <ArrowUp />
            </Button>
          )}
        </div>
      </form>
    </div>
  )
}
