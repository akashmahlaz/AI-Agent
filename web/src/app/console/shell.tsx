import '@/app/ui-kit/kit.css'
import '@/app/settings/nav.css'
import './console.css'
// The console: running lovecode itself. People, plans, coupons, payments,
// lovecode's own models and the support queue. The server decides who may see
// it (users.role); this shell only keeps everyone else off an empty page.
import { Link, Outlet, useLocation } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState, type ReactNode } from 'react'
import { meQuery } from '@/lib/queries'
import { useSidebar } from '@/lib/sidebar'
import { Svg } from '@/app/settings/icons'

const PAGES: [to: string, label: string, icon: ReactNode][] = [
  ['/console', 'Overview', <path d="M2.5 13.5h11M4.5 11V8M8 11V4.5M11.5 11V6.5" />],
  ['/console/people', 'People', <><circle cx="8" cy="5.4" r="2.6" /><path d="M3 13.5c.6-2.8 2.6-4.2 5-4.2s4.4 1.4 5 4.2" /></>],
  ['/console/teams', 'Teams', <><circle cx="5.5" cy="6" r="2.2" /><circle cx="11" cy="6.5" r="1.8" /><path d="M1.8 13c.5-2.2 2-3.2 3.7-3.2S8.7 10.8 9.2 13M9.6 9.8c1.9-.4 3.9.4 4.6 3.2" /></>],
  ['/console/coupons', 'Coupons', <><path d="M2 5.5a1.5 1.5 0 011.5-1.5h9A1.5 1.5 0 0114 5.5V7a1 1 0 000 2v1.5a1.5 1.5 0 01-1.5 1.5h-9A1.5 1.5 0 012 10.5V9a1 1 0 000-2z" /><path d="M9.5 4.5v1.3M9.5 7.4v1.3M9.5 10.2v1.3" /></>],
  ['/console/payments', 'Payments', <><rect x="1.8" y="3.5" width="12.4" height="9" rx="2" /><path d="M1.8 6.5h12.4M4.5 10h2.5" /></>],
  ['/console/models', 'lovecode models', <path d="M8 1.8l1.6 4.6 4.6 1.6-4.6 1.6L8 14.2l-1.6-4.6L1.8 8l4.6-1.6z" />],
  ['/console/activity', 'Activity', <><path d="M4 2.5h6l2.5 2.5v8.5H4z" /><path d="M6 7h4.5M6 9.5h4.5" /></>],
  ['/support/staff', 'Support queue', <><circle cx="8" cy="8" r="6" /><circle cx="8" cy="8" r="2.5" /></>],
]

export function ConsoleShell() {
  const pathname = useLocation().pathname.replace(/\/+$/, '')
  const sidebar = useSidebar()
  const me = useQuery(meQuery)
  const [shown, setShown] = useState(false)
  const [scroller, setScroller] = useState<HTMLElement | null>(null)
  const here = PAGES.find((p) => p[0] === pathname) ?? PAGES[0]!
  useEffect(() => {
    setShown(false)
    scroller?.scrollTo({ top: 0, behavior: 'instant' })
  }, [pathname, scroller])
  const admin = me.data?.role === 'admin'
  return (
    <div className="kit kpage cs">
      <div className="top">
        <button type="button" className="iconbtn menu" aria-label="Open sidebar" onClick={sidebar.show}>
          <Svg>
            <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h7" />
          </Svg>
        </button>
        <div className="title">
          <b>{admin ? 'Console' : 'No such page'}</b>
          <small>{admin ? `lovecode · ${here[1]}` : 'This address doesn’t lead anywhere.'}</small>
        </div>
        <Link className="btn sm" to="/chat">
          Open the app
        </Link>
      </div>
      {admin && (
        <div className="set-body">
          <div className="set-side" onKeyDown={(e) => e.key === 'Escape' && setShown(false)}>
            <button type="button" className="set-now" aria-expanded={shown} onClick={() => setShown(!shown)}>
              <Svg>{here[2]}</Svg>
              {here[1]}
              <Svg className="chev">
                <path d="M4 6l4 4 4-4" />
              </Svg>
            </button>
            <nav className="set-nav" aria-label="Console">
              {PAGES.map(([to, label, icon]) => (
                <Link key={to} to={to as never} aria-current={to === here[0] ? 'page' : undefined} activeOptions={{ exact: true }} activeProps={{}}>
                  <Svg>{icon}</Svg>
                  {label}
                </Link>
              ))}
            </nav>
          </div>
          <div className="set-main">
            <div className="sbody" ref={setScroller}>
              <div className="wrap">
                <Outlet />
              </div>
            </div>
          </div>
        </div>
      )}
      {me.isSuccess && !admin && <div className="empty">Check the address, or go back to your tasks.</div>}
      {me.isError && <div className="empty">Your account didn’t load. Reload the page to try again.</div>}
    </div>
  )
}
