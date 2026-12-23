import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { useThrottler } from '@tanstack/react-pacer'
import { useVirtualizer } from '@tanstack/react-virtual'
import { ArrowUp, Check, ChevronDown, ChevronRight, CircleAlert, Cloud, Copy, ExternalLink, FileText, FolderGit2, GitPullRequest, LoaderCircle, Lock, Paperclip, RotateCcw, Square, TriangleAlert, Wrench, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Markdown, preloadMarkdown } from '@/components/markdown'
import { queryClient } from '@/lib/query'
import { conversationsQuery, githubQuery, githubReposQuery, providersQuery, type Message, type MessagePart } from '@/lib/queries'
import { applyParts, cancelRun, createRun, emptyStream, followRun, uploadFile, type Block, type StreamState } from '@/lib/stream'
import { api, post } from '@/lib/api'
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
        // The run may have changed files: refresh the files panel if it's open.
        if (conversationId) void queryClient.invalidateQueries({ predicate: (q) => ['files', 'changes'].includes(q.queryKey[0] as string) && q.queryKey[1] === conversationId })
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
    const attached = files.filter((f) => f.url)
    try {
      const chosenRepo = conversationId ? undefined : newRepo.trim() || undefined
      if (chosenRepo && !REPO_RE.test(chosenRepo)) throw new Error('Pick a repository as owner/name')
      const run = await createRun({
        prompt,
        conversation_id: conversationId,
        model: chosenModel || undefined,
        repo: chosenRepo,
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
    const lastPrompt = [...messages].reverse().find((m) => m.role === 'user')?.content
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
            actions={busy ? undefined : actions}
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
        files={files}
        uploading={uploading}
        onAttach={attach}
        onRemoveFile={(key) => setFiles((f) => f.filter((x) => x.key !== key))}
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
  /** Set when the last reply can be acted on (nothing is running). */
  actions?: ChatActions
}) {
  const { scroller, conversationId, messages, pending, stream, error, actions } = props
  // Copy, retry and confirmation buttons belong to the last reply only.
  const lastReply = messages.findLastIndex((m) => m.role === 'assistant')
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
                <StoredMessage message={row.message} actions={item.index === lastReply ? actions : undefined} />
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

const StoredMessage = memo(function StoredMessage({ message, actions }: { message: Message; actions?: ChatActions }) {
  const state = useMemo(
    () => (message.role === 'user' || message.role === 'system' ? null : applyParts(emptyStream(), message.parts ?? [])),
    [message.role, message.parts],
  )
  if (message.role === 'system') return <SummaryCard text={message.content} />
  if (!state) return <UserBubble text={message.content} />
  const text = state.blocks.map((b) => (b.kind === 'text' ? b.text : '')).join('\n\n').trim() || message.content
  return (
    <div className="group/msg grid gap-1.5">
      {state.blocks.length === 0 && message.content ? <Markdown text={message.content} /> : <Blocks state={state} onConfirm={actions?.confirm} />}
      <MessageActions text={text} onRetry={actions?.retry} />
    </div>
  )
})

// A compacted chat keeps a summary in place of its earlier messages.
function SummaryCard({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="rounded-lg border border-dashed text-sm">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-muted-foreground"
      >
        <ChevronRight className={cn('size-3.5 transition-transform', open && 'rotate-90')} />
        Summary of earlier messages
      </button>
      {open && (
        <div className="border-t px-3 py-2">
          <Markdown text={text} />
        </div>
      )}
    </div>
  )
}

function MessageActions({ text, onRetry }: { text: string; onRetry?: () => void }) {
  const [copied, setCopied] = useState(false)
  if (!text && !onRetry) return null
  return (
    <div
      className={cn(
        'flex gap-0.5 text-muted-foreground opacity-0 transition-opacity focus-within:opacity-100 group-hover/msg:opacity-100',
        onRetry && 'opacity-100',
      )}
    >
      {text && (
        <Button
          variant="ghost"
          size="icon-sm"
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
          {copied ? <Check /> : <Copy />}
        </Button>
      )}
      {onRetry && (
        <Button variant="ghost" size="icon-sm" aria-label="Retry" onClick={onRetry}>
          <RotateCcw />
        </Button>
      )}
    </div>
  )
}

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

function Blocks({ state, live, onConfirm }: { state: StreamState; live?: boolean; onConfirm?: ChatActions['confirm'] }) {
  return (
    <div className="grid gap-3 text-[15px]">
      {state.blocks.map((b, i) =>
        b.kind === 'confirm' ? (
          <ConfirmCard key={i} block={b} onChoose={onConfirm} />
        ) : (
          <BlockView key={i} block={b} live={live && !state.done && i === state.blocks.length - 1} />
        ),
      )}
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
    case 'warning':
      return (
        <p className="flex items-start gap-2 text-sm text-muted-foreground">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" /> {block.text}
        </p>
      )
    default:
      return null
  }
})

function ConfirmCard({
  block,
  onChoose,
}: {
  block: Extract<Block, { kind: 'confirm' }>
  onChoose?: ChatActions['confirm']
}) {
  return (
    <div className="grid gap-2 rounded-lg border bg-card px-3 py-2.5 text-sm">
      <div>
        <p className="font-medium">{block.title}</p>
        {block.message && <p className="text-muted-foreground">{block.message}</p>}
      </div>
      {onChoose && (
        <div className="flex gap-2">
          {block.buttons.map((label, i) => (
            <Button key={label} size="sm" variant={i === 0 ? 'default' : 'outline'} onClick={() => onChoose(block.id, label)}>
              {label}
            </Button>
          ))}
        </div>
      )}
    </div>
  )
}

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

function editAsCode(name: string, args: unknown): string | null {
  if (!args || typeof args !== 'object') return null
  const a = args as Record<string, unknown>
  if (name === 'apply_patch' && typeof a.diff === 'string') return fenced('diff', a.diff)
  if (name === 'write_file' && typeof a.contents === 'string') {
    const ext = typeof a.path === 'string' ? (a.path.split('.').pop() ?? '').toLowerCase() : ''
    return fenced(EXT_LANG[ext] ?? '', a.contents)
  }
  return null
}

function ToolCard({ block }: { block: Extract<Block, { kind: 'tool' }> }) {
  const [open, setOpen] = useState(false)
  const code = open ? editAsCode(block.name, block.args) : null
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
          {code ? <Markdown text={code} /> : block.args !== undefined && <Json label="Input" value={block.args} />}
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
// The row above the input, like Codex: where the agent runs and which
// GitHub repository it works on. Connecting GitHub happens right here.
function EnvironmentBar({ repo, newRepo, onNewRepo }: { repo?: string; newRepo?: string; onNewRepo: (r: string) => void }) {
  const { data: gh, isLoading } = useQuery(githubQuery)
  return (
    <div className="mx-3 flex min-w-0 items-center gap-1 rounded-t-xl border border-b-0 bg-muted/50 px-2 py-1 text-xs text-muted-foreground">
      <span className="flex h-7 items-center gap-1.5 px-1.5" title="Each run works in its own isolated cloud sandbox">
        <Cloud className="size-3.5" />
        Cloud
      </span>
      <span className="h-4 w-px bg-border" aria-hidden />
      {repo ? (
        <span className="flex h-7 min-w-0 items-center gap-1.5 px-1.5" title="Repository">
          <FolderGit2 className="size-3.5 shrink-0" />
          <span className="truncate">{repo}</span>
        </span>
      ) : newRepo === undefined || isLoading ? null : gh?.connected ? (
        <RepoMenu value={newRepo} onChange={onNewRepo} />
      ) : (
        <ConnectGitHub oauth={!!gh?.oauth} />
      )}
    </div>
  )
}

function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && close()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, close])
  return ref
}

