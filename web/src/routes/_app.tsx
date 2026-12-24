import { createFileRoute, Link, Outlet, redirect, useLocation, useNavigate, useParams } from '@tanstack/react-router'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { api, clearSession, getToken, getUser } from '@/lib/api'
import { conversationsQuery, runsQuery, type Conversation } from '@/lib/queries'
import { SidebarContext } from '@/lib/sidebar'
import { ago } from '@/lib/time'
import { NAME } from '@/lib/brand'
import { Branch, Bubble, Close, Gear, Menu, Moon, Plus, Pulse, SearchIc, SignOut, Sun, Trash } from '@/components/icons'
import '@/components/chat.css'

export const Route = createFileRoute('/_app')({
  beforeLoad: ({ location }) => {
    if (!getToken()) throw redirect({ to: '/login', search: { next: location.href } })
  },
  // Start loading the chat list while the page's code downloads.
  loader: ({ context }) => void context.queryClient.prefetchQuery(conversationsQuery),
  component: AppLayout,
})

const phone = () => matchMedia('(max-width: 820px)').matches

function AppLayout() {
  // On a wide screen the sidebar can be hidden (Cmd/Ctrl+B); under 820px it
  // is a drawer that slides over the page.
  const [collapsed, setCollapsed] = useState(false)
  const [drawer, setDrawer] = useState(false)
  const navigate = useNavigate()
  const { pathname } = useLocation()
  useEffect(() => setDrawer(false), [pathname])
  // Cmd/Ctrl+K starts a new chat and Cmd/Ctrl+B shows or hides the sidebar,
  // from anywhere, the message box included.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return setDrawer(false)
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return
      const k = e.key.toLowerCase()
      if (k === 'k') void navigate({ to: '/chat' })
      else if (k === 'b') phone() ? setDrawer((o) => !o) : setCollapsed((c) => !c)
      else return
      e.preventDefault()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [navigate])
  const sidebar = useMemo(
    () => ({
      show: () => {
        setCollapsed(false)
        setDrawer(true)
      },
    }),
    [],
  )
  // Chat pages draw the menu button in their own top bar.
  const chat = pathname === '/chat' || pathname.startsWith('/chat/')
  return (
    <SidebarContext.Provider value={sidebar}>
      <div className={'lcw' + (collapsed ? ' collapsed' : '')}>
        <aside className={'side' + (drawer ? ' open' : '')} aria-label="Tasks">
          <Sidebar onClose={() => setDrawer(false)} />
        </aside>
        <div className={'scrim' + (drawer ? ' open' : '')} onClick={() => setDrawer(false)} aria-hidden />
        <main className="main">
          {!chat && (
            <button type="button" className="iconbtn floatmenu" aria-label="Open sidebar" onClick={sidebar.show}>
              <Menu />
            </button>
          )}
          <Outlet />
        </main>
      </div>
    </SidebarContext.Provider>
  )
}

const ACTIVE = new Set(['queued', 'running'])
const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

