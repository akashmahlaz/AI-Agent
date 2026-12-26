// The ⌘K palette's host, mounted once by the app layout (routes/_app.tsx):
// it owns whether the palette is open, opens it on ⌘K / Ctrl K (which
// toggles) and on "/" when not typing, and gives the sidebar's search row
// `usePalette().open()`. The palette itself (palette.tsx and its CSS) loads
// on first open, so pages don't pay for it.
//
// ?palette=<state> on any signed-in page opens it in one of the design's
// preview states (suggest, search, task, nested, none, offline, loading,
// closed), as the design's "Preview a state" menu does.
import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { PaletteState } from './states'

const Palette = lazy(() => import('./palette'))

type Api = { open: () => void; close: () => void; toggle: () => void }
const Ctx = createContext<Api>({ open: () => {}, close: () => {}, toggle: () => {} })
export const usePalette = () => useContext(Ctx)

const typing = (t: EventTarget | null) => !!(t as HTMLElement | null)?.matches?.('input,textarea,select,[contenteditable=true]')

export function PaletteHost({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  // Loaded once it has been opened; then it stays mounted (closed, inert)
  // so what was typed is still there next time, as in the design.
  const [loaded, setLoaded] = useState(false)
  const [preview, setPreview] = useState<{ state: PaletteState; n: number }>()

  const api = useMemo<Api>(
    () => ({
      open: () => {
        setLoaded(true)
        setOpen(true)
      },
      close: () => setOpen(false),
      toggle: () => {
        setLoaded(true)
        setOpen((o) => !o)
      },
    }),
    [],
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        api.toggle()
      } else if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !typing(e.target) && !document.querySelector('dialog[open]')) {
        e.preventDefault()
        api.open()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [api])

  // A link with ?palette=<state> opens the palette in that state.
  useEffect(() => {
    let s: string | null = null
    try {
      s = new URLSearchParams(location.search).get('palette')
    } catch {
      /* no location: nothing to preview */
    }
    // A design tool: only in development.
    if (!s || !import.meta.env.DEV) return
    setPreview({ state: s as PaletteState, n: 1 })
    setLoaded(true)
    setOpen(true)
  }, [])

  const onPreview = useCallback((state: PaletteState) => setPreview((p) => ({ state, n: (p?.n ?? 0) + 1 })), [])

  return (
    <Ctx.Provider value={api}>
      {children}
      {loaded && (
        <Suspense fallback={null}>
          <Palette open={open} onOpen={api.open} onClose={api.close} preview={preview} onPreview={onPreview} />
        </Suspense>
      )}
    </Ctx.Provider>
  )
}
