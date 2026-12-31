import { createFileRoute, Outlet, redirect, useLocation, useNavigate } from '@tanstack/react-router'
import { useEffect, useMemo, useState } from 'react'
import { getToken } from '@/lib/api'
import { peekPlan } from '@/lib/plan-intent'
import { conversationsQuery } from '@/lib/queries'
import { SidebarContext, type Folded } from '@/lib/sidebar'
import { Menu } from '@/components/icons'
import { Grip } from '@/components/grip'
import { Rail } from '@/app/rail'
import { Sidebar } from '@/app/sidebar'
import { PaletteHost } from '@/app/palette/host'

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
  '/inbox', '/board', '/automations', '/analytics', '/integrations', '/agents', '/environments', '/secrets', '/repos', '/projects',
  '/states', '/console', '/emails', '/mobile',
]

function readCollapsed(): boolean {
  try {
    return localStorage.getItem('lc-side-collapsed') === '1'
  } catch {
    return false
  }
}

function AppLayout() {
  // On a wide screen the sidebar can be hidden (Cmd/Ctrl+B); under 820px it
  // is a drawer that slides over the page.
  const [collapsed, setCollapsed] = useState(readCollapsed)
  const [drawer, setDrawer] = useState(false)
  // Design mode takes the whole width, a side panel all but a rail: the
  // sidebar opens over the page instead.
  const [folded, setFolded] = useState<Folded | null>(null)
  const { pathname } = useLocation()
  useEffect(() => setDrawer(false), [pathname])
  // Someone who picked a paid plan on the pricing page lands on checkout
  // after sign-up and onboarding, not on the app.
  const navigate = useNavigate()
  useEffect(() => {
    if (peekPlan() && pathname !== '/settings') void navigate({ to: '/settings', search: { section: 'billing' }, replace: true })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    try {
      localStorage.setItem('lc-side-collapsed', collapsed ? '1' : '0')
    } catch {
      // Ignore storage errors (private mode, quota).
    }
  }, [collapsed])
  // Cmd/Ctrl+B shows or hides the sidebar, from anywhere, the message box
  // included. Cmd/Ctrl+K opens the search and command palette (PaletteHost).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return setDrawer(false)
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return
      const k = e.key.toLowerCase()
      if (k === 'b') phone() || folded ? setDrawer((o) => !o) : setCollapsed((c) => !c)
      else return
      e.preventDefault()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [folded])
  const sidebar = useMemo(
    () => ({
      show: () => {
        setDrawer(true)
        // Over the page while it is folded; for good otherwise.
        setFolded((f) => {
          if (!f) setCollapsed(false)
          return f
        })
      },
      fold: (to: Folded) => {
        setDrawer(false)
        setFolded(to)
      },
      // Only what is folded for this reason: another page may have taken over.
      unfold: (from: Folded) => setFolded((f) => (f === from ? null : f)),
    }),
    [],
  )
  const rail = folded === 'rail' && !collapsed
  // These pages draw the menu button in their own top bar (the admin console
  // in its admin top bar); every other page gets the floating one.
  const ownMenu = OWN_MENU.some((p) => pathname === p || pathname.startsWith(p + '/'))
  return (
    <SidebarContext.Provider value={sidebar}>
      <PaletteHost>
      <div className={'lcw' + (folded ? ' focused' + (rail ? ' railed' : '') : collapsed ? ' collapsed' : '')}>
        <aside className={'side' + (drawer ? ' open' : '')} aria-label="Workspace and tasks">
          <Sidebar
            onClose={() => setDrawer(false)}
            onCollapse={() => (phone() || folded ? setDrawer(false) : setCollapsed(true))}
          />
          <Grip of="tasks" label="Width of the sidebar" />
        </aside>
        <div className={'scrim' + (drawer ? ' open' : '')} onClick={() => setDrawer(false)} aria-hidden />
        {rail && <Rail onShow={sidebar.show} />}
        <main className="main">
          {!ownMenu && (
            <button type="button" className="iconbtn floatmenu" aria-label="Open sidebar" onClick={sidebar.show}>
              <Menu />
            </button>
          )}
          <Outlet />
        </main>
      </div>
      </PaletteHost>
    </SidebarContext.Provider>
  )
}