function ConnectGitHub({ oauth }: { oauth: boolean }) {
  const [open, setOpen] = useState(false)
  const [token, setToken] = useState('')
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({})
  const ref = useDismiss(open, () => setOpen(false))
  async function connect() {
    setState({ busy: true })
    try {
      if (oauth) {
        // The server sets a cookie that ties GitHub's answer to this browser.
        const { url } = await api<{ url: string }>('/integrations/github/connect')
        location.assign(url)
        return
      }
      if (!token.trim()) throw new Error('Paste a GitHub token')
      await post('/integrations/github/token', { token: token.trim() })
      await queryClient.invalidateQueries({ queryKey: githubQuery.queryKey })
    } catch (e) {
      setState({ error: e instanceof Error ? e.message : 'Could not connect GitHub' })
    }
  }
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => (oauth ? void connect() : setOpen((o) => !o))}
        disabled={state.busy}
        className="flex h-7 items-center gap-1.5 rounded-md px-1.5 font-medium text-foreground hover:bg-background"
      >
        {state.busy ? <LoaderCircle className="size-3.5 animate-spin" /> : <GitHubMark />}
        Connect GitHub
      </button>
      {state.error && !open && <span className="ml-1 text-destructive">{state.error}</span>}
      {open && (
        <form
          className="absolute bottom-full left-0 z-20 mb-2 grid w-80 gap-2 rounded-xl border bg-popover p-3 text-popover-foreground shadow-lg"
          onSubmit={(e) => {
            e.preventDefault()
            void connect()
          }}
        >
          <p className="text-sm font-medium">Connect GitHub</p>
          <p className="text-xs text-muted-foreground">
            Paste a fine-grained token with Contents and Pull requests access to the repos you want to work on.
          </p>
          <input
            type="password"
            autoComplete="off"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="github_pat_…"
            aria-label="GitHub token"
            autoFocus
            className="h-8 rounded-md border bg-transparent px-2 text-sm outline-none focus:ring-2 focus:ring-ring/40"
          />
          {state.error && <p className="text-xs text-destructive">{state.error}</p>}
          <div className="flex items-center justify-between">
            <a
              href="https://github.com/settings/personal-access-tokens/new"
              target="_blank"
              rel="noreferrer"
              className="text-xs text-primary hover:underline"
            >
              Create a token
            </a>
            <Button type="submit" size="xs" disabled={state.busy}>
              Connect
            </Button>
          </div>
        </form>
      )}
    </div>
  )
}

