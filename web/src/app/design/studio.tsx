// Design mode's canvas, as approved on Dec 27 (screens 1 to 5): it sits
// beside the designer's chat, which folds away for a full-width canvas. You
// describe, the designer draws here part by part, and you change things
// with a message, by pointing at one part, with comments pinned to parts,
// by typing into a screen, by sketching on it, or with the design's
// tweaks. Then you play it, share it, export it or hand it to the team.
//
// Artboards render in sandboxed iframes without scripts. A transparent
// layer over each one takes the pointer and finds the element under it with
// elementFromPoint, so no script ever runs inside the page.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import * as Ic from '@/components/icons'
import { shapeOf, Sketching } from './sketching'
import { queryClient } from '@/lib/query'
import { addComment, cacheDesign, designQuery, designsQuery, patchDesign, restoreDesign, saveArtboard, type Artboard, type Design, type DesignFull, type DraftBoard, type Tweak } from '@/lib/design'
import { asPrompt, bake, exportHtml, exportPdf, exportPng, exportZip, grounded, sketchPng, tweakCss } from './export'
import { CSP, prepare } from './frame'
import { Properties, type StyleChange } from './props'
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
  /** What the designer is doing now, before a screen starts to draw. */
  stage: string
  /** What is typed in the box now: the waiting frame takes its shape. */
  typed: string
  point: Point | null
  onPoint: (p: Point | null) => void
  /** Screens ticked to build (null when not picking). */
  picking: string[] | null
  onPicking: (ids: string[] | null) => void
  /** The picked screens fly down into the task. */
  flying: boolean
  /** Bring this screen into view (from Design files). */
  focus?: { id: string; n: number }
  /** Sketches drawn on screens, as PNGs for the next message. */
  onSketch?: (files: File[]) => void
  /** The chat column is folded away; this brings it back. */
  folded: boolean
  onUnfold: () => void
  /** Comments waiting in the message box. */
  waiting: number
}

type Tool = 'select' | 'comment' | 'edit' | 'draw'
const TOOLS: { id: Tool; label: string; key: string; icon: React.ReactNode }[] = [
  {
    id: 'select',
    label: 'Select',
    key: 'V',
    icon: (
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d="M3.5 2.5l9 4.6-3.9 1.1L7 12.3z" />
      </svg>
    ),
  },
  {
    id: 'comment',
    label: 'Comment',
    key: 'C',
    icon: (
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d="M2.5 3.5h11v7.5H7l-3 2.5V11H2.5z" />
      </svg>
    ),
  },
  {
    id: 'edit',
    label: 'Edit',
    key: 'E',
    icon: (
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d="M3 4V3h10v1M8 3v10M6 13h4" />
      </svg>
    ),
  },
  {
    id: 'draw',
    label: 'Draw',
    key: 'D',
    icon: (
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d="M10.5 2.5l3 3L6 13H3v-3z" />
      </svg>
    ),
  },
]

