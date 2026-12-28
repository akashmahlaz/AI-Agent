// Moving between the New task page and a task without a jump. The message box
// is a new element on each page, so it notes where it was when a message is
// sent and glides from there to its new place.
let from: { box: DOMRect; at: number } | null = null
let design = 0

const FRESH = 8_000
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** Notes where the box is, as its message is sent. */
export function leaveFrom(el: Element | null) {
  from = el ? { box: el.getBoundingClientRect(), at: Date.now() } : null
}

/** Glides the box from where it was to where it is now. */
export function glideIn(el: HTMLElement | null) {
  const was = from
  if (!el || !was || Date.now() - was.at > FRESH) return
  const to = el.getBoundingClientRect()
  if (!to.width) return
  // The next page starts from here: at the same place, nothing moves.
  from = { box: to, at: was.at }
  const dx = was.box.left - to.left
  const dy = was.box.bottom - to.bottom
  if ((Math.abs(dx) < 2 && Math.abs(dy) < 2) || still()) return
  const wide = Math.abs(was.box.width - to.width) > 2
  // Bottom edges are matched, so a box of another height doesn't bounce.
  el.animate(
    [
      { transform: `translate(${dx}px, ${dy}px)`, ...(wide ? { width: `${was.box.width}px`, maxWidth: 'none' } : {}) },
      { transform: 'none', ...(wide ? { width: `${to.width}px`, maxWidth: 'none' } : {}) },
    ],
    { duration: 420, easing: 'cubic-bezier(.22, .8, .24, 1)' },
  )
}

/** The next task opens from the New task page's canvas. */
export const arriveNext = () => void (design = Date.now())
export function takeArrival(): boolean {
  const on = Date.now() - design < FRESH
  design = 0
  return on
}
