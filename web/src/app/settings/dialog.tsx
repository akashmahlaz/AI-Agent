// The design's confirm dialog: a native <dialog> opened with showModal, so
// focus, Escape and the backdrop behave as the browser does them.
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import s from './settings.module.css'

export type Action = [label: string, value: string, cls?: 'pri' | 'redfill']

export interface DialogSpec {
  title: string
  text?: string
  body?: ReactNode
  actions?: Action[]
  /** Return false to keep the dialog open, for example to show an error. */
  onSubmit?: (value: string) => boolean | void
}

export function Dialog({ spec, onClose }: { spec: DialogSpec | null; onClose: (value: string) => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    if (spec && d && !d.open) d.showModal()
  }, [spec])
  if (!spec) return null
  const submit = (e: FormEvent<HTMLFormElement>) => {
    const value = ((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value ?? ''
    if (spec.onSubmit?.(value) === false) e.preventDefault()
  }
  return (
    <dialog ref={ref} className={s.dialog} onClose={() => onClose(ref.current?.returnValue ?? '')}>
      <form method="dialog" onSubmit={submit}>
        <div className={s.dh}>
          <h3>{spec.title}</h3>
          <p>{spec.text}</p>
        </div>
        {spec.body && <div className={s.db}>{spec.body}</div>}
        <div className={s.df}>
          {(spec.actions ?? [['Close', 'cancel']]).map(([label, value, cls]) => (
            <button key={value + label} className={[s.btn, cls && s[cls]].filter(Boolean).join(' ')} value={value}>
              {label}
            </button>
          ))}
        </div>
      </form>
    </dialog>
  )
}

/** Opens one dialog at a time and resolves with the button pressed. */
export function useDialog() {
  const [spec, setSpec] = useState<DialogSpec | null>(null)
  const resolver = useRef<((v: string) => void) | null>(null)
  const open = useCallback((next: DialogSpec) => {
    setSpec(next)
    return new Promise<string>((r) => (resolver.current = r))
  }, [])
  const node = (
    <Dialog
      spec={spec}
      onClose={(v) => {
        setSpec(null)
        resolver.current?.(v)
        resolver.current = null
      }}
    />
  )
  /** Lets a flow change the open dialog in place (the API key reveal does). */
  return { open, node, update: setSpec }
}
