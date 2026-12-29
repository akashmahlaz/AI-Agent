import '@/app/ui-kit/kit.css'
import './admin.css'
// The admin console's shell, shared by every /admin page: the top bar
// ("Admin console", the breadcrumb, the page's buttons on the right) and the
// sticky bar of six groups with the open group's pages under it, above a
// scrolling page area. Each page renders only its
// own content, and fills the top bar with <AdminTop>.
import { Link, Outlet, useLocation, useNavigate } from '@tanstack/react-router'
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useSidebar } from '@/lib/sidebar'
import { useWorkspaces } from '@/app/org/workspace'
import { route } from '@/app/org/routes'
import { ADMIN_GROUPS, ADMIN_TABS, tabForPath, tabsOf, type AdminTab } from './tabs'
import { cx } from '@/app/ui-kit/cx'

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
  // One person's own plan and invoices are in Settings; these pages count seats.
  const own = ws?.kind === 'personal' && tab.group === 'billing'
  useEffect(() => {
    if (own) void navigate({ to: '/settings', search: { section: tab.id === 'plan' ? 'usage' : 'billing' }, replace: true })
  }, [own, tab.id, navigate])
  // A new admin page opens at its top, as a new page does in the design.
  useEffect(() => scroller?.scrollTo({ top: 0, behavior: 'instant' }), [pathname, scroller])
  return (
    <AdminContext.Provider value={{ slot, setHead, scroller }}>
      <div className={cx('kit kpage adm', tabsOf(tab.group).length > 1 && 'two')}>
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
          {/* The enterprise account has its own tab bar in place of these (design: body tab "enterprise"). */}
          {tab.id !== 'workspaces' && <AdminTabs active={tab} members={ws?.members} />}
          {allowed && <Outlet />}
        </div>
      </div>
    </AdminContext.Provider>
  )
}

const Icon = ({ children }: { children: ReactNode }) => (
  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
    {children}
  </svg>
)

/** The groups, and the open group's pages under them. On a phone each row scrolls sideways. */
function AdminTabs({ active, members }: { active: AdminTab; members?: number }) {
  const bar = useRef<HTMLDivElement>(null)
  // Centre what is open when a row scrolls sideways (a phone); on a wide screen nothing moves.
  useEffect(() => {
    for (const row of bar.current?.querySelectorAll<HTMLElement>('nav') ?? []) {
      const a = row.querySelector<HTMLElement>('[aria-current]')
      if (a && row.scrollWidth > row.clientWidth) row.scrollTo({ left: a.offsetLeft - (row.clientWidth - a.offsetWidth) / 2, behavior: 'instant' })
    }
  }, [active])
  const pages = tabsOf(active.group)
  return (
    <div className="abar" ref={bar}>
      <nav className="atabs" aria-label="Admin console">
        {ADMIN_GROUPS.map((g) => (
          <Link key={g.id} to={route(tabsOf(g.id)[0]!.to)} activeOptions={{ exact: true }} aria-current={g.id === active.group ? 'true' : undefined}>
            <Icon>{ADMIN_TABS.find((t) => t.id === g.icon)!.icon}</Icon>
            {g.label}
          </Link>
        ))}
      </nav>
      {pages.length > 1 && (
        <nav className="asub" aria-label={ADMIN_GROUPS.find((g) => g.id === active.group)!.label}>
          {pages.map((t) => (
            <Link key={t.id} to={route(t.to)} activeOptions={{ exact: true }} aria-current={t.id === active.id ? 'page' : undefined}>
              {t.label}
              {t.id === 'members' && members !== undefined && <span className="ct">{members}</span>}
            </Link>
          ))}
          {/* Everything else a workspace connects has its own page, for everyone. */}
          {active.group === 'connections' && (
            <Link to="/integrations" className="out">
              GitHub, hosting and tools
            </Link>
          )}
        </nav>
      )}
    </div>
  )
}
