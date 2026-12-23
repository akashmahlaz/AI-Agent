import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { ArrowUp, Check, ChevronRight, CircleAlert, LoaderCircle, Square, Wrench } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Markdown } from '@/components/markdown'
import { conversations, providersQuery, queryClient, type Message } from '@/lib/data'
import { applyParts, cancelRun, createRun, emptyStream, followRun, type Block, type StreamState } from '@/lib/stream'
import { cn } from '@/lib/utils'

interface Props {
  conversationId?: string
  messages?: Message[]
  /** A run to attach to on mount (set right after a new chat starts). */
  runId?: string
}

export function Chat({ conversationId, messages = [], runId }: Props) {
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
  const chosenModel = model || providers?.defaultModel || ''

  // Follow the active run's event stream.
  useEffect(() => {
    if (!activeRun) return
    const ctrl = new AbortController()
    setStream(emptyStream())
    followRun(activeRun, (events) => setStream((s) => applyParts(s ?? emptyStream(), events)), ctrl.signal)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Lost the connection to the run'))
      .finally(async () => {
        if (ctrl.signal.aborted) return
        if (conversationId) await queryClient.invalidateQueries({ queryKey: ['conversation', conversationId] })
        await conversations.utils.refetch()
        setPending(null)
        setStream(null)
        setActiveRun(null)
        // Drop ?run= so a reload doesn't replay a finished run.
        if (conversationId && runId) {
          void navigate({ to: '/chat/$id', params: { id: conversationId }, search: { run: undefined }, replace: true })
        }
      })
    return () => ctrl.abort()
  }, [activeRun, conversationId, runId, navigate])

  // Stick to the bottom while new content arrives, unless the user scrolled up.
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 160) el.scrollTop = el.scrollHeight
  }, [messages.length, stream])

  async function send(prompt: string) {
    setError(null)
    setPending({ prompt })
    try {
      const run = await createRun({ prompt, conversation_id: conversationId, model: chosenModel || undefined })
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

  const busy = !!pending || !!activeRun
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
          </div>
        ) : (
          <div className="mx-auto grid w-full max-w-3xl gap-6 px-4 pb-6 pt-14">
            {messages.map((m) => (
              <StoredMessage key={m._id} message={m} />
            ))}
            {pending && !messages.some((m) => m.role === 'user' && m.content === pending.prompt) && (
              <UserBubble text={pending.prompt} />
            )}
            {stream && <Blocks state={stream} live />}
            {error && (
              <p className="flex items-center gap-2 text-sm text-destructive">
                <CircleAlert className="size-4" /> {error}
              </p>
            )}
          </div>
        )}
      </div>
      <Composer
        busy={busy}
        models={models}
        model={chosenModel}
        onModel={setModel}
        onSend={send}
        onStop={() => activeRun && void cancelRun(activeRun)}
      />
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

function UserBubble({ text }: { text: string }) {
  return (
    <div className="ml-auto max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-primary px-4 py-2.5 text-sm text-primary-foreground">
      {text}
    </div>
  )
}

function Blocks({ state, live }: { state: StreamState; live?: boolean }) {
  return (
    <div className="grid gap-3 text-[15px]">
      {state.blocks.map((b, i) => (
        <BlockView key={i} block={b} />
      ))}
      {live && !state.done && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <LoaderCircle className="size-4 animate-spin" /> {state.status ?? 'Working…'}
        </p>
      )}
    </div>
  )
}

const BlockView = memo(function BlockView({ block }: { block: Block }) {
  switch (block.kind) {
    case 'text':
      return <Markdown text={block.text} />
    case 'reasoning':
      return (
        <details className="rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
          <summary className="cursor-pointer select-none">{block.done ? 'Thought' : 'Thinking…'}</summary>
          <p className="mt-2 whitespace-pre-wrap">{block.text}</p>
        </details>
      )
    case 'tool':
      return <ToolCard block={block} />
    case 'error':
      return (
        <p className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          <CircleAlert className="mt-0.5 size-4 shrink-0" /> {block.text}
        </p>
      )
  }
})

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

function Composer(props: {
  busy: boolean
  models: string[]
  model: string
  onModel: (m: string) => void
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
          <select
            value={props.model}
            onChange={(e) => props.onModel(e.target.value)}
            aria-label="Model"
            className="h-8 max-w-[60%] truncate rounded-md bg-transparent px-2 text-xs text-muted-foreground hover:bg-muted"
          >
            {props.model && !props.models.includes(props.model) && <option value={props.model}>{props.model}</option>}
            {props.models.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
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
