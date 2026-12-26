import '@/app/ui-kit/kit.css'
import './team-base.css'
// Pieces the team pages' designs (board, inbox, analytics, share, palette)
// share and the ui-kit doesn't have yet: the "Preview a state" menu in the
// top bar, a pop menu that closes on an outside click or Escape, the toast
// that can hold a dot and bold words, the menu button and small icons.
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useSidebar } from '@/lib/sidebar'
import { KitLayer } from '@/app/ui-kit/layer'
import { DESIGN_TOOLS, type PreviewStates } from '@/app/ui-kit/preview'

/** A 16-unit stroke icon, as the designs draw them. */
export function Svg({ s = 16, w = 1.6, fill, children, className, style }: { s?: number; w?: number; fill?: boolean; children: ReactNode; className?: string; style?: React.CSSProperties }) {
  return (
    <svg
      className={className}
      style={style}
      width={s}
      height={s}
      viewBox="0 0 16 16"
      fill={fill ? 'currentColor' : 'none'}
      stroke={fill ? undefined : 'currentColor'}
      strokeWidth={fill ? undefined : w}
      aria-hidden="true"
    >
      {children}
    </svg>
  )
}

export const Check = ({ s = 13, className }: { s?: number; className?: string }) => (
  <Svg s={s} w={2} className={className}>
    <path d="M3.5 8.5l3 3 6-7" />
  </Svg>
)
export const MergedIc = ({ s = 14 }: { s?: number }) => (
  <Svg s={s} className="merged">
    <circle cx="4" cy="3.5" r="1.6" />
    <circle cx="4" cy="12.5" r="1.6" />
    <circle cx="12" cy="8" r="1.6" />
    <path d="M4 5v6M4 5.5c0 2.5 2 2.5 6.4 2.5" />
  </Svg>
)
export const WarnIc = ({ s = 16, w = 1.6 }: { s?: number; w?: number }) => (
  <Svg s={s} w={w}>
    <path d="M8 2l6.5 11.5h-13z" />
    <path d="M8 6.5v3M8 11.5h.01" />
  </Svg>
)
export const CloseIc = () => (
  <Svg>
    <path d="M4 4l8 8M12 4l-8 8" />
  </Svg>
)

/** The top bar's menu button: opens the sidebar (a drawer on phones, or when hidden). */
export function MenuButton() {
  const sidebar = useSidebar()
  return (
    <button type="button" className="iconbtn menu" aria-label="Open sidebar" onClick={sidebar.show}>
      <Svg s={18}>
        <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h7" />
      </Svg>
    </button>
  )
}

/**
 * A pop menu's open state. It closes on a click outside `ref` (the wrapper
 * holding the button and the menu) or on Escape.
 */
export function usePop<T extends HTMLElement = HTMLDivElement>(): [boolean, (o: boolean | ((o: boolean) => boolean)) => void, RefObject<T | null>] {
  const [open, setOpen] = useState(false)
  const ref = useRef<T>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('click', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('click', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])
  return [open, setOpen, ref]
}

/**
 * The designs' "Preview a state" menu: the ⋯ button in the top bar, for
 * reviewing a page's states. The state itself lives in ?state= (see
 * usePreview in the ui-kit), so a link can open a page in one state.
 * `onPick` runs on every pick, also of the state already shown, so a page
 * can start that state over as the design does.
 */
export function StateMenu<K extends string>(props: { states: PreviewStates<K>; onPick: (k: K) => void }) {
  // A design tool: only in development.
  return DESIGN_TOOLS ? <StateMenuInner {...props} /> : null
}

function StateMenuInner<K extends string>({ states, onPick }: { states: PreviewStates<K>; onPick: (k: K) => void }) {
  const [open, setOpen, ref] = usePop()
  return (
    <div style={{ position: 'relative' }} ref={ref}>
      <button
        type="button"
        className="iconbtn"
        aria-label="Preview a state"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <Svg fill>
          <circle cx="3.5" cy="8" r="1.3" />
          <circle cx="8" cy="8" r="1.3" />
          <circle cx="12.5" cy="8" r="1.3" />
        </Svg>
      </button>
      <div className={'pop r' + (open ? ' open' : '')} role="menu">
        <div className="lab">Preview a state</div>
        {states.map(([k, l]) => (
          <button
            key={k}
            type="button"
            className="opt"
            role="menuitem"
            onClick={() => {
              setOpen(false)
              onPick(k)
            }}
          >
            {l}
          </button>
        ))}
      </div>
    </div>
  )
}

/**
 * The designs' toast: one dark line at the bottom centre, 2.6 seconds unless
 * told otherwise. Unlike the ui-kit's it can hold a dot and bold words.
 *
 *   const [toastNode, toast] = useRichToast()
 *   toast(<><span className="dotg" /><span>Tester finished <b>…</b></span></>, 3600)
 */
export function useRichToast() {
  const [msg, setMsg] = useState<{ body: ReactNode; n: number } | null>(null)
  const [on, setOn] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const toast = useCallback((body: ReactNode, ms = 2600) => {
    setMsg((m) => ({ body, n: (m?.n ?? 0) + 1 }))
    requestAnimationFrame(() => requestAnimationFrame(() => setOn(true)))
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setOn(false), ms)
  }, [])
  const node = msg && (
    <KitLayer>
      <div className="kit tbase-toast">
        <div className={'toast' + (on ? ' on' : '')} role="status" aria-live="polite">
          {typeof msg.body === 'string' ? <span>{msg.body}</span> : msg.body}
        </div>
      </div>
    </KitLayer>
  )
  return [node, toast] as const
}

/** True when a key press is typing into a field (so page shortcuts stay quiet). */
export const isTyping = (e: KeyboardEvent) => {
  const t = e.target as HTMLElement | null
  return !!t?.matches?.('input,textarea,select,[contenteditable=true]')
}
