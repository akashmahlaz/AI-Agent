import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react'

// The edge people drag to make a sidebar or a side panel wider or narrower.
// Each keeps its own width in this browser; a double click gives the usual
// one back. The width is a CSS variable, so dragging renders nothing.

export type Side = 'tasks' | 'preview' | 'review' | 'files' | 'thread'

/** The chat, and the page beside the sidebar, stay usable. */
const LEAVES = 340
const LEAST: Record<Side, number> = { tasks: 200, preview: 320, review: 360, files: 360, thread: 360 }
const store = (k: Side) => `lc-width-${k}`
const name = (k: Side) => `--w-${k}`

function read(k: Side): number | null {
  try {
    return Number(localStorage.getItem(store(k))) || null
  } catch {
    return null
  }
}

function show(k: Side, px: number | null) {
  const s = document.documentElement.style
  if (px) s.setProperty(name(k), `${px}px`)
  else s.removeProperty(name(k))
}

export function Grip({ of, label }: { of: Side; label: string }) {
  const el = useRef<HTMLDivElement>(null)
  const left = of !== 'tasks'
  const drag = useRef<{ x: number; w: number } | null>(null)
  const width = () => Math.round(el.current!.parentElement!.getBoundingClientRect().width)
  const most = () => {
    const box = el.current!.parentElement!
    return Math.round(left ? box.parentElement!.getBoundingClientRect().width - LEAVES : Math.min(520, innerWidth - LEAVES))
  }

  const tell = (px: number) => el.current?.setAttribute('aria-valuenow', String(px))
  const put = (px: number, keep: boolean) => {
    const w = Math.round(Math.max(LEAST[of], Math.min(px, most())))
    show(of, w)
    tell(w)
    if (!keep) return
    try {
      localStorage.setItem(store(of), String(w))
    } catch {
      // It lasts until the page is closed.
    }
  }
  useEffect(() => {
    show(of, read(of))
    tell(width())
  }, [of])

  const stop = (e: PointerEvent) => {
    if (!drag.current) return
    put(drag.current.w + (e.clientX - drag.current.x) * (left ? -1 : 1), true)
    drag.current = null
    document.documentElement.classList.remove('gripping')
  }
  return (
    <div
      ref={el}
      className={left ? 'grip' : 'grip end'}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={LEAST[of]}
      tabIndex={0}
      title="Drag to resize. Double-click for the usual width"
      onPointerDown={(e) => {
        if (e.button) return
        e.preventDefault()
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { x: e.clientX, w: width() }
        // Frames would swallow the pointer, and transitions lag behind it.
        document.documentElement.classList.add('gripping')
      }}
      onPointerMove={(e) => drag.current && put(drag.current.w + (e.clientX - drag.current.x) * (left ? -1 : 1), false)}
      onPointerUp={stop}
      onPointerCancel={stop}
      onDoubleClick={() => {
        show(of, null)
        try {
          localStorage.removeItem(store(of))
        } catch {
          // Nothing was kept.
        }
        tell(width())
      }}
      onKeyDown={(e: KeyboardEvent) => {
        const way = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
        if (!way) return
        e.preventDefault()
        put(width() + way * (left ? -1 : 1) * (e.shiftKey ? 80 : 20), true)
      }}
    />
  )
}
