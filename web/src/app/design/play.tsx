// The screens as a working prototype, for the canvas and the public link:
// one screen in full, a list of every screen above it, Fit or Fill, and the
// whole window. Fields take typing, and anything with data-go (or a link to
// "#<screen>", or a form's submit) goes to that screen. The page still runs
// no script; this listens from outside.
import { useEffect, useRef, useState } from 'react'
import * as Ic from '@/components/icons'
import type { Artboard, Tweak } from '@/lib/design'
import { prepare } from './frame'
import './play.css'

export interface Playable {
  title: string
  artboards: Artboard[]
  tweaks: Tweak[]
}

export const Expand = ({ s = 14 }: { s?: number | string }) => (
  <svg width={s} height={s} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M9.5 2.5h4v4M13.5 2.5l-4.5 4.5M6.5 13.5h-4v-4M2.5 13.5L7 9" />
  </svg>
)

/** The screens in the canvas's order: row by row. */
export function rowsOf(boards: Artboard[]): { label: string; boards: Artboard[] }[] {
  const rows: { label: string; boards: Artboard[] }[] = []
  for (const a of boards) {
    const label = a.group?.trim() ?? ''
    const row = rows.find((r) => r.label === label)
    if (row) row.boards.push(a)
    else rows.push({ label, boards: [a] })
  }
  return rows
}

const typing = (el: Element | null | undefined) => !!el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || (el as HTMLElement).isContentEditable)

