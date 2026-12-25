// /states: the main window's error and empty states, shown in place inside
// the app (site/states.html). A switcher bar (part of the gallery, not the
// product) picks a state; #failed, #hours… open one directly. Each state is
// a real component from web/src/app/states.
import { Fragment, useCallback, useEffect, useRef } from 'react'
import { useLocation, useNavigate } from '@tanstack/react-router'
import { useSidebar } from '@/lib/sidebar'
import { useToast } from '@/app/ui-kit/toast'
import { STATE_GROUPS, StatesRoot, type StateId } from '@/app/states'
import { Icon } from '@/app/states/icons'
import s from '@/app/states/states.module.css'
import g from './states-gallery.module.css'

const SEQ = STATE_GROUPS.flatMap(([, list]) => list)
const isId = (v: string): v is StateId => SEQ.some((x) => x.id === v)
const KIND: Record<string, string> = { err: g['k-err']!, limit: g['k-limit']!, conn: g['k-conn']!, access: g['k-access']!, empty: g['k-empty']! }

export function StatesPage() {
  const navigate = useNavigate()
  const hash = useLocation({ select: (l) => l.hash })
  const id: StateId = isId(hash) ? hash : SEQ[0]!.id
  const i = SEQ.findIndex((x) => x.id === id)
  const entry = SEQ[i]!
  const sidebar = useSidebar()
  const [toastNode, toast] = useToast()
  const chips = useRef<HTMLDivElement>(null)

  const show = useCallback((next: StateId) => void navigate({ to: '/states', hash: next, replace: true }), [navigate])
  const step = useCallback((d: number) => show(SEQ[(i + d + SEQ.length) % SEQ.length]!.id), [i, show])

  // Arrow keys step through the states (not while typing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input,textarea,select,dialog')) return
      if (e.key === 'ArrowRight') step(1)
      if (e.key === 'ArrowLeft') step(-1)
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [step])

  // Keep the chosen chip in view.
  useEffect(() => {
    chips.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [id])

  const State = entry.Component
  return (
    <StatesRoot className={g.page}>
      <div className={g.gal} role="toolbar" aria-label="Choose a state to preview">
        <span className={g.gl}>
          <i />
          States
        </span>
        <div className={g.chips} ref={chips}>
          {STATE_GROUPS.map(([kind, list], n) => (
            <Fragment key={kind}>
              {n > 0 && <span className={g.dv} />}
              {list.map((x) => (
                <button key={x.id} type="button" aria-pressed={x.id === id} onClick={() => show(x.id)}>
                  <b className={KIND[kind]} />
                  {x.label}
                </button>
              ))}
            </Fragment>
          ))}
        </div>
        <div className={g.nx}>
          <button type="button" className={s.iconbtn} aria-label="Previous state" onClick={() => step(-1)}>
            <Icon n="chevl" />
          </button>
          <span>
            {i + 1} / {SEQ.length}
          </span>
          <button type="button" className={s.iconbtn} aria-label="Next state" onClick={() => step(1)}>
            <Icon n="chevr" />
          </button>
        </div>
      </div>
      <div className={g.stage}>
        {/* Each visit starts the state fresh, as in the design. */}
        <State key={id} onMenu={sidebar.show} toast={toast} />
      </div>
      {toastNode}
    </StatesRoot>
  )
}
