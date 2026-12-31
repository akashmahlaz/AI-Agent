import '@/app/ui-kit/kit.css'
import './admin.css'
// The admin console's shell, shared by every /admin page: the top bar
// ("Admin console", the breadcrumb, the page's buttons on the right) and the
// sticky 14-tab bar, above a scrolling page area. Each page renders only its
// own content, and fills the top bar with <AdminTop>.
import { Link, Outlet, useLocation, useNavigate } from '@tanstack/react-router'
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useSidebar } from '@/lib/sidebar'
import { useWorkspaces } from '@/app/org/workspace'
import { route } from '@/app/org/routes'
import { ADMIN_TABS, tabForPath } from './tabs'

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
 * - title: defaults to "Admin console".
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

/** What there is nobody to use on in a personal workspace. */
const TEAM_ONLY = new Set<string>(['workspaces', 'members', 'roles', 'sso', 'security', 'compliance'])

/** The layout route's component: top bar, tabs, then the page. */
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
  // One person's own plan and model keys are in Settings: these two pages
  // work with a team's seats and its shared keys only.
  const solo = ws?.kind === 'personal'
  const own = solo && (tab.id === 'billing' || tab.id === 'providers') ? tab.id : null
  useEffect(() => {
    if (own) void navigate({ to: '/settings', search: { section: own }, replace: true })
  }, [own, navigate])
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
          <div className="title">
            <b>
              <span className="shield">
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden>
                  <path d="M8 1.8l5 2v4c0 3.2-2.2 5.4-5 6.4-2.8-1-5-3.2-5-6.4v-4z" />
                </svg>
              </span>
              {head?.title ?? 'Admin console'}
            </b>
            <small>{head?.sub ?? `${ws?.name ?? ''} · ${tab.label}`}</small>
          </div>
          <div ref={setSlot} style={{ display: 'contents' }} />
        </div>
        <div className="sbody" ref={setScroller}>
          {/* The enterprise account has its own tab bar in place of the 14 (design: body tab "enterprise"). */}
          {tab.id !== 'workspaces' && <AdminTabs active={tab.id} members={ws?.members} />}
          {solo && TEAM_ONLY.has(tab.id) && (
            <div className="solo" role="note">
              <span>{ws.name} is just you. This page works with a team.</span>
              <Link className="btn sm" to="/workspace/new">
                Create a team
              </Link>
            </div>
          )}
          {allowed && !own && <Outlet />}
        </div>
      </div>
    </AdminContext.Provider>
  )
}

/** The 14 tabs. The active one comes from the route; on a phone the bar scrolls sideways. */
function AdminTabs({ active, members }: { active: string; members?: number }) {
  const bar = useRef<HTMLElement>(null)
  // Centre the active tab when the bar scrolls sideways (a phone), as the
  // designs do; on a wide screen nothing moves.
  useEffect(() => {
    const b = bar.current
    const a = b?.querySelector<HTMLElement>('[aria-current=page]')
    if (!b || !a || b.scrollWidth <= b.clientWidth) return
    b.scrollTo({ left: a.offsetLeft - (b.clientWidth - a.offsetWidth) / 2, behavior: 'instant' })
  }, [active])
  return (
    <nav className="atabs" aria-label="Admin console" ref={bar}>
      {ADMIN_TABS.map((t) => (
        // The router marks a link active (aria-current) for its sub-pages too,
        // so Overview (/admin) must match exactly.
        <Link key={t.id} to={route(t.to)} activeOptions={{ exact: t.id === 'org' }} aria-current={t.id === active ? 'page' : undefined}>
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
            {t.icon}
          </svg>
          {t.label}
          {t.id === 'members' && members !== undefined && <span className="ct">{members}</span>}
        </Link>
      ))}
    </nav>
  )
}
