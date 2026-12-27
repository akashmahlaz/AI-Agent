// Design mode's canvas, as approved on Dec 27 (four screens): Design turns
// the task into this canvas and the message box stays where it is. You
// describe, the designer draws here part by part, you change everything
// with a message or point at one part first, and you export the screens
// or hand them to the team. There is no chat in Design mode.
//
// Artboards render in sandboxed iframes without scripts. A transparent
// layer over each one takes the pointer and finds the element under it with
// elementFromPoint, so no script ever runs inside the page.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import * as Ic from '@/components/icons'
import { designQuery, designsQuery, type Artboard, type Design, type DraftBoard } from '@/lib/design'
import { asPrompt, bake, exportHtml, exportPdf, exportPng, exportZip } from './export'
import { CSP, prepare } from './frame'
import './design.css'

/** The part the person pointed at: the next message changes only it. */
export interface Point {
  aid: string
  selector: string
  label: string
  where: string
}

export interface StudioProps {
  conversationId: string
  slug: string | null
  busy: boolean
  /** Artboards being written right now, from the run's events. */
  drafts: Record<string, DraftBoard>
  /** What the person asked for, shown on the canvas. */
  brief: string
  /** What is typed in the box now: the waiting frame takes its shape. */
  typed: string
  point: Point | null
  onPoint: (p: Point | null) => void
  /** Screens ticked to build (null when not picking). */
  picking: string[] | null
  onPicking: (ids: string[] | null) => void
  /** The picked screens fly down into the task. */
  flying: boolean
}

interface Pos {
  a: Artboard
  draft?: DraftBoard
  x: number
  y: number
  h: number
}

const GAP = 120
const ROWGAP = 170
const LABEL = 56
/** A CSS path from <body>, for the designer to find the element. */
function cssPath(el: Element, body: HTMLElement): string {
  const parts: string[] = []
  let cur: Element | null = el
  while (cur && cur !== body) {
    const tag = cur.tagName.toLowerCase()
    const cls = [...cur.classList].slice(0, 2).map((c) => '.' + CSS.escape(c)).join('')
    const parent: Element | null = cur.parentElement
    const same = parent ? [...parent.children].filter((c) => c.tagName === cur!.tagName) : []
    parts.unshift(same.length > 1 ? `${tag}${cls}:nth-of-type(${same.indexOf(cur) + 1})` : tag + cls)
    cur = parent
  }
  return ['body', ...parts].join(' > ')
}

const INLINE = new Set(['SPAN', 'B', 'I', 'EM', 'STRONG', 'SMALL', 'SVG', 'PATH', 'CIRCLE', 'RECT', 'G', 'LINE', 'POLYLINE', 'BR', 'SUP', 'SUB'])
/** The part a click means: the nearest whole thing, not a word inside it. */
function partAt(el: Element, body: HTMLElement): HTMLElement | null {
  let cur: Element | null = el
  while (cur && cur !== body && INLINE.has(cur.tagName.toUpperCase()) && cur.parentElement && cur.parentElement !== body) cur = cur.parentElement
  return cur && cur !== body ? (cur as HTMLElement) : null
}
/** What a person calls the part: "the Pay button", "the title". */
function nameOf(el: HTMLElement): string {
  const text = (el.innerText || el.textContent || '').trim().replace(/\s+/g, ' ')
  const short = text.split(' ').slice(0, 4).join(' ')
  const tag = el.tagName
  if (tag === 'BUTTON' || (tag === 'A' && el.getAttribute('role') !== 'link') || el.getAttribute('role') === 'button') return short ? `The "${short}" button` : 'The button'
  if (/^H[1-3]$/.test(tag)) return short ? `The title "${short}"` : 'The title'
  if (tag === 'INPUT' || tag === 'TEXTAREA') return 'The field'
  if (tag === 'IMG') return 'The picture'
  if (tag === 'NAV') return 'The navigation'
  if (tag === 'HEADER') return 'The header'
  if (tag === 'FOOTER') return 'The footer'
  return short ? `"${short}${text.length > short.length ? '…' : ''}"` : 'This part'
}

