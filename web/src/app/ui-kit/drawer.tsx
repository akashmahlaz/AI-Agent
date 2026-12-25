import { useEffect, useRef, type ReactNode } from 'react'
import { cx } from './cx'
import { KitLayer } from './layer'

/**
 * The design's side drawer and its scrim.
 * - variant "panel" (members): slides over the page area. Put it inside a
 *   positioned element (the admin shell's page area already is one).
 * - variant "overlay" (audit log): fixed to the window, drawn in the body
 *   layer. `scrim` decides whether the dimmed backdrop shows (the audit log
 *   shows it only under 1100px).
 * Escape closes it (unless a dialog is open), focus moves into it on open,
 * and it is inert while closed. Put the page's own head, body and foot in it.
 *
 *   <Drawer open={id != null} onClose={close} label="Member details">
 *     <div className="dwh">…</div>
 *   </Drawer>
 */
export function Drawer({
  open,
  onClose,
  label,
  variant = 'panel',
  scrim = true,
  className,
  children,
}: {
  open: boolean
  onClose: () => void
  label: string
  variant?: 'panel' | 'overlay'
  scrim?: boolean
  className?: string
  children: ReactNode
}) {
  const ref = useRef<HTMLElement>(null)
  const closeRef = useRef(onClose)
  useEffect(() => {
    closeRef.current = onClose
  })
  useEffect(() => {
    if (!open) return
    const back = document.activeElement as HTMLElement | null
    const t = setTimeout(() => ref.current?.querySelector<HTMLElement>('button, [href], input, select, textarea')?.focus(), 50)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) closeRef.current()
    }
    addEventListener('keydown', onKey)
    return () => {
      clearTimeout(t)
      removeEventListener('keydown', onKey)
      back?.focus?.()
    }
  }, [open])
  const overlay = variant === 'overlay'
  const node = (
    <>
      <div className={cx('kscrim', overlay && 'overlay', open && scrim && 'on')} onClick={onClose} aria-hidden />
      <aside ref={ref} className={cx('drawer', overlay && 'overlay', open && 'on', className)} aria-label={label} aria-hidden={!open} inert={!open}>
        {children}
      </aside>
    </>
  )
  return overlay ? <KitLayer>{node}</KitLayer> : node
}
