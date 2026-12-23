// The chat's files: a list of the workspace, an editor for one file and the
// changes since the repo was cloned. Loaded only when the panel is opened.
import { lazy, Suspense, useDeferredValue, useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, FileDiff, FileText, FolderTree, LoaderCircle, RefreshCw, Save, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Markdown } from '@/components/markdown'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'

const CodeEditor = lazy(() => import('./code-editor').then((m) => ({ default: m.CodeEditor })))

interface FileList {
  files: string[]
  truncated: boolean
}
interface Changes {
  repo: boolean
  diff: string
  truncated?: boolean
  untracked: string[]
}

const base = (id: string) => `/agent/conversations/${id}`
export const filesKey = (id: string) => ['files', id] as const

export default function WorkspacePanel({ conversationId, onClose }: { conversationId: string; onClose: () => void }) {
  const [tab, setTab] = useState<'files' | 'changes'>('files')
  const [open, setOpen] = useState<string | null>(null)
  return (
    <aside aria-label="Chat files" className="flex w-full min-w-0 flex-col border-l bg-background md:w-[46%] md:max-w-3xl">
      <div className="flex h-12 shrink-0 items-center gap-1 border-b px-2">
        {open ? (
          <Button variant="ghost" size="icon-sm" aria-label="Back to files" onClick={() => setOpen(null)}>
            <ArrowLeft />
          </Button>
        ) : (
          <>
            <TabButton active={tab === 'files'} onClick={() => setTab('files')} icon={FolderTree} label="Files" />
            <TabButton active={tab === 'changes'} onClick={() => setTab('changes')} icon={FileDiff} label="Changes" />
          </>
        )}
        <span className="min-w-0 flex-1 truncate px-1 font-mono text-xs text-muted-foreground">{open}</span>
        <Button variant="ghost" size="icon-sm" aria-label="Close files" onClick={onClose}>
          <X />
        </Button>
      </div>
      {open ? (
        <FileEditor key={open} conversationId={conversationId} path={open} />
      ) : tab === 'files' ? (
        <Files conversationId={conversationId} onOpen={setOpen} />
      ) : (
        <ChangesView conversationId={conversationId} onOpen={setOpen} />
      )}
    </aside>
  )
}

function TabButton({ active, onClick, icon: Icon, label }: { active: boolean; onClick: () => void; icon: typeof FileText; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm',
        active ? 'bg-muted font-medium' : 'text-muted-foreground hover:bg-muted/60',
      )}
    >
      <Icon className="size-3.5" />
      {label}
    </button>
  )
}

function Files({ conversationId, onOpen }: { conversationId: string; onOpen: (p: string) => void }) {
  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: filesKey(conversationId),
    queryFn: () => api<FileList>(`${base(conversationId)}/files`),
  })
  const [filter, setFilter] = useState('')
  const q = useDeferredValue(filter.trim().toLowerCase())
  // Show at most 400 rows; typing narrows the rest.
  const shown = useMemo(() => {
    const all = data?.files ?? []
    return (q ? all.filter((f) => f.toLowerCase().includes(q)) : all).slice(0, 400)
  }, [data, q])
  if (isLoading) return <Loading />
  if (error) return <Empty text={error.message} />
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 border-b px-2 py-1.5">
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Find a file"
          aria-label="Find a file"
          className="h-8 min-w-0 flex-1 rounded-md bg-muted/60 px-2.5 text-sm outline-none focus:ring-2 focus:ring-ring/40"
        />
        <Button variant="ghost" size="icon-sm" aria-label="Refresh files" onClick={() => void refetch()}>
          <RefreshCw className={cn(isFetching && 'animate-spin')} />
        </Button>
      </div>
      {data && data.files.length === 0 ? (
        <Empty text="No files yet. They appear here once the agent starts working." />
      ) : (
        <ul className="min-h-0 flex-1 overflow-y-auto py-1 text-sm">
          {shown.map((f) => (
            <li key={f}>
              <button
                type="button"
                onClick={() => onOpen(f)}
                className="flex w-full items-center gap-2 px-3 py-1 text-left font-mono text-[12.5px] hover:bg-muted/60"
              >
                <FileText className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 truncate">{f}</span>
              </button>
            </li>
          ))}
          {(data?.truncated || shown.length === 400) && (
            <li className="px-3 py-2 text-xs text-muted-foreground">Type to find more files.</li>
          )}
        </ul>
      )}
    </div>
  )
}