export default function DesignStudio(p: StudioProps) {
  const { conversationId, busy, drafts, point, picking } = p
  const list = useQuery(designsQuery(conversationId, busy))
  const drawing = useMemo(() => Object.values(drafts).sort((a, b) => a.i - b.i), [drafts])
  const slug = p.slug ?? list.data?.designs[0]?.slug ?? drawing[0]?.slug ?? null
  // A design drawn for the first time isn't saved until its first screen is.
  const known = !!slug && !!list.data?.designs.some((d) => d.slug === slug)
  const full = useQuery({ ...designQuery(conversationId, slug ?? ''), enabled: known })
  const design = full.data?.design ?? null
  const pages = useMemo(() => full.data?.pages ?? {}, [full.data])

  // A newer copy on the server (the designer drew again): fetch it.
  const remoteAt = list.data?.designs.find((x) => x.slug === slug)?.updatedAt
  useEffect(() => {
    if (remoteAt && full.data && remoteAt !== full.data.design.updatedAt) void full.refetch()
  }, [remoteAt, full])

  // Screens in rows by group; a redrawn screen shows its draft in place.
  const mine = useMemo(() => drawing.filter((d) => d.slug === slug), [drawing, slug])
  const [heights, setHeights] = useState<Record<string, number>>({})
  const lay = useMemo(() => {
    const boards = design?.artboards ?? []
    const items: { a: Artboard; draft?: DraftBoard }[] = boards.map((a) => ({ a, draft: mine.find((d) => d.id === a.id) }))
    for (const d of mine) {
      if (!boards.some((a) => a.id === d.id)) items.push({ a: { id: d.id, name: d.name, device: d.device, width: d.width, height: d.height, group: d.group }, draft: d })
    }
    const rows: { label: string; items: typeof items }[] = []
    for (const it of items) {
      const g = it.a.group?.trim() ?? ''
      let row = rows.find((r) => r.label === g)
      if (!row) rows.push((row = { label: g, items: [] }))
      row.items.push(it)
    }
    const named = rows.length > 1
    const pos: Pos[] = []
    const labels: { label: string; y: number }[] = []
    let y = 0
    for (const r of rows) {
      if (named) {
        labels.push({ label: r.label || 'More screens', y })
        y += LABEL
      }
      let x = 0
      let rh = 0
      for (const it of r.items) {
        const h = it.draft ? it.a.height : Math.max(it.a.height, heights[it.a.id] ?? 0)
        pos.push({ ...it, x, y, h })
        x += it.a.width + GAP
        rh = Math.max(rh, h)
      }
      y += rh + ROWGAP
    }
    return { pos, labels }
  }, [design, mine, heights])
  const layout = lay.pos
  const worldW = Math.max(1, ...layout.map((q) => q.x + q.a.width))
  const worldH = Math.max(1, ...layout.map((q) => q.y + q.h))

  // The view: everything fits above the message box until you move it.
  const canvas = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ x: 0, y: 0, z: 0.4 })
  const moved = useRef(false)
  const fit = useCallback(() => {
    const box = canvas.current?.getBoundingClientRect()
    if (!box || !layout.length) return
    const z = Math.min((box.width - 120) / worldW, (box.height - 300) / worldH, 1)
    setView({ z, x: (box.width - worldW * z) / 2, y: Math.max(76, (box.height - 220 - worldH * z) / 2) })
  }, [layout.length, worldW, worldH])
  const fitted = useRef('')
  useEffect(() => {
    const key = `${slug}:${layout.length}:${Math.round(worldW)}:${Math.round(worldH)}`
    if (!layout.length || fitted.current === key || moved.current) return
    fitted.current = key
    requestAnimationFrame(fit)
  }, [slug, layout.length, worldW, worldH, fit])
  useEffect(() => {
    const c = canvas.current
    if (!c) return
    const onResize = () => !moved.current && fit()
    const ro = new ResizeObserver(onResize)
    ro.observe(c)
    // Wheel pans; ⌘/Ctrl and trackpad pinch zoom at the pointer.
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      moved.current = true
      if (e.ctrlKey || e.metaKey) {
        const r = c.getBoundingClientRect()
        const px = e.clientX - r.left
        const py = e.clientY - r.top
        setView((v) => {
          const z = Math.min(3, Math.max(0.08, v.z * Math.exp(-e.deltaY * 0.01)))
          return { z, x: px - ((px - v.x) * z) / v.z, y: py - ((py - v.y) * z) / v.z }
        })
      } else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }))
    }
    c.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      ro.disconnect()
      c.removeEventListener('wheel', onWheel)
    }
  }, [fit])
  const pan = useRef<{ sx: number; sy: number; ox: number; oy: number } | null>(null)

  // Frames and the part under the pointer.
  const frames = useRef(new Map<string, HTMLIFrameElement>())
  const [hover, setHover] = useState<{ aid: string; box: DOMRect } | null>(null)
  const [mark, setMark] = useState<{ aid: string; box: DOMRect } | null>(null)
  const partFrom = (aid: string, e: React.MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const d = frames.current.get(aid)?.contentDocument
    if (!d?.body) return null
    const hit = d.elementFromPoint((e.clientX - r.left) / view.z, (e.clientY - r.top) / view.z)
    const el = hit ? partAt(hit, d.body) : null
    return el ? { el, body: d.body } : null
  }
  // Keep the pointed-at part marked; drop the mark when the pointer is gone.
  useEffect(() => {
    if (!point) return setMark(null)
    const d = frames.current.get(point.aid)?.contentDocument
    const el = d?.querySelector(point.selector)
    setMark(el ? { aid: point.aid, box: el.getBoundingClientRect() } : null)
  }, [point, pages])

  const tick = (aid: string) => picking && p.onPicking(picking.includes(aid) ? picking.filter((x) => x !== aid) : [...picking, aid])

  // Flow arrows, once the screens are drawn.
  const flows = useMemo(() => {
    if (mine.length) return []
    const out: { key: string; d: string; mx: number; my: number; label: string }[] = []
    for (const q of layout) {
      for (const l of q.a.links ?? []) {
        const t = layout.find((r) => r.a.id === l.to)
        if (!t || t === q) continue
        const forward = t.y === q.y && t.x > q.x
        const sy = q.y + Math.min(q.h, 900) / 2
        const ty = t.y + Math.min(t.h, 900) / 2
        let d: string
        if (forward) {
          const sx = q.x + q.a.width + 10
          const tx = t.x - 10
          const c = (tx - sx) / 2
          d = `M${sx} ${sy} C${sx + c} ${sy} ${tx - c} ${ty} ${tx} ${ty}`
        } else {
          const sx = q.x + q.a.width / 2
          const tx = t.x + t.a.width / 2
          const top = Math.min(q.y, t.y) - 80
          d = `M${sx} ${q.y - 10} C${sx} ${top} ${tx} ${top} ${tx} ${t.y - 10}`
        }
        out.push({
          key: `${q.a.id}>${t.a.id}:${l.label}`,
          d,
          mx: forward ? (q.x + q.a.width + t.x) / 2 : (q.x + t.x + t.a.width) / 2,
          my: forward ? (sy + ty) / 2 - 22 : Math.min(q.y, t.y) - 62,
          label: l.label,
        })
      }
    }
    return out
  }, [layout, mine.length])

  // Play: the screens as a real app, tap through them and type in them.
  const [play, setPlay] = useState<string | null>(null)

  // Export and versions.
  const [menu, setMenu] = useState(false)
  const [toast, setToast] = useState('')
  const say = (t: string) => {
    setToast(t)
    setTimeout(() => setToast((x) => (x === t ? '' : x)), 2600)
  }
  const doExport = async (kind: 'png' | 'pdf' | 'html' | 'zip' | 'prompt') => {
    setMenu(false)
    if (!design) return
    try {
      if (kind === 'zip') return exportZip(design, pages)
      if (kind === 'prompt') {
        await navigator.clipboard.writeText(design.artboards.map((a) => asPrompt(design, a.id)).join('\n\n---\n\n'))
        return say('Copied. Paste it into any AI to build these screens.')
      }
      for (const a of design.artboards) {
        const html = bake(pages[a.id] ?? '', design.tweaks)
        const h = Math.max(a.height, heights[a.id] ?? 0)
        if (kind === 'png') await exportPng(`${design.slug}-${a.id}`, html, a.width, h)
        if (kind === 'html') exportHtml(`${design.slug}-${a.id}`, html)
        if (kind === 'pdf') exportPdf(html, a.width, h)
        if (kind === 'pdf') break
      }
      say(kind === 'pdf' ? 'Opened the first screen to save as PDF' : `Saved ${design.artboards.length} file${design.artboards.length > 1 ? 's' : ''}`)
    } catch (e) {
      say(e instanceof Error ? e.message : 'Export failed')
    }
  }
  useEffect(() => {
    if (!menu) return
    const close = (e: PointerEvent) => !(e.target as HTMLElement).closest('.dz-export') && setMenu(false)
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [menu])

  // Escape lets go of the pointed part or stops picking, before anything else.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (play) setPlay(null)
      else if (point) p.onPoint(null)
      else if (picking) p.onPicking(null)
      else if (menu) setMenu(false)
      else return
      e.preventDefault()
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [play, point, picking, menu, p])

  const shape = /\b(poster|flyer|story|instagram)\b/i.test(p.typed) ? 'poster' : /\b(app|mobile|phone|ios|android|onboarding)\b/i.test(p.typed) ? 'phone' : 'wide'
  const empty = !layout.length
  const brief = p.brief || design?.brief || ''

  return (
    <div
      className={`dz${picking ? ' picking' : ''}${p.flying ? ' flying' : ''}`}
      ref={canvas}
      aria-label="Design canvas"
      onPointerDown={(e) => {
        if (e.target !== e.currentTarget && !(e.target as HTMLElement).classList.contains('dz-world')) return
        pan.current = { sx: e.clientX, sy: e.clientY, ox: view.x, oy: view.y }
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        const g = pan.current
        if (!g) return
        moved.current = true
        setView((v) => ({ ...v, x: g.ox + e.clientX - g.sx, y: g.oy + e.clientY - g.sy }))
      }}
      onPointerUp={() => (pan.current = null)}
    >
      {brief && (
        <div className="dz-brief">
          <b>You asked for</b>
          <span>{brief}</span>
        </div>
      )}

      {design && !empty && (
        <div className="dz-use" onPointerDown={(e) => e.stopPropagation()}>
          {(full.data?.versions.length ?? 0) > 0 && (
            <div className="dz-vers" role="group" aria-label="Versions">
              {full.data!.versions.slice(-5).map((v) => (
                <span key={v.n} title={v.at ? new Date(v.at).toLocaleString() : undefined}>
                  v{v.n}
                </span>
              ))}
              <span className="on">v{design.version + 1}</span>
            </div>
          )}
          <button type="button" className="dz-btn" disabled={busy || !!picking} onClick={() => setPlay(design.picked && design.artboards.some((a) => a.id === design.picked) ? design.picked : design.artboards[0]!.id)} title="Tap through the screens and type in them">
            <Ic.ChevR s={14} /> Play
          </button>
          <div className="dz-export">
            <button type="button" className="dz-btn" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((m) => !m)} disabled={busy}>
              <Ic.Download s={14} /> Export
            </button>
            {menu && (
              <div className="dz-menu" role="menu">
                <button type="button" role="menuitem" onClick={() => void doExport('png')}>
                  PNG images<small>each screen</small>
                </button>
                <button type="button" role="menuitem" onClick={() => void doExport('pdf')}>
                  PDF<small>to print or send</small>
                </button>
                <button type="button" role="menuitem" onClick={() => void doExport('html')}>
                  HTML<small>opens anywhere</small>
                </button>
                <button type="button" role="menuitem" onClick={() => void doExport('zip')}>
                  ZIP<small>everything</small>
                </button>
                <hr />
                <button type="button" role="menuitem" onClick={() => void doExport('prompt')}>
                  Copy as a prompt<small>for any AI</small>
                </button>
              </div>
            )}
          </div>
          <button
            type="button"
            className="dz-btn pri"
            disabled={busy}
            aria-pressed={!!picking}
            onClick={() => p.onPicking(picking ? null : design.artboards.map((a) => a.id))}
          >
            <i /> Build
          </button>
        </div>
      )}

      {empty && !busy && (
        <div className="dz-wait">
          <div className={`dz-frame0 ${shape}${p.typed.trim() ? ' typing' : ''}`}>
            <i />
            <span>{shape === 'phone' ? '390 × 844' : shape === 'poster' ? '1080 × 1440' : '1440 × 900'}</span>
          </div>
          <p>Describe a screen, a page or a whole flow below. It draws itself here.</p>
        </div>
      )}
      {empty && busy && (
        <div className="dz-wait">
          <div className="dz-ghost">
            <i />
            <i />
            <i />
            <i />
          </div>
        </div>
      )}

      <div className="dz-world" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})` }}>
        {lay.labels.map((l) => (
          <h4 key={l.label + l.y} className="dz-row" style={{ top: l.y, fontSize: 16 / Math.max(view.z, 0.3) }}>
            {l.label}
          </h4>
        ))}
        {flows.length > 0 && (
          <svg className="dz-flow" width={worldW} height={worldH} style={{ overflow: 'visible' }} aria-hidden>
            {flows.map((f) => (
              <path key={f.key} d={f.d} style={{ strokeWidth: 2.4 / Math.max(view.z, 0.3) }} />
            ))}
          </svg>
        )}
        {flows.map(
          (f) =>
            f.label && (
              <span key={f.key} className="dz-flowtag" style={{ left: f.mx, top: f.my, fontSize: 13 / Math.max(view.z, 0.3) }}>
                {f.label}
              </span>
            ),
        )}
        {layout.map(({ a, draft, x, y, h }) => {
          const html = pages[a.id]
          const on = picking?.includes(a.id)
          return (
            <section
              key={a.id}
              className={`dz-art${draft ? ' drawing' : ''}${on ? ' on' : ''}`}
              style={{ left: x, top: y, width: a.width, ['--fx' as string]: `${worldW / 2 - (x + a.width / 2)}px` }}
              onClick={picking ? () => tick(a.id) : undefined}
            >
              <header style={{ fontSize: 15 / Math.max(view.z, 0.3) }}>
                <b>{a.name}</b>
                <span>{draft ? 'Drawing…' : `${a.width} × ${a.height}`}</span>
                {picking && (
                  <i className="dz-tick" aria-label={on ? 'Picked' : 'Not picked'}>
                    <Ic.Check s={13} />
                  </i>
                )}
              </header>
              {draft ? (
                <DraftFrame draft={draft} z={view.z} />
              ) : (
                <div className="dz-frame" style={{ height: h }}>
                  {html !== undefined && (
                    <iframe
                      title={a.name}
                      sandbox="allow-same-origin"
                      srcDoc={prepare(html, design?.tweaks ?? [])}
                      width={a.width}
                      height={h}
                      ref={(n) => {
                        if (n) frames.current.set(a.id, n)
                        else frames.current.delete(a.id)
                      }}
                      onLoad={(e) => {
                        const d = e.currentTarget.contentDocument
                        if (d?.documentElement) setHeights((hs) => ({ ...hs, [a.id]: d.documentElement.scrollHeight }))
                        if (point?.aid === a.id) {
                          const el = d?.querySelector(point.selector)
                          setMark(el ? { aid: a.id, box: el.getBoundingClientRect() } : null)
                        }
                      }}
                    />
                  )}
                  {!picking && !busy && (
                    <div
                      className="dz-hit"
                      onMouseMove={(e) => {
                        const got = partFrom(a.id, e)
                        setHover(got ? { aid: a.id, box: got.el.getBoundingClientRect() } : null)
                      }}
                      onMouseLeave={() => setHover(null)}
                      onClick={(e) => {
                        const got = partFrom(a.id, e)
                        if (!got) return
                        p.onPoint({ aid: a.id, selector: cssPath(got.el, got.body), label: nameOf(got.el), where: a.name })
                      }}
                    >
                      {hover?.aid === a.id && <div className="dz-hov" style={box(hover.box)} />}
                    </div>
                  )}
                  {mark?.aid === a.id && <div className="dz-mark" style={box(mark.box)} />}
                </div>
              )}
              {a.notes && !draft && (
                <p className="dz-note" style={{ fontSize: 13 / Math.max(view.z, 0.3) }}>
                  {a.notes}
                </p>
              )}
            </section>
          )
        })}
      </div>
      {toast && <div className="dz-toast">{toast}</div>}
      {play && design && <Play design={design} pages={pages} start={play} onClose={() => setPlay(null)} />}
    </div>
  )
}

/** The screens as a working prototype: fields take typing, and anything with
 * data-go (or a link to "#<screen>", or a form's submit) goes to that screen.
 * The page still runs no script; the canvas listens from outside. */
function Play({ design, pages, start, onClose }: { design: Design; pages: Record<string, string>; start: string; onClose: () => void }) {
  const [trail, setTrail] = useState([start])
  const stage = useRef<HTMLDivElement>(null)
  const [z, setZ] = useState(1)
  const cur = trail[trail.length - 1] ?? start
  const a = design.artboards.find((b) => b.id === cur) ?? design.artboards[0]
  const name = (id: string) => design.artboards.find((b) => b.id === id)?.name ?? id
  useEffect(() => {
    const fitIt = () => {
      const r = stage.current?.getBoundingClientRect()
      if (r && a) setZ(Math.min((r.width - 40) / a.width, (r.height - 20) / a.height, 1))
    }
    fitIt()
    const ro = new ResizeObserver(fitIt)
    if (stage.current) ro.observe(stage.current)
    return () => ro.disconnect()
  }, [a])
  if (!a) return null
  const ids = new Set(design.artboards.map((b) => b.id))
  const go = (to: string | undefined | null) => {
    const id = to?.replace(/^#/, '')
    if (id && ids.has(id) && id !== cur) setTrail((t) => [...t, id])
  }
  const next = () => a.links?.[0]?.to
  const wire = (doc: Document | null) => {
    if (!doc) return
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
  return (
    <div className="dz-play" onPointerDown={(e) => e.stopPropagation()}>
      <div className="dz-playbar">
        <button type="button" className="dz-btn" onClick={onClose}>
          Back to the canvas
        </button>
        <span>
          {trail.slice(-4).map((id, i, l) => (
            <span key={i}>
              {i > 0 && ' › '}
              {i === l.length - 1 ? <b>{name(id)}</b> : name(id)}
            </span>
          ))}
        </span>
        <button type="button" className="dz-btn" disabled={trail.length < 2} onClick={() => setTrail((t) => t.slice(0, -1))}>
          Back
        </button>
        <button type="button" className="dz-btn" disabled={trail.length < 2} onClick={() => setTrail([start])}>
          Start over
        </button>
      </div>
      <div className="dz-stage" ref={stage}>
        <div key={cur} className={`dz-device slide${phone ? ' phone' : ''}`} style={{ width: a.width * z, height: a.height * z }}>
          <iframe
            title={a.name}
            sandbox="allow-same-origin allow-forms"
            srcDoc={prepare(pages[a.id] ?? '', design.tweaks)}
            width={a.width}
            height={a.height}
            style={{ transform: `scale(${z})` }}
            onLoad={(e) => wire(e.currentTarget.contentDocument)}
          />
        </div>
      </div>
    </div>
  )
}


const box = (r: DOMRect) => ({ left: r.left, top: r.top, width: r.width, height: r.height })

/** A screen the designer is writing: the page is written into its frame as
 * the words arrive, and the designer's pen sits where it writes. */
function DraftFrame({ draft, z }: { draft: DraftBoard; z: number }) {
  const ref = useRef<HTMLIFrameElement>(null)
  const [ready, setReady] = useState(false)
  const written = useRef('')
  const [pen, setPen] = useState(28)
  useEffect(() => {
    const d = ref.current?.contentDocument
    if (!ready || !d) return
    const html = draft.html
    if (!written.current || !html.startsWith(written.current)) {
      d.open()
      d.write(`<!doctype html><meta http-equiv="Content-Security-Policy" content="${CSP}">`)
      d.write(html.replace(/^\s*<!doctype[^>]*>/i, ''))
    } else if (html.length > written.current.length) d.write(html.slice(written.current.length))
    written.current = html
    const h = d.documentElement?.scrollHeight ?? 0
    setPen(Math.max(28, Math.min(h, draft.height - 34)))
  }, [ready, draft.html, draft.height])
  return (
    <div className="dz-frame" style={{ height: draft.height }}>
      <iframe ref={ref} title={`${draft.name}, being drawn`} sandbox="allow-same-origin" src="about:blank" width={draft.width} height={draft.height} onLoad={() => setReady(true)} />
      <span className="dz-pen" style={{ top: pen, transform: `scale(${1 / Math.max(z, 0.25)})` }} aria-hidden>
        <em>Designer</em>
      </span>
    </div>
  )
}
