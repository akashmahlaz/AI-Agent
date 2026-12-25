import { createFileRoute, Outlet, redirect, useLocation, useNavigate } from '@tanstack/react-router'
import { useEffect, useMemo, useState } from 'react'
import { getToken } from '@/lib/api'
import { conversationsQuery } from '@/lib/queries'
import { SidebarContext } from '@/lib/sidebar'
import { Menu } from '@/components/icons'
import { Sidebar } from '@/app/sidebar'

export const Route = createFileRoute('/_app')({
  beforeLoad: ({ location }) => {
    if (!getToken()) throw redirect({ to: '/login', search: { next: location.href } })
  },
  // Start loading the task list while the page's code downloads.
  loader: ({ context }) => void context.queryClient.prefetchQuery(conversationsQuery),
  component: AppLayout,
})

const phone = () => matchMedia('(max-width: 820px)').matches

// Pages whose design has its own top bar with the menu button.
const OWN_MENU = [
  '/chat', '/review', '/settings', '/admin',
  '/inbox', '/board', '/automations', '/analytics', '/integrations', '/agents', '/environments', '/repos',
]

function AppLayout() {
  // On a wide screen the sidebar can be hidden (Cmd/Ctrl+B); under 820px it
  // is a drawer that slides over the page.
  const [collapsed, setCollapsed] = useState(false)
  const [drawer, setDrawer] = useState(false)
  const navigate = useNavigate()
  const { pathname } = useLocation()
  useEffect(() => setDrawer(false), [pathname])
  // Cmd/Ctrl+K starts a new task and Cmd/Ctrl+B shows or hides the sidebar,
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
  // These pages draw the menu button in their own top bar (the admin console
  // in its admin top bar); every other page gets the floating one.
  const ownMenu = OWN_MENU.some((p) => pathname === p || pathname.startsWith(p + '/'))
  return (
    <SidebarContext.Provider value={sidebar}>
      <div className={'lcw' + (collapsed ? ' collapsed' : '')}>
        <aside className={'side' + (drawer ? ' open' : '')} aria-label="Workspace and tasks">
          <Sidebar onClose={() => setDrawer(false)} />
        </aside>
        <div className={'scrim' + (drawer ? ' open' : '')} onClick={() => setDrawer(false)} aria-hidden />
        <main className="main">
          {!ownMenu && (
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
