import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * A popover's open state. Closes on a click outside it or on Escape; the
 * Escape is marked as used so it doesn't also stop the running reply.
 */
export function useMenu() {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])
  const onKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (!open) return
      // Up and down go through the choices, from the search field too.
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const all = [...(ref.current?.querySelectorAll<HTMLElement>('.pop input, .pop .opt:not(:disabled)') ?? [])]
        if (all.length === 0) return
        e.preventDefault()
        const at = all.indexOf(document.activeElement as HTMLElement)
        const to = at < 0 ? 0 : (at + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length
        all[to]?.focus()
        return
      }
      if (e.key !== 'Escape') return
      e.preventDefault()
      setOpen(false)
    },
    [open],
  )
  return { open, setOpen, ref, onKeyDown }
}
