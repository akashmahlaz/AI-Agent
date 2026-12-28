import { useEffect, useId, useRef, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { cx } from './cx'

/**
 * The design's dialog: a native <dialog> opened with showModal (so focus,
 * Escape and the backdrop work as the browser does them), with the design's
 * head (.dh), body (.db) and foot (.df).
 *
 * Buttons in `actions` close the dialog with their `value` (a form with
 * method="dialog"), and onClose gets that value ('' for Escape).
 * Return false from onSubmit to keep it open, for example to show an error.
 *
 *   <Dialog open={open} title="Change role" sub="Meera Iyer · Payments" left="Takes effect on their next click."
 *     actions={<><button className="btn" value="cancel">Cancel</button><button className="btn pri" value="save">Change role</button></>}
 *     onSubmit={(v) => { if (v === 'save') save() }}
 *     onClose={() => setOpen(false)}>
 *     <div className="radios">…</div>
 *   </Dialog>
 */
export function Dialog({
  open,
  onClose,
  onSubmit,
  title,
  sub,
  left,
  actions,
  children,
  wide,
  className,
  noValidate,
}: {
  open: boolean
  onClose: (value: string) => void
  onSubmit?: (value: string, e: FormEvent<HTMLFormElement>) => boolean | void
  title: ReactNode
  sub?: ReactNode
  /** Small text at the left of the foot (.df .lft). */
  left?: ReactNode
  actions?: ReactNode
  /** The body (.db). Leave it out for a dialog with no body. */
  children?: ReactNode
  /** 640px wide instead of 520px. */
  wide?: boolean
  className?: string
  noValidate?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])
  const submit = (e: FormEvent<HTMLFormElement>) => {
    const value = ((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value ?? ''
    if (onSubmit?.(value, e) === false) e.preventDefault()
  }
  // The browser would press the first button, which is Cancel or Delete.
  const enter = (e: KeyboardEvent<HTMLFormElement>) => {
    if (e.key !== 'Enter' || e.defaultPrevented || e.nativeEvent.isComposing || !(e.target instanceof HTMLInputElement)) return
    e.preventDefault()
    e.currentTarget.querySelector<HTMLButtonElement>('.df .btn.pri, .df .btn.redfill')?.click()
  }
  return (
    <dialog ref={ref} className={cx(wide && 'wide', className)} aria-labelledby={id} onClose={() => onClose(ref.current?.returnValue ?? '')}>
      {open && (
        <form method="dialog" onSubmit={submit} onKeyDown={enter} noValidate={noValidate}>
          <div className="dh">
            <h3 id={id}>{title}</h3>
            {sub && <p>{sub}</p>}
          </div>
          {children && <div className="db">{children}</div>}
          {(actions || left) && (
            <div className="df">
              {left && <span className="lft">{left}</span>}
              {actions}
            </div>
          )}
        </form>
      )}
    </dialog>
  )
}