function RepoMenu({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const ref = useDismiss(open, () => setOpen(false))
  const { data, isLoading, error } = useQuery({ ...githubReposQuery, enabled: open })
  const query = q.trim().toLowerCase()
  const repos = (data?.repos ?? []).filter((r) => !query || r.full_name.toLowerCase().includes(query)).slice(0, 100)
  const pick = (r: string) => {
    onChange(r)
    setOpen(false)
    setQ('')
  }
  return (
    <div ref={ref} className="relative min-w-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label="Repository"
        className={cn('flex h-7 min-w-0 items-center gap-1.5 rounded-md px-1.5 hover:bg-background', value && 'text-foreground')}
      >
        <FolderGit2 className="size-3.5 shrink-0" />
        <span className="truncate">{value || 'Choose repository'}</span>
        <ChevronDown className="size-3 shrink-0" />
      </button>
      {open && (
        <div className="absolute bottom-full left-0 z-20 mb-2 w-80 overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-lg">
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
            className="h-10 w-full border-b bg-transparent px-3 text-sm outline-none"
          />
          <ul className="max-h-72 overflow-y-auto py-1 text-sm">
            <li>
              <button type="button" onClick={() => pick('')} className="flex w-full px-3 py-1.5 text-left text-muted-foreground hover:bg-muted">
                No repository
              </button>
            </li>
            {isLoading && <li className="px-3 py-2 text-muted-foreground">Loading your repositories…</li>}
            {error && <li className="px-3 py-2 text-muted-foreground">Couldn't load your repositories. Type owner/name and press Enter.</li>}
            {repos.map((r) => (
              <li key={r.full_name}>
                <button
                  type="button"
                  onClick={() => pick(r.full_name)}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-muted"
                >
                  <span className="min-w-0 flex-1 truncate">{r.full_name}</span>
                  {r.private && <Lock className="size-3 shrink-0 text-muted-foreground" />}
                  {r.full_name === value && <Check className="size-3.5 shrink-0 text-primary" />}
                </button>
              </li>
            ))}
            {data && repos.length === 0 && !isLoading && (
              <li className="px-3 py-2 text-muted-foreground">
                {REPO_RE.test(q.trim()) ? 'Press Enter to use this repository' : 'No repository matches'}
              </li>
            )}
          </ul>
        </div>
      )}
    </div>
  )
}

function GitHubMark() {
  return (
    <svg viewBox="0 0 16 16" className="size-3.5" fill="currentColor" aria-hidden>
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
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
  files: Attachment[]
  uploading: boolean
  onAttach: (files: FileList | File[]) => void
  onRemoveFile: (key: string) => void
  onSend: (prompt: string) => void
  onStop: () => void
}) {
  const [text, setText] = useState('')
  const ref = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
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
    el.style.height = Math.min(el.scrollHeight, 240) + 'px'
  }, [text])

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-4">
      <EnvironmentBar repo={props.repo} newRepo={props.newRepo} onNewRepo={props.onNewRepo} />
      <form
        className="rounded-2xl border bg-card p-2 shadow-sm focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/30"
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
          <ul className="flex flex-wrap gap-1.5 px-1 pb-1.5">
            {props.files.map((f) => (
              <li
                key={f.key}
                className={cn(
                  'flex max-w-56 items-center gap-1.5 rounded-md bg-muted py-1 pl-2 pr-1 text-xs',
                  f.error && 'text-destructive',
                )}
                title={f.error ?? f.name}
              >
                {f.url || f.error ? <FileText className="size-3.5 shrink-0" /> : <LoaderCircle className="size-3.5 shrink-0 animate-spin" />}
                <span className="truncate">{f.name}</span>
                <button type="button" aria-label={`Remove ${f.name}`} className="rounded p-0.5 hover:bg-background" onClick={() => props.onRemoveFile(f.key)}>
                  <X className="size-3" />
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
          placeholder="Ask the agent to change your code…"
          aria-label="Message"
          className="block max-h-60 w-full resize-none bg-transparent px-2 py-1.5 text-[15px] outline-none placeholder:text-muted-foreground"
        />
        <div className="flex items-center justify-between gap-2 pt-1">
          <div className="flex min-w-0 items-center gap-1">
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
          <Button type="button" variant="ghost" size="icon-sm" aria-label="Attach files" onClick={() => picker.current?.click()}>
            <Paperclip />
          </Button>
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
            <Button type="submit" size="icon-sm" disabled={!text.trim() || props.uploading} aria-label="Send">
              <ArrowUp />
            </Button>
          )}
        </div>
      </form>
    </div>
  )
}
