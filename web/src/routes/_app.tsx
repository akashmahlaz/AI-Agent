import { createFileRoute, Link, Outlet, redirect, useNavigate, useParams } from '@tanstack/react-router'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useDeferredValue, useEffect, useState } from 'react'
import { History, LogOut, MessageSquarePlus, PanelLeft, Search, Settings, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api, clearSession, getToken, getUser } from '@/lib/api'
import { conversationsQuery, type Conversation } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { Logo } from '@/components/logo'

export const Route = createFileRoute('/_app')({
  beforeLoad: ({ location }) => {
    if (!getToken()) throw redirect({ to: '/login', search: { next: location.href } })
  },
  // Start loading the chat list while the page's code downloads.
  loader: ({ context }) => void context.queryClient.prefetchQuery(conversationsQuery),
  component: AppLayout,
})

function AppLayout() {
  const [open, setOpen] = useState(true)
  const navigate = useNavigate()
  // Cmd/Ctrl+K starts a new chat and Cmd/Ctrl+B shows or hides the sidebar,
  // from anywhere, the message box included. A plain listener costs a few
  // bytes; TanStack Hotkeys added about 10 KB for these two keys.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return
      const k = e.key.toLowerCase()
      if (k === 'k') void navigate({ to: '/chat' })
      else if (k === 'b') setOpen((o) => !o)
      else return
      e.preventDefault()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [navigate])
  return (
    <div className="flex h-dvh overflow-hidden">
      <aside
        className={cn(
          'flex w-72 shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-[margin] duration-200',
          !open && '-ml-72',
        )}
      >
        <Sidebar />
      </aside>
      <main className="relative flex min-w-0 flex-1 flex-col">
        <Button
          variant="ghost"
          size="icon-sm"
          className="absolute left-2 top-2 z-10"
          aria-label={open ? 'Hide sidebar' : 'Show sidebar'}
          onClick={() => setOpen((o) => !o)}
        >
          <PanelLeft />
        </Button>
        <Outlet />
      </main>
    </div>
  )
}

function Sidebar() {
  const navigate = useNavigate()
  const params = useParams({ strict: false }) as { id?: string }
  const [query, setQuery] = useState('')
  const q = useDeferredValue(query.trim().toLowerCase())
  const user = getUser()

  // The server sends the list newest first; search filters it in memory,
  // so typing never hits the server.
  const { data: list = [], isLoading } = useQuery(conversationsQuery)
  // Delete shows at once and rolls back if the server refuses.
  const remove = useMutation({
    mutationFn: (id: string) => api(`/agent/conversations/${id}`, { method: 'DELETE' }),
    onMutate: async (id, context) => {
      await context.client.cancelQueries({ queryKey: conversationsQuery.queryKey })
      const previous = context.client.getQueryData<Conversation[]>(conversationsQuery.queryKey)
      context.client.setQueryData<Conversation[]>(conversationsQuery.queryKey, (old) => old?.filter((c) => c._id !== id))
      return { previous }
    },
    onError: (_err, _id, onMutateResult, context) =>
      context.client.setQueryData(conversationsQuery.queryKey, onMutateResult?.previous),
    onSettled: (_data, _err, _id, _result, context) =>
      context.client.invalidateQueries({ queryKey: conversationsQuery.queryKey }),
  })
  const shown = q ? list.filter((c) => c.title.toLowerCase().includes(q)) : list

  return (
    <>
      <div className="flex items-center gap-2.5 px-4 pb-2 pt-3.5 pl-12">
        <Logo size={24} className="text-foreground" />
        <span className="text-[15px] font-semibold tracking-tight">Operon</span>
      </div>
      <div className="grid gap-2 px-3 py-2">
        <Button asChild className="w-full justify-start">
          <Link to="/chat">
            <MessageSquarePlus /> New chat
          </Link>
        </Button>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search chats"
            className="h-8 pl-8"
            aria-label="Search chats"
          />
        </div>
      </div>
      <nav className="min-h-0 flex-1 overflow-y-auto px-2 pb-2" aria-label="Chats">
        {isLoading && <p className="px-2 py-1 text-xs text-muted-foreground">Loading chats…</p>}
        {!isLoading && shown.length === 0 && (
          <p className="px-2 py-1 text-xs text-muted-foreground">{q ? 'No chats match.' : 'No chats yet.'}</p>
        )}
        <ul className="grid gap-0.5">
          {shown.map((c) => (
            <li key={c._id} className="group relative">
              <Link
                to="/chat/$id"
                params={{ id: c._id }}
                className={cn(
                  'block truncate rounded-md px-2.5 py-1.5 pr-8 text-sm hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
                  params.id === c._id && 'bg-sidebar-accent font-medium text-sidebar-accent-foreground',
                )}
              >
                {c.title}
              </Link>
              <button
                type="button"
                aria-label={`Delete ${c.title}`}
                className="absolute right-1.5 top-1/2 hidden -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-destructive group-hover:block focus-visible:block"
                onClick={() => {
                  if (!confirm(`Delete "${c.title}"?`)) return
                  remove.mutate(c._id)
                  if (params.id === c._id) void navigate({ to: '/chat' })
                }}
              >
                <Trash2 className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <div className="flex items-center gap-2 border-t border-sidebar-border p-3">
        <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
          {(user?.display_name ?? user?.name ?? user?.email ?? 'U').slice(0, 1).toUpperCase()}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{user?.display_name ?? user?.name ?? 'You'}</p>
          <p className="truncate text-xs text-muted-foreground">{user?.email}</p>
        </div>
        <Button variant="ghost" size="icon-sm" asChild aria-label="Activity">
          <Link to="/activity">
            <History />
          </Link>
        </Button>
        <Button variant="ghost" size="icon-sm" asChild aria-label="Settings">
          <Link to="/settings">
            <Settings />
          </Link>
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Sign out"
          onClick={() => {
            clearSession()
            // Full reload drops every cache and collection from memory, so
            // the next account never sees this one's chats.
            location.replace('/login')
          }}
        >
          <LogOut />
        </Button>
      </div>
    </>
  )
}