/** The page with one part changed, found by its CSS path. */
function withPart(page: string, selector: string, change: (el: HTMLElement) => void): string | null {
  const doc = new DOMParser().parseFromString(page, 'text/html')
  const el = doc.querySelector<HTMLElement>(selector)
  if (!el) return null
  change(el)
  return '<!doctype html>\n' + doc.documentElement.outerHTML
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
    const cls = [...cur.classList]
      .slice(0, 2)
      .map((c) => '.' + CSS.escape(c))
      .join('')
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
  const list = useQuery(designsQuery(conversationId))
  const drawing = useMemo(() => Object.values(drafts).sort((a, b) => a.i - b.i), [drafts])
  const slug =
    (p.slug && (list.data?.designs.some((d) => d.slug === p.slug) || drawing.some((d) => d.slug === p.slug)) ? p.slug : null) ??
    list.data?.designs[0]?.slug ??
    drawing[0]?.slug ??
    p.slug ??
    null
  // A design drawn for the first time isn't saved until its first screen is.
  const known = !!slug && !!list.data?.designs.some((d) => d.slug === slug)
  const full = useQuery({
    ...designQuery(conversationId, slug ?? ''),
    enabled: known,
  })
  const design = full.data?.design ?? null
  const pages = useMemo(() => full.data?.pages ?? {}, [full.data])
  const systemTokens = list.data?.system?.tokens

  // A newer copy on the server (the designer drew again): fetch it.
  const remoteAt = list.data?.designs.find((x) => x.slug === slug)?.updatedAt
  const loadedAt = full.data?.design.updatedAt
  const refetchFull = full.refetch
  useEffect(() => {
    if (remoteAt && loadedAt && !full.isFetching && remoteAt > loadedAt) void refetchFull()
  }, [remoteAt, loadedAt, full.isFetching, refetchFull])

  // Screens in rows by group; a redrawn screen shows its draft in place.
  const mine = useMemo(() => drawing.filter((d) => d.slug === slug), [drawing, slug])
  const [heights, setHeights] = useState<Record<string, number>>({})
  const [overflows, setOverflows] = useState<Record<string, boolean>>({})
  const frameObservers = useRef(new Map<string, ResizeObserver>())
  useEffect(() => {
    const obs = frameObservers.current
    return () => {
      for (const ro of obs.values()) ro.disconnect()
      obs.clear()
    }
  }, [])
  const lay = useMemo(() => {
    const boards = design?.artboards ?? []
    const items: { a: Artboard; draft?: DraftBoard }[] = boards.map((a) => ({
      a,
      draft: mine.find((d) => d.id === a.id),
    }))
    for (const d of mine) {
      if (!boards.some((a) => a.id === d.id))
        items.push({
          a: {
            id: d.id,
            name: d.name,
            device: d.device,
            width: d.width,
            height: d.height,
            group: d.group,
          },
          draft: d,
        })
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
        // A long page grows its frame. A few pixels over is a phone screen that
        // scrolls a little: growing it would lift its bottom bar off the edge.
        const page = heights[it.a.id] ?? 0
        const h = !it.draft && page > it.a.height * 1.1 ? page : it.a.height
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
    // Room for the buttons at the top and the tools at the bottom.
    const z = Math.min((box.width - 120) / worldW, (box.height - 210) / worldH, 1)
    setView({
      z,
      x: (box.width - worldW * z) / 2,
      y: Math.max(104, (box.height - 20 - worldH * z) / 2),
    })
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
          return {
            z,
            x: px - ((px - v.x) * z) / v.z,
            y: py - ((py - v.y) * z) / v.z,
          }
        })
      } else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }))
    }
    c.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      ro.disconnect()
      c.removeEventListener('wheel', onWheel)
    }
  }, [fit])
  const refit = () => {
    moved.current = false
    fit()
  }
  const pan = useRef<{ sx: number; sy: number; ox: number; oy: number } | null>(null)
  // Holding Space turns the pointer into a hand, over the screens too.
  const [hand, setHand] = useState(false)
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return
      if (e.type === 'keyup') return setHand(false)
      const a = document.activeElement as HTMLElement | null
      if (a && (/^(INPUT|TEXTAREA|SELECT|IFRAME|BUTTON|A)$/.test(a.tagName) || a.isContentEditable)) return
      e.preventDefault()
      setHand(true)
    }
    const off = () => setHand(false)
    document.addEventListener('keydown', on)
    document.addEventListener('keyup', on)
    window.addEventListener('blur', off)
    return () => {
      document.removeEventListener('keydown', on)
      document.removeEventListener('keyup', on)
      window.removeEventListener('blur', off)
    }
  }, [])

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

  // Flow arrows, once the screens are drawn. At rest only the step from one
  // screen to the next shows, with its label when the gap has room for it;
  // the pointer on a screen shows everywhere it leads.
  const [over, setOver] = useState('')
  const flows = useMemo(() => {
    if (mine.length) return []
    // One screen pixel, in the canvas's own units (labels stop growing at 30%).
    const u = 1 / Math.max(view.z, 0.3)
    const out: { key: string; d: string; mx: number; my: number; label: string; lit: boolean }[] = []
    for (const q of layout) {
      const lit = over === q.a.id
      let arcs = 0
      const to = new Map<string, string[]>()
      for (const l of q.a.links ?? []) to.set(l.to, [...(to.get(l.to) ?? []), ...(l.label ? [l.label] : [])])
      for (const [id, labels] of to) {
        const t = layout.find((r) => r.a.id === id)
        if (!t || t === q) continue
        const right = q.x + q.a.width
        const next = t.y === q.y && t.x > q.x && !layout.some((r) => r.y === q.y && r.x > q.x && r.x < t.x)
        if (!next && !lit) continue
        const all = labels.join(', ')
        if (next) {
          const sy = q.y + Math.min(q.h, 900) / 2
          const ty = t.y + Math.min(t.h, 900) / 2
          const c = (t.x - right - 20) / 2
          const fits = all.length * 7.5 * u < t.x - right - 16 * u
          out.push({ key: `${q.a.id}>${id}`, d: `M${right + 10} ${sy} C${right + 10 + c} ${sy} ${t.x - 10 - c} ${ty} ${t.x - 10} ${ty}`, mx: (right + t.x) / 2, my: (sy + ty) / 2 - 18 * u, label: lit || fits ? all : '', lit })
        } else {
          // Over the names, each arc higher than the one before it.
          const sx = q.x + q.a.width / 2
          const tx = t.x + t.a.width / 2
          const from = q.y - 34 * u
          const end = t.y - 34 * u
          const top = Math.min(from, end) - (34 + 36 * arcs++) * u
          out.push({ key: `${q.a.id}>${id}`, d: `M${sx} ${from} C${sx} ${top} ${tx} ${top} ${tx} ${end}`, mx: (sx + tx) / 2, my: (from + end) / 8 + top * 0.75, label: all, lit })
        }
      }
    }
    return out
  }, [layout, mine.length, over, view.z])

  // Play: the screens as a real app, tap through them and type in them.
  const [play, setPlay] = useState<string | null>(null)

  // The tools: point at a part (Select), pin a comment to it, type into the
  // screen (Edit) or sketch over it (Draw). V, C, E and D switch them.
  const [tool, setTool] = useState<Tool>('select')
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const a = document.activeElement as HTMLElement | null
      if (a && (/^(INPUT|TEXTAREA|SELECT|IFRAME)$/.test(a.tagName) || a.isContentEditable)) return
      const t = TOOLS.find((x) => x.key.toLowerCase() === e.key.toLowerCase())
      if (!t) return
      e.preventDefault()
      setTool(t.id)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
  useEffect(() => {
    if (tool !== 'select') p.onPoint(null)
    setHover(null)
    // Only when the tool changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool])

  // Comment: the box next to the part, then a pin on the screen and a chip
  // in the message box. The next message hands every open comment over.
  const [cbox, setCbox] = useState<{
    aid: string
    selector: string
    target: string
    x: number
    y: number
    left: number
    top: number
  } | null>(null)
  const [ctext, setCtext] = useState('')
  const [call, setCall] = useState(false)
  // Open comments are numbered like their chips in the box; ones already
  // sent show a tick while the designer works on them.
  const pins = useMemo(() => {
    let n = 0
    return (design?.comments ?? []).flatMap((c) => (c.state === 'open' || !c.state ? [{ c, label: String(++n) }] : busy && c.state === 'sent' ? [{ c, label: '✓' }] : []))
  }, [design, busy])
  const sendComment = async () => {
    const t = ctext.trim()
    if (!t || !cbox || !design) return
    try {
      const r = await addComment(conversationId, design.slug, {
        artboard: cbox.aid,
        selector: cbox.selector,
        target: cbox.target,
        text: t,
        x: cbox.x,
        y: cbox.y,
        all: call,
      })
      cacheDesign(queryClient, conversationId, r.design)
      setCbox(null)
      setCtext('')
      setCall(false)
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not add the comment')
    }
  }

  // Changes made by hand (typing, properties, deleting a part). The frame
  // already shows them, so its page isn't loaded again; ⌘Z takes back the
  // last one.
  const pagesNow = useRef(pages)
  pagesNow.current = pages
  const docs = useRef(new Map<string, string>())
  const held = useRef(new Map<string, { html: string; doc: string }>())
  const [loads, setLoads] = useState<Record<string, number>>({})
  const undo = useRef<{ slug: string; aid: string; html: string }[]>([])
  const srcOf = (aid: string, html: string) => {
    const h = held.current.get(aid)
    const doc = h?.html === html ? h.doc : prepare(html, design?.tweaks ?? [], systemTokens) + (loads[aid] ? `<!--${loads[aid]}-->` : '')
    docs.current.set(aid, doc)
    return doc
  }
  const put = (aid: string, html: string) => {
    if (!design) return
    const s = design.slug
    const key = designQuery(conversationId, s).queryKey
    const before = pagesNow.current[aid]
    void queryClient.cancelQueries({ queryKey: key })
    pagesNow.current = { ...pagesNow.current, [aid]: html }
    queryClient.setQueryData<DesignFull>(key, (old) => old && { ...old, pages: { ...old.pages, [aid]: html } })
    void saveArtboard(conversationId, s, aid, html)
      .then((r) => {
        cacheDesign(queryClient, conversationId, r.design)
        // The first change in a while keeps the version before it: list it.
        if (r.design.version !== design.version && pagesNow.current[aid] === html) void queryClient.invalidateQueries({ queryKey: key })
      })
      .catch((e: unknown) => {
        // Not saved: the screen goes back to what the server has.
        held.current.delete(aid)
        setLoads((l) => ({ ...l, [aid]: (l[aid] ?? 0) + 1 }))
        if (before !== undefined) queryClient.setQueryData<DesignFull>(key, (old) => old && { ...old, pages: { ...old.pages, [aid]: before } })
        say(e instanceof Error ? e.message : 'Could not save the change')
      })
  }
  const change = (aid: string, selector: string, how: (el: HTMLElement) => void): boolean => {
    const page = pagesNow.current[aid]
    const next = page === undefined || !design ? null : withPart(page, selector, how)
    if (!next || page === undefined || !design) {
      say("Couldn't find that part in the saved screen")
      return false
    }
    undo.current = [...undo.current.slice(-49), { slug: design.slug, aid, html: page }]
    held.current.set(aid, { html: next, doc: docs.current.get(aid) ?? '' })
    put(aid, next)
    return true
  }
  const takeBack = () => {
    flushStyle.current()
    const last = undo.current.pop()
    if (!last || last.slug !== design?.slug) return say('Nothing to undo')
    held.current.delete(last.aid)
    setLoads((l) => ({ ...l, [last.aid]: (l[last.aid] ?? 0) + 1 }))
    put(last.aid, last.html)
    say('Undone')
  }

  // Properties of the pointed-at part: shown at once, saved after a pause.
  const [rev, setRev] = useState(0)
  const partOf = (q: Point | null) => (q ? (frames.current.get(q.aid)?.contentDocument?.querySelector<HTMLElement>(q.selector) ?? null) : null)
  const style = useRef<{ at: Point; css: StyleChange; t: ReturnType<typeof setTimeout> } | null>(null)
  const flushStyle = useRef(() => {})
  flushStyle.current = () => {
    const s = style.current
    if (!s) return
    clearTimeout(s.t)
    style.current = null
    change(s.at.aid, s.at.selector, (el) => {
      for (const [k, v] of Object.entries(s.css)) el.style.setProperty(k, v)
    })
  }
  const setStyle = (css: StyleChange) => {
    const el = partOf(point)
    if (!el || !point) return
    for (const [k, v] of Object.entries(css)) el.style.setProperty(k, v)
    if (style.current && (style.current.at.aid !== point.aid || style.current.at.selector !== point.selector)) flushStyle.current()
    if (style.current) clearTimeout(style.current.t)
    style.current = { at: point, css: { ...style.current?.css, ...css }, t: setTimeout(() => flushStyle.current(), 700) }
    setMark({ aid: point.aid, box: el.getBoundingClientRect() })
    setRev((n) => n + 1)
  }
  // Another part, or leaving the canvas: what is pending is saved first.
  useEffect(() => () => flushStyle.current(), [point])
  const pointAt = (aid: string, el: HTMLElement, body: HTMLElement) =>
    p.onPoint({ aid, selector: cssPath(el, body), label: nameOf(el), where: design?.artboards.find((a) => a.id === aid)?.name ?? '' })
  const removePart = () => {
    const el = partOf(point)
    if (!el || !point) return
    flushStyle.current()
    if (!change(point.aid, point.selector, (x) => x.remove())) return
    el.remove()
    p.onPoint(null)
    say('Deleted. ⌘Z brings it back.')
  }
  const copyPart = () => {
    const el = partOf(point)
    if (!el || !point) return
    flushStyle.current()
    if (!change(point.aid, point.selector, (x) => x.after(x.cloneNode(true)))) return
    const twin = el.cloneNode(true) as HTMLElement
    el.after(twin)
    pointAt(point.aid, twin, twin.ownerDocument.body)
  }
  const keys = useRef((_e: KeyboardEvent) => {})
  keys.current = (e) => {
    const a = document.activeElement as HTMLElement | null
    if (a && (/^(INPUT|TEXTAREA|SELECT|IFRAME)$/.test(a.tagName) || a.isContentEditable)) return
    const cmd = e.metaKey || e.ctrlKey
    if (busy || play || picking) return
    if (cmd && !e.shiftKey && e.key.toLowerCase() === 'z') takeBack()
    else if (cmd && e.key.toLowerCase() === 'd' && point) copyPart()
    else if (!cmd && (e.key === 'Backspace' || e.key === 'Delete') && point) removePart()
    else return
    e.preventDefault()
  }
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e)
    document.addEventListener('keydown', on)
    return () => document.removeEventListener('keydown', on)
  }, [])

  // Edit: the part takes typing inside its frame; leaving it saves a version.
  const [editing, setEditing] = useState<string | null>(null)
  const startEdit = (aid: string, el: HTMLElement, body: HTMLElement) => {
    if (!design) return
    const selector = cssPath(el, body)
    const before = el.innerHTML
    let done = false
    const finish = (keep: boolean) => {
      if (done) return
      done = true
      el.contentEditable = 'false'
      el.removeAttribute('contenteditable')
      el.style.removeProperty('outline')
      setEditing(null)
      if (!keep) {
        el.innerHTML = before
        return
      }
      if (el.innerHTML === before) return
      const inner = el.innerHTML
      if (!change(aid, selector, (x) => (x.innerHTML = inner))) return
    }
    // Pasted words come in as plain words, where the browser knows how.
    try {
      el.contentEditable = 'plaintext-only'
    } catch {
      el.contentEditable = 'true'
    }
    el.style.outline = '2px solid #3b6cff'
    el.addEventListener('blur', () => finish(true), { once: true })
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        finish(false)
      } else if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault()
        el.blur()
      }
    })
    setEditing(aid)
    setHover(null)
    el.focus()
    el.ownerDocument.defaultView?.getSelection()?.selectAllChildren(el)
  }

  // Draw: strokes in each screen's own pixels, sent as a picture.
  const [strokes, setStrokes] = useState<Record<string, string[]>>({})
  const stroke = useRef<{ aid: string; d: string; r: DOMRect } | null>(null)
  const [wet, setWet] = useState<{ aid: string; d: string } | null>(null)
  const inked = Object.values(strokes).reduce((n, l) => n + l.length, 0)
  const addSketch = async () => {
    if (!design || !p.onSketch) return
    try {
      const files: File[] = []
      for (const [aid, list] of Object.entries(strokes)) {
        const a = design.artboards.find((x) => x.id === aid)
        if (!a || !list.length) continue
        files.push(await sketchPng(`sketch-${aid}`, grounded(bake(pages[aid] ?? '', tw), frames.current.get(aid)?.contentDocument), a.width, Math.max(a.height, heights[aid] ?? 0), list))
      }
      if (files.length) p.onSketch(files)
      setStrokes({})
      setTool('select')
      say(files.length > 1 ? `${files.length} sketches added to your message` : 'Sketch added to your message')
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not add the sketch')
    }
  }

  // Tweaks: the controls the designer made for this design. They change
  // every screen at once, live, and are saved a moment after you stop.
  const [tweaksOpen, setTweaksOpen] = useState(false)
  const [tw, setTw] = useState<Tweak[]>([])
  const serverTweaks = design?.tweaks
  useEffect(() => setTw(serverTweaks ?? []), [serverTweaks])
  const twSave = useRef<ReturnType<typeof setTimeout> | null>(null)
  const setTweak = (tid: string, value: unknown) => {
    const next = tw.map((t) => (t.id === tid ? { ...t, value } : t))
    setTw(next)
    const css = tweakCss(next)
    for (const f of frames.current.values()) {
      const st = f.contentDocument?.querySelector('style[data-lc]')
      if (st) st.textContent = css
    }
    if (twSave.current) clearTimeout(twSave.current)
    const s = design?.slug
    if (!s) return
    twSave.current = setTimeout(() => {
      void patchDesign(conversationId, s, { tweaks: next })
        .then((r) => cacheDesign(queryClient, conversationId, r.design))
        .catch((e: unknown) => say(e instanceof Error ? e.message : 'Could not save the tweak'))
    }, 600)
  }

  // Versions: tap an older one to go back to it (the current one is kept).
  const goBack = (n: number) => {
    if (!design) return
    void restoreDesign(conversationId, design.slug, n)
      .then((r) => {
        cacheDesign(queryClient, conversationId, r.design)
        void queryClient.invalidateQueries({
          queryKey: ['design', conversationId],
        })
        void queryClient.invalidateQueries({
          queryKey: ['designs', conversationId],
        })
        say(`Back to v${n}. The version before is saved too.`)
      })
      .catch((e: unknown) => say(e instanceof Error ? e.message : 'Could not go back'))
  }
  const share = async () => {
    if (!design) return
    try {
      await navigator.clipboard.writeText(`${location.origin}/chat/${conversationId}?design=${encodeURIComponent(design.slug)}`)
      say('Link copied. People on this task open the design from it.')
    } catch {
      say('Could not copy the link')
    }
  }

  // Design files: a tap there brings that screen into view.
  const [flash, setFlash] = useState('')
  const focusN = p.focus?.n
  useEffect(() => {
    const f = p.focus
    const box = canvas.current?.getBoundingClientRect()
    const q = f && layout.find((l) => l.a.id === f.id)
    if (!f || !box || !q) return
    moved.current = true
    const z = Math.min(1, (box.height - 140) / Math.min(q.h, 1400), (box.width - 160) / q.a.width)
    setView({
      z,
      x: box.width / 2 - (q.x + q.a.width / 2) * z,
      y: 90 - q.y * z,
    })
    setFlash(f.id)
    const t = setTimeout(() => setFlash(''), 1100)
    return () => clearTimeout(t)
    // Only when a new focus arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusN])

  // Export and versions.
  const [menu, setMenu] = useState(false)
  const [toast, setToast] = useState('')
  const say = (t: string) => {
    setToast(t)
    setTimeout(() => setToast((x) => (x === t ? '' : x)), 2600)
  }
  const doExport = async (kind: 'png' | 'pdf' | 'pptx' | 'html' | 'zip' | 'prompt') => {
    setMenu(false)
    if (!design) return
    try {
      if (kind === 'zip') return exportZip(design, pages)
      if (kind === 'prompt') {
        await navigator.clipboard.writeText(design.artboards.map((a) => asPrompt(design, a.id)).join('\n\n---\n\n'))
        return say('Copied. Paste it into any AI to build these screens.')
      }
      const screens = design.artboards.map((a) => ({ a, name: a.name, html: bake(pages[a.id] ?? '', design.tweaks), width: a.width, height: Math.max(a.height, heights[a.id] ?? 0) }))
      // Pictures and pages for print need the background drawn to the edge.
      if (kind !== 'html') for (const s of screens) s.html = grounded(s.html, frames.current.get(s.a.id)?.contentDocument)
      if (kind === 'pdf') return exportPdf(design.title, screens)
      if (kind === 'pptx') {
        say('Making the slides…')
        const { exportPptx, textBoxes } = await import('./pptx')
        await exportPptx(
          design.slug,
          design.title,
          screens.map((s) => {
            const d = frames.current.get(s.a.id)?.contentDocument
            return { ...s, boxes: d ? textBoxes(d) : [] }
          }),
        )
        return say(`Saved ${screens.length} slide${screens.length > 1 ? 's' : ''}. The words can be edited.`)
      }
      for (const { a, html, height: h } of screens) {
        if (kind === 'png') await exportPng(`${design.slug}-${a.id}`, html, a.width, h)
        if (kind === 'html') exportHtml(`${design.slug}-${a.id}`, html)
      }
      say(`Saved ${design.artboards.length} file${design.artboards.length > 1 ? 's' : ''}`)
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
      else if (cbox) setCbox(null)
      else if (tweaksOpen) setTweaksOpen(false)
      else if (point) p.onPoint(null)
      else if (picking) p.onPicking(null)
      else if (menu) setMenu(false)
      else if (tool !== 'select') setTool('select')
      else return
      e.preventDefault()
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [play, point, picking, menu, p, cbox, tweaksOpen, tool])

  const shape = /\b(poster|flyer|story|instagram)\b/i.test(p.typed) ? 'poster' : /\b(app|mobile|phone|ios|android|onboarding)\b/i.test(p.typed) ? 'phone' : 'wide'
  const empty = !layout.length
  // A saved design still on its way isn't an empty canvas.
  const loading = empty && (list.isPending || (known && full.isPending))

  return (
    <div
      className={`dz tool-${tool}${hand ? ' hand' : ''}${picking ? ' picking' : ''}${p.flying ? ' flying' : ''}`}
      ref={canvas}
      aria-label="Design canvas"
      onPointerDown={(e) => {
        if (!hand && e.target !== e.currentTarget && !(e.target as HTMLElement).classList.contains('dz-world')) return
        pan.current = { sx: e.clientX, sy: e.clientY, ox: view.x, oy: view.y }
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        const g = pan.current
        if (!g) return
        moved.current = true
        setView((v) => ({
          ...v,
          x: g.ox + e.clientX - g.sx,
          y: g.oy + e.clientY - g.sy,
        }))
      }}
      onPointerUp={() => (pan.current = null)}
    >
      {p.folded && (
        <button type="button" className="dz-btn dz-unfold" onPointerDown={(e) => e.stopPropagation()} onClick={p.onUnfold} title="Show the chat">
          {busy ? <span className="spin" /> : <Ic.ChevR s={14} />}
          Chat{p.waiting > 0 && ` · ${p.waiting}`}
        </button>
      )}
      {design && !empty && !picking && (
        <div className="dz-tools" role="toolbar" aria-label="Tools" onPointerDown={(e) => e.stopPropagation()}>
          {TOOLS.map((t) => (
            <button key={t.id} type="button" aria-pressed={tool === t.id} title={`${t.label} (${t.key})`} disabled={busy && t.id !== 'select'} onClick={() => setTool(t.id)}>
              {t.icon}
              <span>{t.label}</span>
              <kbd>{t.key}</kbd>
            </button>
          ))}
          <i className="sep" />
          <button type="button" className="zoom" onClick={refit} aria-label="Fit every screen" title="Fit every screen in view">
            {Math.round(view.z * 100)}%
          </button>
          {tw.length > 0 && (
            <>
              <i className="sep" />
              <button type="button" aria-pressed={tweaksOpen} onClick={() => setTweaksOpen((o) => !o)} title="Tweaks the designer made for this design">
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M3 4.5h10M3 11.5h10" />
                  <circle cx="6" cy="4.5" r="1.6" fill="var(--card)" />
                  <circle cx="10" cy="11.5" r="1.6" fill="var(--card)" />
                </svg>
                <span>Tweaks</span>
              </button>
            </>
          )}
        </div>
      )}
      {tweaksOpen && tw.length > 0 && (
        <div className="dz-tweaks" aria-label="Tweaks" onPointerDown={(e) => e.stopPropagation()}>
          <h3>
            Tweaks
            <button type="button" aria-label="Close" onClick={() => setTweaksOpen(false)}>
              <Ic.Close s={12} />
            </button>
          </h3>
          {tw.map((t) => (
            <TweakRow key={t.id} t={t} onChange={(v) => setTweak(t.id, v)} />
          ))}
          <p>The designer made these for this design. They change every screen at once.</p>
        </div>
      )}
      {tool === 'select' && point && !busy && !picking && !tweaksOpen && !play && partOf(point) && (
        <Properties
          key={point.aid + point.selector}
          el={partOf(point)!}
          rev={rev}
          name={point.label}
          where={point.where}
          onStyle={setStyle}
          onParent={(() => {
            const el = partOf(point)!
            const up = el.parentElement
            return up && up !== el.ownerDocument.body ? () => pointAt(point.aid, up, el.ownerDocument.body) : undefined
          })()}
          onDuplicate={copyPart}
          onDelete={removePart}
          onClose={() => p.onPoint(null)}
        />
      )}
      {tool === 'draw' && inked > 0 && (
        <div className="dz-inkbar" onPointerDown={(e) => e.stopPropagation()}>
          <span>
            {inked} stroke{inked > 1 ? 's' : ''} on {Object.values(strokes).filter((l) => l.length).length} screen
            {Object.values(strokes).filter((l) => l.length).length > 1 ? 's' : ''}
          </span>
          <button type="button" className="dz-btn" onClick={() => setStrokes({})}>
            Clear
          </button>
          <button type="button" className="dz-btn pri" onClick={() => void addSketch()} disabled={!p.onSketch}>
            Add to message
          </button>
        </div>
      )}
      {tool !== 'select' && design && !empty && !inked && (
        <div className="dz-toolhint">
          {tool === 'comment' ? 'Click a part of a screen to comment on it' : tool === 'edit' ? 'Click any text and type. Enter saves, Esc cancels.' : 'Draw on a screen to show what you mean'}
        </div>
      )}

      {design && !empty && (
        <div className="dz-use" onPointerDown={(e) => e.stopPropagation()}>
          {(full.data?.versions.length ?? 0) > 0 && (
            <div className="dz-vers" role="group" aria-label="Versions">
              {full.data!.versions.slice(-5).map((v) => (
                <button key={v.n} type="button" disabled={busy} onClick={() => goBack(v.n)} title={`Go back to v${v.n}${v.at ? `, from ${new Date(v.at).toLocaleString()}` : ''}`}>
                  v{v.n}
                </button>
              ))}
              <span className="on">v{design.version + 1}</span>
            </div>
          )}
          <button
            type="button"
            className="dz-btn"
            disabled={busy || !!picking}
            onClick={() => setPlay(design.picked && design.artboards.some((a) => a.id === design.picked) ? design.picked : design.artboards[0]!.id)}
            title="Tap through the screens and type in them"
          >
            <Ic.ChevR s={14} /> Play
          </button>
          <button type="button" className="dz-btn" onClick={() => void share()} title="Copy a link to this design">
            Share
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
                  PDF<small>every screen, a page each</small>
                </button>
                <button type="button" role="menuitem" onClick={() => void doExport('pptx')}>
                  PowerPoint<small>text you can edit</small>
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
          <button type="button" className="dz-btn pri" disabled={busy} aria-pressed={!!picking} onClick={() => p.onPicking(picking ? null : design.artboards.map((a) => a.id))}>
            <i /> Build
          </button>
        </div>
      )}

      {empty && !busy && !loading && (
        <div className="dz-wait">
          <div className={`dz-frame0 ${shape}${p.typed.trim() ? ' typing' : ''}`}>
            <i />
            <span>{shape === 'phone' ? '390 × 844' : shape === 'poster' ? '1080 × 1440' : '1440 × 900'}</span>
          </div>
          <p>Describe a screen, a page or a whole flow below. It draws itself here.</p>
        </div>
      )}
      {empty && (busy || loading) && (
        <div className="dz-wait">
          {busy && <Sketching shape={shapeOf(p.brief)} label={p.stage} />}
        </div>
      )}

      <div
        className="dz-world"
        style={{
          transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})`,
        }}
      >
        {lay.labels.map((l) => (
          <h4 key={l.label + l.y} className="dz-row" style={{ top: l.y, fontSize: 16 / Math.max(view.z, 0.3) }}>
            {l.label}
          </h4>
        ))}
        {flows.length > 0 && (
          <svg className="dz-flow" width={worldW} height={worldH} style={{ overflow: 'visible' }} aria-hidden>
            {flows.map((f) => (
              <path key={f.key} d={f.d} className={f.lit ? 'lit' : undefined} style={{ strokeWidth: 2.4 / Math.max(view.z, 0.3) }} />
            ))}
          </svg>
        )}
        {flows.map(
          (f) =>
            f.label && (
              <span
                key={f.key}
                className={f.lit ? 'dz-flowtag lit' : 'dz-flowtag'}
                style={{
                  left: f.mx,
                  top: f.my,
                  fontSize: 13 / Math.max(view.z, 0.3),
                }}
              >
                {f.label}
              </span>
            ),
        )}
        {layout.map(({ a, draft, x, y, h }) => {
          const html = pages[a.id]
          const on = picking?.includes(a.id)
          // What the screen's width has room for at this zoom.
          const shown = a.width * view.z
          const type = 15 * Math.min(1, view.z / 0.3)
          const sized = shown > (a.name.length * 0.58 + 7 + (picking ? 2.5 : 0)) * type
          return (
            <section
              key={a.id}
              className={`dz-art${draft ? ' drawing' : ''}${on ? ' on' : ''}${flash === a.id ? ' flash' : ''}`}
              style={{
                left: x,
                top: y,
                width: a.width,
                ['--fx' as string]: `${worldW / 2 - (x + a.width / 2)}px`,
              }}
              onClick={picking ? () => tick(a.id) : undefined}
              onMouseEnter={() => setOver(a.id)}
              onMouseLeave={() => setOver((o) => (o === a.id ? '' : o))}
            >
              <header style={{ fontSize: 15 / Math.max(view.z, 0.3) }} title={[`${a.name} · ${a.width} × ${a.height}`, a.notes].filter(Boolean).join('\n')}>
                <b>{a.name}</b>
                {sized && <span>{draft ? 'Drawing…' : `${a.width} × ${a.height}`}</span>}
                {overflows[a.id] && !draft && (
                  <span className="dz-ovf" title="Content is wider than this artboard">
                    Overflow
                  </span>
                )}
                {picking && (
                  <i className="dz-tick" aria-label={on ? 'Picked' : 'Not picked'}>
                    <Ic.Check s={13} />
                  </i>
                )}
              </header>
              {draft ? (
                <DraftFrame draft={draft} z={view.z} />
              ) : (
                <div className={editing === a.id ? 'dz-frame editing' : 'dz-frame'} style={{ height: h }}>
                  {html !== undefined && (
                    <iframe
                      title={a.name}
                      sandbox="allow-same-origin"
                      srcDoc={srcOf(a.id, html)}
                      width={a.width}
                      height={h}
                      ref={(n) => {
                        if (n) frames.current.set(a.id, n)
                        else {
                          frames.current.delete(a.id)
                          frameObservers.current.get(a.id)?.disconnect()
                          frameObservers.current.delete(a.id)
                        }
                      }}
                      onLoad={(e) => {
                        const d = e.currentTarget.contentDocument
                        // Loaded again while it held a hand-made change: show the saved page.
                        if (held.current.delete(a.id)) setLoads((l) => ({ ...l, [a.id]: (l[a.id] ?? 0) + 1 }))
                        const root = d?.documentElement
                        if (root) {
                          const measure = () => {
                            const nextH = root.scrollHeight
                            const hasOverflow = root.scrollWidth > a.width + 2
                            setHeights((hs) => (hs[a.id] === nextH ? hs : { ...hs, [a.id]: nextH }))
                            setOverflows((ov) => (ov[a.id] === hasOverflow ? ov : { ...ov, [a.id]: hasOverflow }))
                          }
                          measure()
                          void d.fonts?.ready?.then(measure)
                          frameObservers.current.get(a.id)?.disconnect()
                          const ro = new ResizeObserver(measure)
                          ro.observe(root)
                          frameObservers.current.set(a.id, ro)
                        }
                        if (point?.aid === a.id) {
                          const el = d?.querySelector(point.selector)
                          setMark(el ? { aid: a.id, box: el.getBoundingClientRect() } : null)
                        }
                      }}
                    />
                  )}
                  {!picking && !busy && editing !== a.id && (
                    <div
                      className="dz-hit"
                      onMouseMove={(e) => {
                        if (tool === 'draw') return
                        const got = partFrom(a.id, e)
                        setHover(got ? { aid: a.id, box: got.el.getBoundingClientRect() } : null)
                      }}
                      onMouseLeave={() => setHover(null)}
                      onPointerDown={(e) => {
                        if (tool !== 'draw') return
                        e.stopPropagation()
                        e.currentTarget.setPointerCapture(e.pointerId)
                        const r = e.currentTarget.getBoundingClientRect()
                        stroke.current = {
                          aid: a.id,
                          r,
                          d: `M${((e.clientX - r.left) / view.z).toFixed(1)} ${((e.clientY - r.top) / view.z).toFixed(1)}`,
                        }
                        setWet({ aid: a.id, d: stroke.current.d })
                      }}
                      onPointerMove={(e) => {
                        const st = stroke.current
                        if (!st) return
                        st.d += ` L${((e.clientX - st.r.left) / view.z).toFixed(1)} ${((e.clientY - st.r.top) / view.z).toFixed(1)}`
                        setWet({ aid: st.aid, d: st.d })
                      }}
                      onPointerUp={() => {
                        const st = stroke.current
                        stroke.current = null
                        setWet(null)
                        if (st && st.d.includes('L'))
                          setStrokes((all) => ({
                            ...all,
                            [st.aid]: [...(all[st.aid] ?? []), st.d],
                          }))
                      }}
                      onClick={(e) => {
                        if (tool === 'draw') return
                        const got = partFrom(a.id, e)
                        if (!got) return
                        if (tool === 'comment') {
                          const r = e.currentTarget.getBoundingClientRect()
                          setCbox({
                            aid: a.id,
                            selector: cssPath(got.el, got.body),
                            target: `${nameOf(got.el)} on ${a.name}`,
                            // A share of the screen, as the server keeps it.
                            x: (e.clientX - r.left) / r.width,
                            y: (e.clientY - r.top) / r.height,
                            left: Math.min(e.clientX + 14, innerWidth - 300),
                            top: Math.min(e.clientY - 10, innerHeight - 230),
                          })
                          setCtext('')
                        } else if (tool === 'edit') startEdit(a.id, got.el, got.body)
                        else pointAt(a.id, got.el, got.body)
                      }}
                    >
                      {hover?.aid === a.id && <div className="dz-hov" style={box(hover.box)} />}
                    </div>
                  )}
                  {mark?.aid === a.id && <div className="dz-mark" style={box(mark.box)} />}
                  {((strokes[a.id]?.length ?? 0) > 0 || wet?.aid === a.id) && (
                    <svg className="dz-ink" viewBox={`0 0 ${a.width} ${h}`} width={a.width} height={h} aria-hidden>
                      {(strokes[a.id] ?? []).map((d, i) => (
                        <path key={i} d={d} />
                      ))}
                      {wet?.aid === a.id && <path d={wet.d} />}
                    </svg>
                  )}
                  {pins.map(
                    ({ c, label }) =>
                      c.artboard === a.id && (
                        <span
                          key={c.id}
                          className={`dz-pin${label === '✓' ? ' sent' : ''}`}
                          style={{
                            left: `${c.x * 100}%`,
                            top: `${c.y * 100}%`,
                            fontSize: 12 / Math.max(view.z, 0.3),
                          }}
                          title={c.text}
                        >
                          {label}
                        </span>
                      ),
                  )}
                </div>
              )}
              {a.notes && !draft && shown >= 240 && (
                <p className="dz-note" style={{ fontSize: 13 / Math.max(view.z, 0.3) }}>
                  {a.notes}
                </p>
              )}
            </section>
          )
        })}
      </div>
      {cbox && (
        <div className="dz-cbox" style={{ left: cbox.left, top: cbox.top }} onPointerDown={(e) => e.stopPropagation()}>
          <p>{cbox.target}</p>
          <textarea
            autoFocus
            value={ctext}
            placeholder="What should change here?"
            onChange={(e) => setCtext(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void sendComment()
              }
            }}
          />
          <label>
            <input type="checkbox" checked={call} onChange={(e) => setCall(e.target.checked)} /> Same change on every screen
          </label>
          <div className="r">
            <button type="button" className="dz-btn" onClick={() => setCbox(null)}>
              Cancel
            </button>
            <button type="button" className="dz-btn pri" disabled={!ctext.trim()} onClick={() => void sendComment()}>
              Comment
            </button>
          </div>
        </div>
      )}
      {toast && <div className="dz-toast">{toast}</div>}
      {play && design && <Play design={design} pages={pages} systemTokens={systemTokens} start={play} onClose={() => setPlay(null)} />}
    </div>
  )
}

/** One tweak's control: a slider, a color, a choice or a value. */
function TweakRow({ t, onChange }: { t: Tweak; onChange: (v: unknown) => void }) {
  const v = t.value
  return (
    <label className="dz-tw">
      <span>
        {t.label}
        <code>{t.kind === 'range' ? `${String(v ?? '')}${t.unit ?? ''}` : String(v ?? '')}</code>
      </span>
      {t.kind === 'range' ? (
        <input type="range" min={t.min ?? 0} max={t.max ?? 100} step={t.step ?? 1} value={Number(v ?? t.min ?? 0)} onChange={(e) => onChange(Number(e.target.value))} />
      ) : t.kind === 'color' ? (
        <input type="color" value={/^#[0-9a-f]{6}$/i.test(String(v)) ? String(v) : '#000000'} onChange={(e) => onChange(e.target.value)} />
      ) : t.kind === 'select' && t.options?.length ? (
        <select value={String(v ?? '')} onChange={(e) => onChange(e.target.value)}>
          {t.options.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      ) : (
        <input type="text" value={String(v ?? '')} onChange={(e) => onChange(e.target.value)} />
      )}
    </label>
  )
}

/** The screens as a working prototype: fields take typing, and anything with
 * data-go (or a link to "#<screen>", or a form's submit) goes to that screen.
 * The page still runs no script; the canvas listens from outside. */
function Play({ design, pages, systemTokens, start, onClose }: { design: Design; pages: Record<string, string>; systemTokens?: Record<string, string>; start: string; onClose: () => void }) {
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
            srcDoc={prepare(pages[a.id] ?? '', design.tweaks, systemTokens)}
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

const box = (r: DOMRect) => ({
  left: r.left,
  top: r.top,
  width: r.width,
  height: r.height,
})

/** The last thing on a page that shows: where the pen is. */
function lastDrawn(d: Document): DOMRect | null {
  let el: Element | null = d.body?.lastElementChild ?? null
  if (!el) return null
  while (el.lastElementChild && !(el instanceof SVGElement) && el.tagName.toLowerCase() !== 'svg') el = el.lastElementChild
  for (let at: Element | null = el; at && at !== d.body; at = at.parentElement) {
    const r = at.getBoundingClientRect()
    if (r.width > 0 && r.height > 0) return r
  }
  return null
}

/** A screen the designer is writing: the page is written into its frame as
 * the words arrive, and the designer's pen sits on the part it just drew. */
function DraftFrame({ draft, z }: { draft: DraftBoard; z: number }) {
  const ref = useRef<HTMLIFrameElement>(null)
  const [ready, setReady] = useState(false)
  const written = useRef('')
  // Null while only styles have been written and nothing shows yet.
  const [pen, setPen] = useState<{ x: number; y: number } | null>(null)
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
    const r = lastDrawn(d)
    if (!r) return
    // A page longer than its frame scrolls along under the pen.
    const over = r.bottom - draft.height + 60
    if (over > 0) d.defaultView?.scrollBy(0, over)
    const y = over > 0 ? r.bottom - over : r.bottom
    setPen({ x: Math.max(12, Math.min(r.left + Math.min(r.width, 220), draft.width - 40)), y: Math.max(12, Math.min(y, draft.height - 30)) })
  }, [ready, draft.html, draft.height, draft.width])
  return (
    <div className="dz-frame" style={{ height: draft.height }}>
      <iframe ref={ref} title={`${draft.name}, being drawn`} sandbox="allow-same-origin" src="about:blank" width={draft.width} height={draft.height} onLoad={() => setReady(true)} />
      {!pen && (
        <div className="dz-under" aria-hidden>
          <i />
          <i />
          <i />
          <i />
          <i />
        </div>
      )}
      <span className="dz-pen" style={{ top: pen?.y ?? 40, left: pen?.x ?? 40, transform: `scale(${1 / Math.max(z, 0.25)})` }} aria-hidden>
        <em>Designer</em>
      </span>
    </div>
  )
}
