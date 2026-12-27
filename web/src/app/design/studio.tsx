// Design mode's canvas, as approved on Dec 27 (screens 1 to 5): it sits
// beside the designer's chat, and your task list stays on the left. You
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
import { queryClient } from '@/lib/query'
import { addComment, cacheDesign, designQuery, designsQuery, patchDesign, restoreDesign, saveArtboard, type Artboard, type Design, type DraftBoard, type Tweak } from '@/lib/design'
import { asPrompt, bake, exportHtml, exportPdf, exportPng, exportZip, sketchPng, tweakCss } from './export'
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
  /** Bring this screen into view (from Design files). */
  focus?: { id: string; n: number }
  /** Sketches drawn on screens, as PNGs for the next message. */
  onSketch?: (files: File[]) => void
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

/** The page with one element's inner HTML replaced, found by its CSS path. */
function withEdit(page: string, selector: string, inner: string): string | null {
  const doc = new DOMParser().parseFromString(page, 'text/html')
  const el = doc.querySelector(selector)
  if (!el) return null
  el.innerHTML = inner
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
  const list = useQuery(designsQuery(conversationId, busy))
  const drawing = useMemo(() => Object.values(drafts).sort((a, b) => a.i - b.i), [drafts])
  const slug = p.slug ?? list.data?.designs[0]?.slug ?? drawing[0]?.slug ?? null
  // A design drawn for the first time isn't saved until its first screen is.
  const known = !!slug && !!list.data?.designs.some((d) => d.slug === slug)
  const full = useQuery({
    ...designQuery(conversationId, slug ?? ''),
    enabled: known,
  })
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
    // Room for the buttons at the top and the tools at the bottom.
    const z = Math.min((box.width - 120) / worldW, (box.height - 190) / worldH, 1)
    setView({
      z,
      x: (box.width - worldW * z) / 2,
      y: Math.max(84, (box.height - 20 - worldH * z) / 2),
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
    const out: {
      key: string
      d: string
      mx: number
      my: number
      label: string
    }[] = []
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
        x: Math.round(cbox.x),
        y: Math.round(cbox.y),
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
      const next = withEdit(pages[aid] ?? '', selector, el.innerHTML)
      if (!next) return say("Couldn't find that part in the saved screen")
      void saveArtboard(conversationId, design.slug, aid, next)
        .then((r) => {
          cacheDesign(queryClient, conversationId, r.design)
          void queryClient.invalidateQueries({
            queryKey: ['design', conversationId, design.slug],
          })
          say(`Saved your edit as v${r.design.version + 1}`)
        })
        .catch((e: unknown) => say(e instanceof Error ? e.message : 'Could not save the edit'))
    }
    el.contentEditable = 'true'
    el.style.outline = '2px solid #3b6cff'
    el.addEventListener('blur', () => finish(true), { once: true })
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        finish(false)
      } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        el.blur()
      }
    })
    setEditing(aid)
    setHover(null)
    el.focus()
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
        files.push(await sketchPng(`sketch-${aid}`, bake(pages[aid] ?? '', tw), a.width, Math.max(a.height, heights[aid] ?? 0), list))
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

  return (
    <div
      className={`dz tool-${tool}${picking ? ' picking' : ''}${p.flying ? ' flying' : ''}`}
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
        setView((v) => ({
          ...v,
          x: g.ox + e.clientX - g.sx,
          y: g.oy + e.clientY - g.sy,
        }))
      }}
      onPointerUp={() => (pan.current = null)}
    >
      {design && !empty && !picking && (
        <div className="dz-tools" role="toolbar" aria-label="Tools" onPointerDown={(e) => e.stopPropagation()}>
          {TOOLS.map((t) => (
            <button key={t.id} type="button" aria-pressed={tool === t.id} title={`${t.label} (${t.key})`} disabled={busy && t.id !== 'select'} onClick={() => setTool(t.id)}>
              {t.icon}
              <span>{t.label}</span>
              <kbd>{t.key}</kbd>
            </button>
          ))}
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
          {tool === 'comment' ? 'Click a part of a screen to comment on it' : tool === 'edit' ? 'Click any text to type over it. Click away to save.' : 'Draw on a screen to show what you mean'}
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
          <button type="button" className="dz-btn pri" disabled={busy} aria-pressed={!!picking} onClick={() => p.onPicking(picking ? null : design.artboards.map((a) => a.id))}>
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
              <path key={f.key} d={f.d} style={{ strokeWidth: 2.4 / Math.max(view.z, 0.3) }} />
            ))}
          </svg>
        )}
        {flows.map(
          (f) =>
            f.label && (
              <span
                key={f.key}
                className="dz-flowtag"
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
                <div className={editing === a.id ? 'dz-frame editing' : 'dz-frame'} style={{ height: h }}>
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
                        if (d?.documentElement)
                          setHeights((hs) => ({
                            ...hs,
                            [a.id]: d.documentElement.scrollHeight,
                          }))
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
                            x: (e.clientX - r.left) / view.z,
                            y: (e.clientY - r.top) / view.z,
                            left: Math.min(e.clientX + 14, innerWidth - 300),
                            top: Math.min(e.clientY - 10, innerHeight - 230),
                          })
                          setCtext('')
                        } else if (tool === 'edit') startEdit(a.id, got.el, got.body)
                        else
                          p.onPoint({
                            aid: a.id,
                            selector: cssPath(got.el, got.body),
                            label: nameOf(got.el),
                            where: a.name,
                          })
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
                            left: c.x,
                            top: c.y,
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
              {a.notes && !draft && (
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
      {play && design && <Play design={design} pages={pages} start={play} onClose={() => setPlay(null)} />}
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

const box = (r: DOMRect) => ({
  left: r.left,
  top: r.top,
  width: r.width,
  height: r.height,
})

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
