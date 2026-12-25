import { createPortal } from 'react-dom'
import type { ReactNode } from 'react'
import './kit.css'

/**
 * Renders fixed-position pieces (toast, preview bar, tooltips, the overlay
 * drawer) at the end of <body>, inside a `.kit` wrapper so kit.css applies.
 *
 * Why: a page root with `container-type` (the admin shell has one, for the
 * design's container queries) becomes the containing block of fixed
 * children, so a toast inside it would centre on the page area instead of
 * the window. The designs put these pieces on <body>; so does this.
 *
 *   <KitLayer><div className="tip on">…</div></KitLayer>
 */
export function KitLayer({ children }: { children: ReactNode }) {
  if (typeof document === 'undefined') return null
  return createPortal(<div className="kit kit-layer">{children}</div>, document.body)
}