function Sidebar({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate()
  const params = useParams({ strict: false }) as { id?: string }
  const [query, setQuery] = useState('')
  const q = useDeferredValue(query.trim().toLowerCase())

  // The server sends the list newest first; search filters it in memory,
  // so typing never hits the server.
  const { data: list = [], isLoading } = useQuery(conversationsQuery)
  // Which chats have a run going. Polled only while one does.
  const { data: runs } = useQuery({
    ...runsQuery,
    refetchInterval: (query) => (query.state.data?.some((r) => ACTIVE.has(r.status)) ? 4000 : false),
  })
  const running = useMemo(
    () => new Set((runs ?? []).filter((r) => ACTIVE.has(r.status)).map((r) => r.conversationId)),
    [runs],
  )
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

  // Running first, then today, then everything older.
  const groups = useMemo(() => {
    const shown = q ? list.filter((c) => c.title.toLowerCase().includes(q)) : list
    const today = new Date().toDateString()
    const g: { label: string; items: Conversation[]; count?: boolean }[] = [
      { label: 'Running', items: [], count: true },
      { label: 'Today', items: [] },
      { label: 'Earlier', items: [] },
    ]
    for (const c of shown) {
      const i = running.has(c._id) ? 0 : new Date(c.updatedAt).toDateString() === today ? 1 : 2
      g[i]!.items.push(c)
    }
    return g.filter((x) => x.items.length > 0)
  }, [list, q, running])

  return (
    <>
      <div className="brand">
        <Link to="/chat" aria-label={`${NAME}: new task`}>
          <span className="mark" />
          <span>{NAME}</span>
        </Link>
        <button type="button" className="iconbtn x" aria-label="Close sidebar" onClick={onClose}>
          <Close />
        </button>
      </div>
      <Link to="/chat" className="newtask">
        <Plus />
        New task
        <kbd>{isMac ? '⌘K' : 'Ctrl K'}</kbd>
      </Link>
      <label className="search">
        <SearchIc s={15} />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search tasks" aria-label="Search tasks" />
      </label>
      <nav className="tasks" aria-label="Tasks">
        {isLoading && <p className="note">Loading tasks…</p>}
        {!isLoading && groups.length === 0 && <p className="note">{q ? 'No tasks match.' : 'No tasks yet.'}</p>}
        {groups.map((g) => (
          <div key={g.label}>
            <div className="grp">
              {g.label} {g.count && <span>{g.items.length}</span>}
            </div>
            {g.items.map((c) => (
              <div key={c._id} className="trow">
                <Link to="/chat/$id" params={{ id: c._id }} className={'task' + (params.id === c._id ? ' on' : '')}>
                  {running.has(c._id) ? (
                    <span className="spin" role="img" aria-label="Running" />
                  ) : c.repo ? (
                    <Branch className="lead" />
                  ) : (
                    <Bubble className="lead" />
                  )}
                  <span>
                    <span className="t">{c.title}</span>
                    {c.repo && <small>{c.repo.split('/')[1]}</small>}
                  </span>
                  <span className="m">{ago(c.updatedAt)}</span>
                </Link>
                <button
                  type="button"
                  className="del"
                  aria-label={`Delete ${c.title}`}
                  onClick={() => {
                    if (!confirm(`Delete "${c.title}"?`)) return
                    remove.mutate(c._id)
                    if (params.id === c._id) void navigate({ to: '/chat' })
                  }}
                >
                  <Trash />
                </button>
              </div>
            ))}
          </div>
        ))}
      </nav>
      <Me />
    </>
  )
}

function Me() {
  const user = getUser()
  const name = user?.display_name ?? user?.name ?? 'You'
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'))
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const close = useCallback(() => setOpen(false), [])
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
  const toggleTheme = () => {
    const d = document.documentElement.classList.toggle('dark')
    setDark(d)
    try {
      localStorage.setItem('lc-theme', d ? 'dark' : 'light')
    } catch {
      /* private mode: the choice lasts for this page only */
    }
  }
  return (
    <div className="me" ref={ref}>
      <button type="button" className="who-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="av">{(name === 'You' ? (user?.email ?? 'U') : name).slice(0, 1).toUpperCase()}</span>
        <span>
          <span className="nm">{name}</span>
          <small>{user?.email}</small>
        </span>
      </button>
      <button type="button" className="iconbtn" aria-label={dark ? 'Switch to light' : 'Switch to dark'} onClick={toggleTheme}>
        {dark ? <Sun /> : <Moon />}
      </button>
      <Link to="/settings" className="iconbtn" aria-label="Settings">
        <Gear />
      </Link>
      {open && (
        <div className="pop" role="menu">
          <Link to="/activity" className="opt" role="menuitem" onClick={close}>
            <Pulse />
            <span>Activity</span>
          </Link>
          <Link to="/settings" className="opt" role="menuitem" onClick={close}>
            <Gear />
            <span>Settings</span>
          </Link>
          <hr />
          <button
            type="button"
            className="opt"
            role="menuitem"
            onClick={() => {
              clearSession()
              // Full reload drops every cache from memory, so the next
              // account never sees this one's chats.
              location.replace('/login')
            }}
          >
            <SignOut />
            <span>Sign out</span>
          </button>
        </div>
      )}
    </div>
  )
}
