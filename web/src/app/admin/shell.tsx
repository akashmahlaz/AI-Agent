import '@/app/ui-kit/kit.css'
import './admin.css'
// The shell every /admin page shares, inside Settings: the top bar
// (the breadcrumb, the page's buttons on the right) and the settings list
// beside a scrolling page area. Each page renders only its
// own content, and fills the top bar with <AdminTop>.
import { Link, Outlet, useLocation, useNavigate } from '@tanstack/react-router'
import { createContext, useContext, useEffect, useLayoutEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useSidebar } from '@/lib/sidebar'
import { useWorkspaces } from '@/app/org/workspace'
import { SettingsBody } from '@/app/settings/nav'
import { tabForPath } from './tabs'

interface Head {
  title?: string
  sub?: string
}

const AdminContext = createContext<{ slot: HTMLElement | null; setHead: (h: Head | null) => void; scroller: HTMLElement | null }>({
  slot: null,
  setHead: () => {},
  scroller: null,
})

/**
 * Fills the admin top bar from a page. Everything is optional:
 * - title: defaults to "Settings".
 * - sub: the breadcrumb, defaults to "Kirana Labs · <tab name>".
 * - children: the buttons at the right of the top bar. They stay part of
 *   the page's own React tree (rendered there through a portal), so they
 *   can use the page's state and handlers.
 *
 *   <AdminTop><Link className="btn" to="/admin/members" search={{ invite: 1 }}>Invite people</Link></AdminTop>
 *   <AdminTop title="Enterprise account" sub="Kirana Group · 4 workspaces">…</AdminTop>
 *   <AdminTop sub="Kirana Labs · Runners and data region">…</AdminTop>
 */
export function AdminTop({ title, sub, children }: Head & { children?: ReactNode }) {
  const { slot, setHead } = useContext(AdminContext)
  useLayoutEffect(() => {
    setHead({ title, sub })
    return () => setHead(null)
  }, [title, sub, setHead])
  return slot && children ? createPortal(children, slot) : null
}

/** The admin page area's scrolling element (the design's #sbody), for pages that scroll to a section. */
export const useAdminScroller = () => useContext(AdminContext).scroller

/** The layout route's component: top bar, the settings list, then the page. */
export function AdminShell() {
  const { pathname } = useLocation()
  const sidebar = useSidebar()
  const tab = tabForPath(pathname)
  const [head, setHead] = useState<Head | null>(null)
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const [scroller, setScroller] = useState<HTMLElement | null>(null)
  const { current: ws, loading } = useWorkspaces()
  const navigate = useNavigate()
  // Only owners and admins reach the console (the server refuses its data
  // to anyone else too).
  const allowed = !ws || ws.role === 'owner' || ws.role === 'admin'
  useEffect(() => {
    if (!loading && ws && !allowed) void navigate({ to: '/chat', replace: true })
  }, [loading, ws, allowed, navigate])
  // One person's own plan and invoices are in Settings; these pages count seats.
  const own = ws?.kind === 'personal' && ['org', 'plan', 'billing'].includes(tab.id)
  useEffect(() => {
    if (own) void navigate({ to: '/settings', search: { section: tab.id === 'plan' ? 'usage' : tab.id === 'billing' ? 'billing' : 'account' }, replace: true })
  }, [own, tab.id, navigate])
  // A new admin page opens at its top, as a new page does in the design.
  useEffect(() => scroller?.scrollTo({ top: 0, behavior: 'instant' }), [pathname, scroller])
  return (
    <AdminContext.Provider value={{ slot, setHead, scroller }}>
      <div className="kit kpage adm">
        <div className="top">
          <button type="button" className="iconbtn menu" aria-label="Open sidebar" onClick={sidebar.show}>
            <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
              <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h7" />
            </svg>
          </button>
          <Link className="iconbtn back" to="/chat" aria-label="Back to tasks">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden>
              <path d="M10 3.5L5.5 8l4.5 4.5" />
            </svg>
          </Link>
          <div className="title">
            <b>
              {head?.title ?? 'Settings'}
            </b>
            <small>{head?.sub ?? `${ws?.name ?? ''} · ${tab.label}`}</small>
          </div>
          <div ref={setSlot} style={{ display: 'contents' }} />
        </div>
        <SettingsBody>
          <div className="sbody" ref={setScroller}>{allowed && <Outlet />}</div>
        </SettingsBody>
      </div>
    </AdminContext.Provider>
  )
}