export function Play({
  design,
  pages,
  systemTokens,
  start,
  onClose,
  back = 'Back to the canvas',
  onScreen,
}: {
  design: Playable
  pages: Record<string, string>
  systemTokens?: Record<string, string>
  start: string
  onClose: () => void
  back?: string
  /** The screen on show changed. */
  onScreen?: (id: string) => void
}) {
  const [trail, setTrail] = useState([start])
  const [fill, setFill] = useState(false)
  const [full, setFull] = useState(false)
  const [list, setList] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const [room, setRoom] = useState({ w: 0, h: 0 })
  const cur = trail[trail.length - 1] ?? start
  const a = design.artboards.find((b) => b.id === cur) ?? design.artboards[0]
  const rows = rowsOf(design.artboards)
  const order = rows.flatMap((r) => r.boards)
  const at = order.findIndex((b) => b.id === a?.id)

  useEffect(() => {
    const el = stage.current
    if (!el) return
    const ro = new ResizeObserver(() => setRoom({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  useEffect(() => {
    const on = () => setFull(document.fullscreenElement === root.current)
    document.addEventListener('fullscreenchange', on)
    return () => document.removeEventListener('fullscreenchange', on)
  }, [])
  const shown = useRef(onScreen)
  shown.current = onScreen
  useEffect(() => shown.current?.(cur), [cur])

  const go = (to: string | undefined | null) => {
    const id = to?.replace(/^#/, '')
    if (id && id !== cur && design.artboards.some((b) => b.id === id)) setTrail((t) => [...t, id])
  }
  const step = (n: number) => go(order[at + n]?.id)
  const whole = () => void (document.fullscreenElement ? document.exitFullscreen() : root.current?.requestFullscreen?.())?.catch(() => {})

  // Arrows step through the screens, F takes the whole window, Escape goes
  // back. The same keys work after a click inside the screen.
  const keys = useRef((_e: KeyboardEvent) => {})
  keys.current = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const doc = (e.target as Node | null)?.ownerDocument
    if (e.key === 'Escape') {
      if (list) setList(false)
      else onClose()
    } else if (typing(doc?.activeElement) || (list && e.key.startsWith('Arrow'))) return
    else if (e.key === 'ArrowRight') step(1)
    else if (e.key === 'ArrowLeft') step(-1)
    else if (e.key.toLowerCase() === 'f') whole()
    else return
    e.preventDefault()
    e.stopPropagation()
  }
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e)
    window.addEventListener('keydown', on, true)
    return () => window.removeEventListener('keydown', on, true)
  }, [])
  useEffect(() => {
    if (!list) return
    root.current?.querySelector<HTMLElement>('.dzp-list [aria-current]')?.focus()
    const close = (e: PointerEvent) => !(e.target as HTMLElement).closest('.dzp-pick') && setList(false)
    document.addEventListener('pointerdown', close, true)
    // A click inside the screen is another document's: it shows here as a lost focus.
    const blur = () => setList(false)
    window.addEventListener('blur', blur)
    return () => {
      document.removeEventListener('pointerdown', close, true)
      window.removeEventListener('blur', blur)
    }
  }, [list])
  if (!a) return null

  const next = () => a.links?.[0]?.to
  const wire = (doc: Document | null) => {
    if (!doc) return
    doc.addEventListener('keydown', (e) => keys.current(e), true)
    doc.addEventListener(
      'click',
      (e) => {
        const t = e.target as Element | null
        const hit = t?.closest?.('[data-go]') as HTMLElement | null
        if (hit) {
          e.preventDefault()
          return go(hit.dataset.go)
        }
        const link = t?.closest?.('a[href]') as HTMLAnchorElement | null
        if (link) {
          e.preventDefault()
          return go(link.getAttribute('href'))
        }
        // A button with no target: the screen's main way on.
        const btn = t?.closest?.('button, [role=button]') as HTMLElement | null
        if (btn && !btn.closest('form') && (btn.getAttribute('type') ?? 'submit') === 'submit') go(next())
      },
      true,
    )
    doc.addEventListener(
      'submit',
      (e) => {
        e.preventDefault()
        const f = e.target as HTMLFormElement
        go(f.dataset.go ?? (e as SubmitEvent).submitter?.getAttribute('data-go') ?? next())
      },
      true,
    )
  }
  const phone = a.device === 'mobile' || a.width <= 480
  // Fit shows the whole screen; Fill takes the width and scrolls the rest.
  const pad = phone && !fill ? 28 : 0
  const z = fill ? Math.min(room.w / a.width, 2) : Math.min((room.w - pad * 2) / a.width, (room.h - pad * 2) / a.height, 1)
  const h = fill ? room.h / (z || 1) : a.height

  return (
    <div className={`dzp${fill ? ' fill' : ''}`} ref={root} onPointerDown={(e) => e.stopPropagation()}>
      <div className="dzp-bar">
        <button type="button" onClick={onClose} aria-label={back} title={`${back} (Esc)`}>
          <Ic.ChevL s={14} />
        </button>
        <div className="dzp-pick">
          <button type="button" className="name" aria-haspopup="menu" aria-expanded={list} onClick={() => setList((o) => !o)}>
            <b>{a.name}</b>
            <Ic.ChevD />
          </button>
          {list && (
            <div
              className="dzp-list"
              role="menu"
              aria-label="Screens"
              onKeyDown={(e) => {
                if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
                e.preventDefault()
                const all = [...e.currentTarget.querySelectorAll('button')]
                all[(all.indexOf(document.activeElement as HTMLButtonElement) + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus()
              }}
            >
              {rows.map((r) => (
                <div key={r.label} role="group" aria-label={r.label || undefined}>
                  {rows.length > 1 && <p>{r.label || 'More screens'}</p>}
                  {r.boards.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      role="menuitem"
                      aria-current={b.id === a.id || undefined}
                      onClick={() => {
                        setList(false)
                        go(b.id)
                      }}
                    >
                      <span>{b.name}</span>
                      {b.id === a.id && <Ic.Check s={13} />}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
        <span className="sp" />
        {order.length > 1 && (
          <span className="dzp-step">
            <button type="button" onClick={() => step(-1)} disabled={at <= 0} aria-label="Previous screen" title="Previous screen (←)">
              <Ic.ChevL s={13} />
            </button>
            <small>
              {at + 1} / {order.length}
            </small>
            <button type="button" onClick={() => step(1)} disabled={at >= order.length - 1} aria-label="Next screen" title="Next screen (→)">
              <Ic.ChevR s={13} />
            </button>
          </span>
        )}
        <button type="button" onClick={() => setTrail([start])} disabled={trail.length < 2} aria-label="Start over" title="Start over">
          <Ic.Retry s={15} />
        </button>
        <span className="dzp-size" role="group" aria-label="Size">
          <button type="button" aria-pressed={!fill} onClick={() => setFill(false)} title="Show the whole screen">
            Fit
          </button>
          <button type="button" aria-pressed={fill} onClick={() => setFill(true)} title="Use the full width and scroll">
            Fill
          </button>
        </span>
        <button type="button" onClick={whole} aria-pressed={full} aria-label="Full screen" title="Full screen (F)">
          <Expand s={15} />
        </button>
      </div>
      <div className="dzp-stage" ref={stage}>
        {room.w > 0 && (
          <div key={cur} className={`dzp-device${phone && !fill ? ' phone' : ''}`} style={{ width: a.width * z, height: h * z }}>
            <iframe
              title={a.name}
              sandbox="allow-same-origin allow-forms"
              srcDoc={prepare(pages[a.id] ?? '', design.tweaks, systemTokens)}
              width={a.width}
              height={h}
              style={{ transform: `scale(${z})` }}
              onLoad={(e) => wire(e.currentTarget.contentDocument)}
            />
          </div>
        )}
      </div>
    </div>
  )
}
