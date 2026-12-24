import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import '@/site/site.css'
import './account.css'

/**
 * The account screens' own minimal top bar: the logo on the left and one
 * link on the right (log in, sign up, skip). `plain` drops the glass pill
 * around the right-hand text, as on the verify screen.
 */
export function AuBar({ children, plain = false }: { children: ReactNode; plain?: boolean }) {
  return (
    <header className={plain ? 'au-bar plain' : 'au-bar'}>
      <Link className="logo" to="/" aria-label="Home">
        <i aria-hidden="true" />
        <span>{NAME}</span>
      </Link>
      {children}
    </header>
  )
}

/** Wraps an account screen in the site's scoped styles, with its top bar. */
export function AccountPage({ bar, children }: { bar: ReactNode; children: ReactNode }) {
  return (
    <div className="site au">
      {bar}
      {children}
    </div>
  )
}