function FileEditor({ conversationId, path }: { conversationId: string; path: string }) {
  const client = useQueryClient()
  const url = `${base(conversationId)}/files/content`
  const { data, isLoading, error } = useQuery({
    queryKey: ['file', conversationId, path],
    queryFn: () => api<{ content: string }>(`${url}?path=${encodeURIComponent(path)}`),
    staleTime: Infinity,
  })
  const [draft, setDraft] = useState<string | null>(null)
  const dirty = draft !== null && draft !== data?.content
  const save = useMutation({
    mutationFn: (content: string) => api(url, { method: 'PUT', body: JSON.stringify({ path, content }) }),
    onSuccess: (_r, content) => {
      client.setQueryData(['file', conversationId, path], { content })
      setDraft(null)
      void client.invalidateQueries({ queryKey: ['changes', conversationId] })
    },
  })
  // Warn before leaving the page with unsaved edits.
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    addEventListener('beforeunload', warn)
    return () => removeEventListener('beforeunload', warn)
  }, [dirty])
  if (isLoading) return <Loading />
  if (error || !data) return <Empty text={error?.message ?? 'Could not open the file'} />
  const doSave = () => {
    if (draft !== null && draft !== data.content && !save.isPending) save.mutate(draft)
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1">
        <Suspense fallback={<Loading />}>
          <CodeEditor path={path} value={data.content} onChange={setDraft} onSave={doSave} />
        </Suspense>
      </div>
      <div className="flex h-11 shrink-0 items-center gap-2 border-t px-3 text-xs text-muted-foreground">
        <span className="min-w-0 flex-1 truncate">
          {save.error ? <span className="text-destructive">{save.error.message}</span> : dirty ? 'Unsaved changes' : 'Saved'}
        </span>
        <Button size="xs" onClick={doSave} disabled={!dirty || save.isPending}>
          {save.isPending ? <LoaderCircle className="animate-spin" /> : <Save />}
          Save
        </Button>
      </div>
    </div>
  )
}

function ChangesView({ conversationId, onOpen }: { conversationId: string; onOpen: (p: string) => void }) {
  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ['changes', conversationId],
    queryFn: () => api<Changes>(`${base(conversationId)}/changes`),
  })
  // One section per changed file; each is highlighted only when opened.
  const files = useMemo(() => splitDiff(data?.diff ?? ''), [data])
  if (isLoading) return <Loading />
  if (error) return <Empty text={error.message} />
  if (!data?.repo) return <Empty text="This chat has no repository, so there is nothing to compare." />
  if (files.length === 0 && data.untracked.length === 0) return <Empty text="No changes yet." />
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="flex items-center justify-between px-3 py-2 text-xs text-muted-foreground">
        <span>
          {files.length} changed, {data.untracked.length} new
        </span>
        <Button variant="ghost" size="icon-sm" aria-label="Refresh changes" onClick={() => void refetch()}>
          <RefreshCw className={cn(isFetching && 'animate-spin')} />
        </Button>
      </div>
      {files.map((f) => (
        <DiffFile key={f.path} file={f} onOpen={onOpen} />
      ))}
      {data.untracked.map((p) => (
        <button
          key={p}
          type="button"
          onClick={() => onOpen(p)}
          className="flex w-full items-center gap-2 border-t px-3 py-2 text-left font-mono text-[12.5px] hover:bg-muted/60"
        >
          <span className="min-w-0 flex-1 truncate">{p}</span>
          <span className="text-[var(--th-inserted)]">new</span>
        </button>
      ))}
      {data.truncated && <p className="border-t px-3 py-2 text-xs text-muted-foreground">The diff is too long to show in full.</p>}
    </div>
  )
}

// <details> keeps closed content in the DOM, so highlight a diff only once opened.
function DiffFile({ file, onOpen }: { file: FileDiff; onOpen: (p: string) => void }) {
  const [shown, setShown] = useState(false)
  return (
    <details className="border-t" onToggle={(e) => setShown(e.currentTarget.open)}>
      <summary className="flex cursor-pointer items-center gap-2 px-3 py-2 font-mono text-[12.5px] hover:bg-muted/60">
        <span className="min-w-0 flex-1 truncate">{file.path}</span>
        <span className="text-[var(--th-inserted)]">+{file.added}</span>
        <span className="text-[var(--th-deleted)]">-{file.removed}</span>
      </summary>
      {shown && (
        <div className="px-1">
          <Markdown text={fenced(file.text)} />
        </div>
      )}
      <button type="button" onClick={() => onOpen(file.path)} className="px-3 pb-2 text-xs text-primary hover:underline">
        Open file
      </button>
    </details>
  )
}

function fenced(body: string) {
  const longest = Math.max(2, ...(body.match(/`+/g) ?? []).map((m) => m.length))
  const fence = '`'.repeat(longest + 1)
  const cut = body.length > 60_000 ? body.slice(0, 60_000) + '\n… (cut for display)' : body
  return `${fence}diff\n${cut}\n${fence}`
}

interface FileDiff {
  path: string
  text: string
  added: number
  removed: number
}

function splitDiff(diff: string): FileDiff[] {
  const out: FileDiff[] = []
  for (const part of diff.split(/^(?=diff --git )/m)) {
    if (!part.startsWith('diff --git ')) continue
    const header = part.slice(0, part.indexOf('\n'))
    const path = /^diff --git a\/.* b\/(.*)$/.exec(header)?.[1] ?? header
    let added = 0
    let removed = 0
    for (const line of part.split('\n')) {
      if (line.startsWith('+') && !line.startsWith('+++')) added++
      else if (line.startsWith('-') && !line.startsWith('---')) removed++
    }
    out.push({ path, text: part.trimEnd(), added, removed })
  }
  return out
}

function Loading() {
  return (
    <div className="flex flex-1 items-center justify-center p-6 text-muted-foreground">
      <LoaderCircle className="size-5 animate-spin" />
    </div>
  )
}

function Empty({ text }: { text: string }) {
  return <p className="flex-1 p-6 text-center text-sm text-muted-foreground">{text}</p>
}
