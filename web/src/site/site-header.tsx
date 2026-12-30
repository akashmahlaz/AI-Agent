import './site.css'
import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { getToken } from '@/lib/api'
import { NAME } from '@/lib/brand'
import { MENU } from './nav'

export function SiteLogo() {
  return (
    <Link to="/" className="logo">
      <i aria-hidden="true" />
      <span>{NAME}</span>
    </Link>
  )
}

/** The public site's header: logo, main menu, then Log in and Start building, or the way back to work for who is signed in. */
export function SiteHeader({ solid = false }: { solid?: boolean }) {
  const [open, setOpen] = useState(false)
  const signedIn = !!getToken()
  const links = MENU.map((m) => (
    <Link key={m.to} to={m.to} activeProps={{ 'aria-current': 'page' }} onClick={() => setOpen(false)}>
      {m.label}
    </Link>
  ))
  return (
    <header className={solid ? 'site-header solid' : 'site-header'}>
      <div className="wrap">
        <nav className="site-nav" aria-label="Main">
          <SiteLogo />
          <div className="menu">{links}</div>
          <div className="right">
            {signedIn ? (
              <Link className="btn" to="/chat">
                Dashboard
              </Link>
            ) : (
              <>
                <Link className="btn ghost" to="/login">
                  Log in
                </Link>
                <Link className="btn" to="/signup">
                  Start building
                </Link>
              </>
            )}
            <button className="burger" aria-label="Open menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
              <svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6">
                <path d="M2.5 5h11M2.5 11h11" />
              </svg>
            </button>
          </div>
        </nav>
      </div>
      <div className={open ? 'mobile-menu open' : 'mobile-menu'}>
        {links}
        <Link to={signedIn ? '/chat' : '/login'} onClick={() => setOpen(false)}>
          {signedIn ? 'Dashboard' : 'Log in'}
        </Link>
      </div>
    </header>
  )
}
