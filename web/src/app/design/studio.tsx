// The design canvas: every option the agent drew, side by side as
// artboards on a pan-and-zoom board. Select any element to edit it
// (text, color, spacing, size, drag, resize), pin comments for the agent,
// tune the agent's live tweaks, keep versions, export, and hand the pick
// to the build. Loaded as its own chunk on first open.
//
// Artboards render in sandboxed iframes without scripts. A transparent
// layer over each one takes the pointer and finds the element under it
// with elementFromPoint, so no script ever runs inside the page.
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { queryClient } from '@/lib/query'
import * as Ic from '@/components/icons'
import {
  addComment,
  colorTokens,
  designQuery,
  designsQuery,
  patchDesign,
  rescanSystem,
  restoreDesign,
  saveArtboard,
  type Artboard,
  type Design,
  type DesignComment,
  type DesignRun,
  type DesignSystem,
  type Tweak,
} from '@/lib/design'
import { asPrompt, bake, exportHtml, exportPdf, exportPng, exportZip, tweakCss } from './export'
import './design.css'

export interface StudioProps {
  conversationId: string
  slug: string | null
  onSlug: (slug: string) => void
  onClose: () => void
  /** Sends a message to the agents from the canvas (refine, build). */
  onRun: (prompt: string, design: DesignRun) => void
  busy: boolean
}

type Tool = 'select' | 'comment' | 'hand'
type Side = 'props' | 'tweaks' | 'comments' | 'versions' | 'system' | null
interface Sel {
  aid: string
  path: number[]
}
interface View {
  x: number
  y: number
  z: number
}

const GAP = 96
const CSP =
  "default-src 'none'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com data:; img-src data: blob: https:; media-src data: https:"

/** The page as loaded into its frame: our CSP and the tweak values first. */
function prepare(html: string, tweaks: Tweak[]): string {
  const head = `<meta data-lc http-equiv="Content-Security-Policy" content="${CSP}"><style data-lc data-lc-tweaks>${tweakCss(tweaks)}</style>`
  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => m + head) : `<!doctype html><html><head>${head}</head><body>${html}</body></html>`
}

/** The page as saved: without anything the canvas added. */
function serialize(doc: Document): string {
  const root = doc.documentElement.cloneNode(true) as HTMLElement
  root.querySelectorAll('[data-lc]').forEach((n) => n.remove())
  root.querySelectorAll('[contenteditable]').forEach((n) => n.removeAttribute('contenteditable'))
  return '<!doctype html>\n' + root.outerHTML
}

const pathOf = (el: Element, body: HTMLElement): number[] => {
  const out: number[] = []
  let cur: Element | null = el
  while (cur && cur !== body) {
    const parent: Element | null = cur.parentElement
    if (!parent) return []
    out.unshift(Array.prototype.indexOf.call(parent.children, cur))
    cur = parent
  }
  return cur === body ? out : []
}
const elAt = (body: HTMLElement, path: number[]): HTMLElement | null => {
  let cur: Element | undefined = body
  for (const i of path) cur = cur?.children[i]
  return (cur as HTMLElement) ?? null
}
/** A CSS path from <body>, for the agent to find the element. */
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
const label = (el: Element) => {
  const text = (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 32)
  const cls = el.classList[0] ? '.' + el.classList[0] : ''
  return `${el.tagName.toLowerCase()}${cls}${text ? ': ' + text : ''}`
}

// WCAG contrast between a text color and the first opaque background up the tree.
const rgb = (s: string): [number, number, number, number] | null => {
  const m = /rgba?\(([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:[ ,/]+([\d.]+))?/.exec(s)
  return m ? [+m[1]!, +m[2]!, +m[3]!, m[4] === undefined ? 1 : +m[4]] : null
}
const lum = ([r, g, b]: number[]) => {
  const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  return 0.2126 * f(r!) + 0.7152 * f(g!) + 0.0722 * f(b!)
}
function contrast(el: HTMLElement): number | null {
  const win = el.ownerDocument.defaultView
  if (!win) return null
  const fg = rgb(win.getComputedStyle(el).color)
  let cur: HTMLElement | null = el
  let bg: ReturnType<typeof rgb> = null
  while (cur) {
    const c = rgb(win.getComputedStyle(cur).backgroundColor)
    if (c && c[3] > 0.9) {
      bg = c
      break
    }
    cur = cur.parentElement
  }
  bg ??= [255, 255, 255, 1]
  if (!fg) return null
  const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x)
  return (a! + 0.05) / (b! + 0.05)
}
const toHex = (s: string) => {
  const c = rgb(s)
  return c ? '#' + c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('') : '#000000'
}

export default function DesignStudio({ conversationId, slug: wanted, onSlug, onClose, onRun, busy }: StudioProps) {
  const list = useQuery(designsQuery(conversationId, true))
  const slug = wanted ?? list.data?.designs[0]?.slug ?? null
  const full = useQuery({ ...designQuery(conversationId, slug ?? ''), enabled: !!slug })

  // The design as edited here; the server's copy replaces it when the agent
  // (or a teammate) changes it and nothing here is waiting to save.
  const [design, setDesign] = useState<Design | null>(null)
  const [loaded, setLoaded] = useState<Record<string, string>>({})
  const pages = useRef<Record<string, string>>({})
  const saved = useRef<Record<string, string>>({})
  const dirty = useRef(new Set<string>())
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const history = useRef(new Map<string, { undo: string[]; redo: string[] }>())
  const frames = useRef(new Map<string, HTMLIFrameElement>())
  const [heights, setHeights] = useState<Record<string, number>>({})
  const [tick, setTick] = useState(0)
  const bump = () => setTick((t) => t + 1)

  const [tool, setTool] = useState<Tool>('select')
  const [side, setSide] = useState<Side>('props')
  const [layers, setLayers] = useState(true)
  const [guides, setGuides] = useState(false)
  const [sel, setSel] = useState<Sel | null>(null)
  const [hover, setHover] = useState<Sel | null>(null)
  const [focusAid, setFocusAid] = useState<string | null>(null)
  const [view, setView] = useState<View>({ x: 80, y: 90, z: 0.5 })
  const [menu, setMenu] = useState<'export' | 'designs' | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [editing, setEditing] = useState<{ aid: string; path: number[]; value: string } | null>(null)
  const [draft, setDraft] = useState<{ aid: string; selector: string; target: string; x: number; y: number; sx: number; sy: number } | null>(null)
  const clip = useRef<string | null>(null)
  const canvas = useRef<HTMLDivElement>(null)
  const regions = useRef<(HTMLElement | null)[]>([])

  const say = useCallback((t: string) => {
    setToast(t)
    setTimeout(() => setToast((x) => (x === t ? null : x)), 2600)
  }, [])

  // Take in the server's copy.
  useEffect(() => {
    const d = full.data
    if (!d) return
    setDesign((cur) => (cur && cur.slug === d.design.slug && dirty.current.size ? { ...d.design, tweaks: cur.tweaks } : d.design))
    const next: Record<string, string> = {}
    for (const a of d.design.artboards) {
      const html = d.pages[a.id] ?? ''
      if (dirty.current.has(a.id)) continue
      if (saved.current[a.id] !== html) {
        saved.current[a.id] = html
        pages.current[a.id] = html
        next[a.id] = html
      }
    }
    if (Object.keys(next).length) setLoaded((l) => ({ ...l, ...next }))
  }, [full.data])

  // A newer version on the server (the agent drew again): fetch it.
  const remoteAt = list.data?.designs.find((x) => x.slug === slug)?.updatedAt
  const asked = useRef<string | null>(null)
  useEffect(() => {
    if (!remoteAt || !full.data || remoteAt === full.data.design.updatedAt || dirty.current.size || asked.current === remoteAt) return
    asked.current = remoteAt
    void full.refetch()
  }, [remoteAt, full])

  const boards = design?.artboards ?? []
  const layout = useMemo(() => {
    let x = 0
    return boards.map((a) => {
      const pos = { a, x, h: Math.max(a.height, heights[a.id] ?? 0) }
      x += a.width + GAP
      return pos
    })
  }, [boards, heights])

  const doc = useCallback((aid: string) => frames.current.get(aid)?.contentDocument ?? null, [])
  const elOf = useCallback(
    (s: Sel | null) => {
      if (!s) return null
      const d = doc(s.aid)
      return d?.body ? elAt(d.body, s.path) : null
    },
    [doc],
  )

  const fit = useCallback(() => {
    const box = canvas.current?.getBoundingClientRect()
    if (!box || !layout.length) return
    const w = layout.reduce((s, p) => s + p.a.width, 0) + GAP * (layout.length - 1)
    const h = Math.max(...layout.map((p) => p.h))
    const z = Math.min((box.width - 120) / w, (box.height - 140) / h, 1)
    setView({ z, x: (box.width - w * z) / 2, y: 70 })
  }, [layout])
  const fitted = useRef<string | null>(null)
  useEffect(() => {
    if (design && fitted.current !== design.slug && layout.length) {
      fitted.current = design.slug
      requestAnimationFrame(fit)
    }
  }, [design, layout, fit])

  // ---- saving

  const save = useCallback(
    (aid: string) => {
      const t = timers.current.get(aid)
      if (t) clearTimeout(t)
      timers.current.set(
        aid,
        setTimeout(() => {
          const html = pages.current[aid]
          if (!slug || html === undefined) return
          saveArtboard(conversationId, slug, aid, html)
            .then((r) => {
              saved.current[aid] = html
              if (pages.current[aid] === html) dirty.current.delete(aid)
              setDesign((cur) => (cur ? { ...r.design, tweaks: cur.tweaks } : r.design))
              queryClient.setQueryData(['design', conversationId, slug], (old: typeof full.data) =>
                old ? { ...old, design: r.design, pages: { ...old.pages, [aid]: html } } : old,
              )
            })
            .catch((e: unknown) => say(e instanceof Error ? e.message : 'Could not save'))
        }, 700),
      )
    },
    [conversationId, slug, say],
  )

  const measure = useCallback((aid: string) => {
    const d = frames.current.get(aid)?.contentDocument
    if (d?.documentElement) setHeights((h) => ({ ...h, [aid]: d.documentElement.scrollHeight }))
  }, [])

  /** Keeps what the DOM now shows as the artboard's new state. */
  const commit = useCallback(
    (aid: string) => {
      const d = doc(aid)
      if (!d) return
      const html = serialize(d)
      const prev = pages.current[aid]
      if (prev === html) return
      const h = history.current.get(aid) ?? { undo: [], redo: [] }
      if (prev !== undefined) h.undo.push(prev)
      if (h.undo.length > 100) h.undo.shift()
      h.redo = []
      history.current.set(aid, h)
      pages.current[aid] = html
      dirty.current.add(aid)
      save(aid)
      measure(aid)
      bump()
    },
    [doc, save, measure],
  )

  const step = useCallback(
    (aid: string, back: boolean) => {
      const h = history.current.get(aid)
      const from = back ? h?.undo : h?.redo
      const html = from?.pop()
      if (!h || html === undefined) return
      ;(back ? h.redo : h.undo).push(pages.current[aid] ?? '')
      pages.current[aid] = html
      dirty.current.add(aid)
      setLoaded((l) => ({ ...l, [aid]: html }))
      save(aid)
    },
    [save],
  )

  // ---- the canvas itself (artboards, pick, tweaks)

  const patch = useCallback(
    async (body: Parameters<typeof patchDesign>[2]) => {
      if (!slug) return
      try {
        const r = await patchDesign(conversationId, slug, body)
        setDesign(r.design)
        void queryClient.invalidateQueries({ queryKey: ['designs', conversationId] })
        if (body.pages) void full.refetch()
      } catch (e) {
        say(e instanceof Error ? e.message : 'Could not save the canvas')
      }
    },
    [conversationId, slug, say, full],
  )

  const tweakTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const setTweak = (id: string, value: unknown) => {
    if (!design) return
    const tweaks = design.tweaks.map((t) => (t.id === id ? { ...t, value } : t))
    setDesign({ ...design, tweaks })
    if (tweakTimer.current) clearTimeout(tweakTimer.current)
    tweakTimer.current = setTimeout(() => void patch({ tweaks }), 600)
  }
  // Tweak values apply to every artboard live.
  useEffect(() => {
    if (!design) return
    const css = tweakCss(design.tweaks)
    for (const a of design.artboards) {
      const st = doc(a.id)?.querySelector('style[data-lc-tweaks]')
      if (st) st.textContent = css
    }
  }, [design, doc, tick])

  const dupBoard = (a: Artboard) => {
    if (!design) return
    let id = `${a.id}-copy`
    for (let n = 2; design.artboards.some((x) => x.id === id); n++) id = `${a.id}-copy-${n}`
    const i = design.artboards.indexOf(a)
    const next = [...design.artboards]
    next.splice(i + 1, 0, { ...a, id, name: `${a.name} copy` })
    void patch({ artboards: next, pages: { [id]: pages.current[a.id] ?? '' } })
  }
  const dropBoard = (a: Artboard) => {
    if (!design || design.artboards.length < 2) return say('A design keeps at least one artboard')
    void patch({ artboards: design.artboards.filter((x) => x.id !== a.id) })
    if (sel?.aid === a.id) setSel(null)
  }
  const moveBoard = (a: Artboard, by: number) => {
    if (!design) return
    const list = [...design.artboards]
    const i = list.indexOf(a)
    const j = i + by
    if (j < 0 || j >= list.length) return
    list.splice(i, 1)
    list.splice(j, 0, a)
    void patch({ artboards: list })
  }
  const renameBoard = (a: Artboard, name: string) => {
    if (!design || !name.trim() || name === a.name) return
    void patch({ artboards: design.artboards.map((x) => (x.id === a.id ? { ...x, name: name.trim() } : x)) })
  }
  const pick = (aid: string | null) => void patch({ picked: aid })

  // ---- element edits

  const edit = useCallback(
    (fn: (el: HTMLElement, body: HTMLElement) => Sel | null | void) => {
      if (!sel) return
      const d = doc(sel.aid)
      const el = elOf(sel)
      if (!d?.body || !el) return
      const next = fn(el, d.body)
      commit(sel.aid)
      if (next !== undefined) setSel(next)
    },
    [sel, doc, elOf, commit],
  )
  const style = (prop: string, value: string, final = false) => {
    const el = elOf(sel)
    if (!el || !sel) return
    el.style.setProperty(prop, value)
    if (final) commit(sel.aid)
    else bump()
  }
  const insert = (kind: 'text' | 'shape' | 'note') => {
    const aid = sel?.aid ?? focusAid ?? boards[0]?.id
    const d = aid ? doc(aid) : null
    if (!aid || !d?.body) return
    const n = d.createElement(kind === 'text' ? 'p' : 'div')
    if (kind === 'text') n.textContent = 'New text'
    if (kind === 'shape') n.setAttribute('style', 'width:160px;height:96px;border-radius:12px;background:#d9e4ff')
    if (kind === 'note') {
      n.className = 'lc-note'
      n.textContent = 'Note'
      n.setAttribute('style', 'max-width:220px;padding:12px 14px;background:#fff6c2;color:#3a3000;border-radius:6px;font:13px/1.45 system-ui;box-shadow:0 6px 18px -8px #0004')
    }
    const at = elOf(sel)
    if (at && at !== d.body) at.after(n)
    else d.body.appendChild(n)
    setSel({ aid, path: pathOf(n, d.body) })
    commit(aid)
  }

  // ---- pointer on an artboard

  const pointAt = (aid: string, e: { clientX: number; clientY: number }, layer: HTMLElement) => {
    const r = layer.getBoundingClientRect()
    const x = (e.clientX - r.left) / view.z
    const y = (e.clientY - r.top) / view.z
    const d = doc(aid)
    const el = d?.elementFromPoint(x, y) as HTMLElement | null
    return { x, y, el: el && d?.body && (el === d.body || d.body.contains(el)) ? el : null, body: d?.body ?? null }
  }

  const drag = useRef<{ aid: string; kind: 'move' | 'size' | 'pan'; sx: number; sy: number; ox: number; oy: number; w: number; h: number; moved: boolean } | null>(null)

  const onLayerDown = (aid: string, e: React.PointerEvent<HTMLDivElement>) => {
    setFocusAid(aid)
    if (tool === 'hand' || e.button === 1 || space.current) return startPan(e)
    const { x, y, el, body } = pointAt(aid, e, e.currentTarget)
    if (!el || !body) return
    if (tool === 'comment') {
      const r = e.currentTarget.getBoundingClientRect()
      const a = boards.find((b) => b.id === aid)
      setDraft({
        aid,
        selector: cssPath(el, body),
        target: label(el),
        x: a ? x / a.width : 0,
        y: a ? y / Math.max(a.height, heights[aid] ?? 0) : 0,
        sx: Math.min(e.clientX, r.right - 10),
        sy: e.clientY,
      })
      return
    }
    const cur = elOf(sel)
    if (cur && sel?.aid === aid && (cur === el || cur.contains(el)) && cur !== body) {
      // Drag the selected element: a translate keeps the page's own layout.
      const t = (cur.style.translate || '0px 0px').split(' ').map((v) => parseFloat(v) || 0)
      drag.current = { aid, kind: 'move', sx: e.clientX, sy: e.clientY, ox: t[0] ?? 0, oy: t[1] ?? 0, w: 0, h: 0, moved: false }
      e.currentTarget.setPointerCapture(e.pointerId)
      return
    }
    setSel({ aid, path: pathOf(el, body) })
  }
  const onLayerMove = (aid: string, e: React.PointerEvent<HTMLDivElement>) => {
    const g = drag.current
    if (g) return dragMove(e)
    if (tool === 'hand') return
    const { el, body } = pointAt(aid, e, e.currentTarget)
    const next = el && body ? { aid, path: pathOf(el, body) } : null
    if (next?.aid !== hover?.aid || next?.path.join() !== hover?.path.join()) setHover(next)
  }
  const dragMove = (e: React.PointerEvent) => {
    const g = drag.current
    if (!g) return
    const dx = (e.clientX - g.sx) / (g.kind === 'pan' ? 1 : view.z)
    const dy = (e.clientY - g.sy) / (g.kind === 'pan' ? 1 : view.z)
    if (Math.abs(dx) + Math.abs(dy) > 2) g.moved = true
    if (g.kind === 'pan') return setView((v) => ({ ...v, x: g.ox + dx, y: g.oy + dy }))
    const el = elOf(sel)
    if (!el) return
    if (g.kind === 'move') el.style.translate = `${Math.round(g.ox + dx)}px ${Math.round(g.oy + dy)}px`
    else {
      el.style.width = `${Math.max(8, Math.round(g.w + dx))}px`
      el.style.height = `${Math.max(8, Math.round(g.h + dy))}px`
    }
    bump()
  }
  const dragEnd = () => {
    const g = drag.current
    drag.current = null
    if (g && g.kind !== 'pan' && g.moved) commit(g.aid)
  }
  const startPan = (e: React.PointerEvent) => {
    drag.current = { aid: '', kind: 'pan', sx: e.clientX, sy: e.clientY, ox: view.x, oy: view.y, w: 0, h: 0, moved: false }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }
  const startSize = (e: React.PointerEvent) => {
    e.stopPropagation()
    const el = elOf(sel)
    if (!el || !sel) return
    const r = el.getBoundingClientRect()
    drag.current = { aid: sel.aid, kind: 'size', sx: e.clientX, sy: e.clientY, ox: 0, oy: 0, w: r.width, h: r.height, moved: false }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }
  const onLayerDbl = (aid: string, e: React.MouseEvent<HTMLDivElement>) => {
    const { el, body } = pointAt(aid, e, e.currentTarget)
    if (!el || !body || el === body) return
    if (el.children.length > 0 && [...el.children].some((c) => !['B', 'I', 'EM', 'STRONG', 'SPAN', 'BR', 'A', 'SMALL'].includes(c.tagName))) return
    setSel({ aid, path: pathOf(el, body) })
    setEditing({ aid, path: pathOf(el, body), value: el.innerText })
  }
  const finishText = (keep: boolean) => {
    if (!editing) return
    const d = doc(editing.aid)
    const el = d?.body ? elAt(d.body, editing.path) : null
    if (keep && el && el.innerText !== editing.value) {
      el.innerText = editing.value
      commit(editing.aid)
    }
    setEditing(null)
  }

  // Wheel: pan, or zoom at the pointer with ⌘/Ctrl (and trackpad pinch).
  useEffect(() => {
    const c = canvas.current
    if (!c) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      if (e.ctrlKey || e.metaKey) {
        const r = c.getBoundingClientRect()
        const px = e.clientX - r.left
        const py = e.clientY - r.top
        setView((v) => {
          const z = Math.min(4, Math.max(0.05, v.z * Math.exp(-e.deltaY * 0.01)))
          return { z, x: px - ((px - v.x) * z) / v.z, y: py - ((py - v.y) * z) / v.z }
        })
      } else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }))
    }
    c.addEventListener('wheel', onWheel, { passive: false })
    return () => c.removeEventListener('wheel', onWheel)
  }, [])
  const zoomBy = (f: number) => {
    const r = canvas.current?.getBoundingClientRect()
    const px = (r?.width ?? 0) / 2
    const py = (r?.height ?? 0) / 2
    setView((v) => {
      const z = Math.min(4, Math.max(0.05, v.z * f))
      return { z, x: px - ((px - v.x) * z) / v.z, y: py - ((py - v.y) * z) / v.z }
    })
  }

  // ---- keyboard (the same keys as Claude Design, plus a few)

  const space = useRef(false)
  useEffect(() => {
    const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))
    const down = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      if (e.key === 'Escape') {
        // The canvas handles Escape, so it never stops the running reply.
        e.preventDefault()
        if (editing) return finishText(false)
        if (draft) return setDraft(null)
        if (menu) return setMenu(null)
        if (typing(e.target)) return (e.target as HTMLElement).blur()
        if (sel) return setSel(sel.path.length ? { ...sel, path: sel.path.slice(0, -1) } : null)
        return onClose()
      }
      if (e.key === 'F6') {
        e.preventDefault()
        const r = regions.current.filter(Boolean) as HTMLElement[]
        const i = r.findIndex((x) => x.contains(document.activeElement))
        r[(i + (e.shiftKey ? -1 : 1) + r.length) % r.length]?.focus()
        return
      }
      if (typing(e.target)) return
      if (e.key === ' ') space.current = true
      const k = e.key.toLowerCase()
      if (mod && k === 'z') {
        e.preventDefault()
        const aid = sel?.aid ?? focusAid
        if (aid) step(aid, !e.shiftKey)
        return
      }
      if (mod && k === 'y') {
        e.preventDefault()
        const aid = sel?.aid ?? focusAid
        if (aid) step(aid, false)
        return
      }
      if (mod && (k === '=' || k === '+')) return e.preventDefault(), zoomBy(1.25)
      if (mod && k === '-') return e.preventDefault(), zoomBy(0.8)
      if (mod && k === '0') return e.preventDefault(), setView((v) => ({ ...v, z: 1 }))
      if (e.shiftKey && e.key === '!') return e.preventDefault(), fit()
      if (mod && k === '\\') return e.preventDefault(), setSide((s) => (s ? null : 'props'))
      if (e.shiftKey && !mod && k === 'g') return setGuides((g) => !g)
      if (!mod && !e.shiftKey && !e.altKey) {
        if (k === 'v') return setTool('select')
        if (k === 'c') return setTool('comment')
        if (k === 'h') return setTool('hand')
        if (k === 't') return insert('text')
        if (k === 'r') return insert('shape')
        if (k === 'n') return insert('note')
        if (k === 'l') return setLayers((l) => !l)
      }
      const el = elOf(sel)
      if (!sel || !el) {
        if (mod && k === 'd' && focusAid) {
          e.preventDefault()
          const a = boards.find((b) => b.id === focusAid)
          if (a) dupBoard(a)
        }
        return
      }
      const body = doc(sel.aid)?.body
      if (!body) return
      const isBody = el === body
      if (e.key === 'Tab') {
        e.preventDefault()
        const sib = (e.shiftKey ? el.previousElementSibling : el.nextElementSibling) as HTMLElement | null
        if (sib && !isBody) setSel({ aid: sel.aid, path: pathOf(sib, body) })
        return
      }
      if (e.key === 'Enter') {
        e.preventDefault()
        if (el.firstElementChild) setSel({ aid: sel.aid, path: [...sel.path, 0] })
        return
      }
      if (isBody) return
      if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault()
        return edit((n, b) => {
          if (e.key === 'ArrowUp' && n.previousElementSibling) n.previousElementSibling.before(n)
          else if (e.key === 'ArrowDown' && n.nextElementSibling) n.nextElementSibling.after(n)
          return { aid: sel.aid, path: pathOf(n, b) }
        })
      }
      if (e.key.startsWith('Arrow') && !mod) {
        e.preventDefault()
        const d = e.shiftKey ? 10 : 1
        const t = (el.style.translate || '0px 0px').split(' ').map((v) => parseFloat(v) || 0)
        const x = (t[0] ?? 0) + (e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0)
        const y = (t[1] ?? 0) + (e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0)
        return edit((n) => void (n.style.translate = `${x}px ${y}px`))
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        return edit((n) => {
          n.remove()
          return { aid: sel.aid, path: sel.path.slice(0, -1) }
        })
      }
      if (mod && k === 'd') {
        e.preventDefault()
        return edit((n, b) => {
          const c = n.cloneNode(true) as HTMLElement
          n.after(c)
          return { aid: sel.aid, path: pathOf(c, b) }
        })
      }
      if (mod && k === 'c') return void (clip.current = el.outerHTML)
      if (mod && k === 'x') {
        clip.current = el.outerHTML
        return edit((n) => {
          n.remove()
          return { aid: sel.aid, path: sel.path.slice(0, -1) }
        })
      }
      if (mod && k === 'v' && clip.current) {
        e.preventDefault()
        const html = clip.current
        return edit((n, b) => {
          const t = n.ownerDocument.createElement('template')
          t.innerHTML = html
          const c = t.content.firstElementChild
          if (!c) return
          n.after(c)
          return { aid: sel.aid, path: pathOf(c, b) }
        })
      }
      if (mod && k === 'g' && !e.shiftKey) {
        e.preventDefault()
        return edit((n, b) => {
          const g = n.ownerDocument.createElement('div')
          n.before(g)
          g.appendChild(n)
          return { aid: sel.aid, path: pathOf(g, b) }
        })
      }
      if (mod && k === 'g' && e.shiftKey) {
        e.preventDefault()
        return edit((n, b) => {
          const first = n.firstElementChild
          n.replaceWith(...n.childNodes)
          return first ? { aid: sel.aid, path: pathOf(first, b) } : { aid: sel.aid, path: sel.path.slice(0, -1) }
        })
      }
      if (e.shiftKey && (k === 'h' || k === 'v')) {
        return edit((n) => {
          const [sx = 1, sy = sx] = (n.style.getPropertyValue('scale') || '1 1').split(' ').map(Number)
          n.style.setProperty('scale', k === 'h' ? `${-sx} ${sy}` : `${sx} ${-sy}`)
        })
      }
    }
    const up = (e: KeyboardEvent) => {
      if (e.key === ' ') space.current = false
    }
    document.addEventListener('keydown', down, true)
    document.addEventListener('keyup', up, true)
    return () => {
      document.removeEventListener('keydown', down, true)
      document.removeEventListener('keyup', up, true)
    }
  })

  // ---- actions to the agents

  const target = sel?.aid ?? focusAid ?? design?.picked ?? boards[0]?.id ?? null
  const targetBoard = boards.find((b) => b.id === target)
  const openComments = (design?.comments ?? []).filter((c) => c.state === 'open' || !c.state)
  const build = async () => {
    if (!design || !targetBoard) return
    await patch({ picked: targetBoard.id })
    onRun(`Build "${targetBoard.name}" from the ${design.title} design.`, { action: 'build', slug: design.slug, artboard: targetBoard.id })
    onClose()
  }
  const sendComments = () => {
    if (!design || !openComments.length) return
    onRun(`Update the ${design.title} design from my ${openComments.length} comment${openComments.length > 1 ? 's' : ''}.`, { action: 'refine', slug: design.slug })
    say('Sent to the designer')
  }
  const more = (a: Artboard, what: 'options' | 'mobile' | 'desktop' | 'states') => {
    if (!design) return
    const ask = {
      options: `Draw 2 more options in the direction of "${a.name}".`,
      mobile: `Add a mobile version of "${a.name}".`,
      desktop: `Add a desktop version of "${a.name}".`,
      states: `Add the empty, loading and error states of "${a.name}" as artboards.`,
    }[what]
    onRun(ask, { action: 'refine', slug: design.slug, artboard: a.id })
    say('Asked the designer')
  }

  const doExport = async (kind: 'html' | 'png' | 'pdf' | 'zip' | 'prompt') => {
    setMenu(null)
    if (!design) return
    try {
      if (kind === 'zip') return exportZip(design, pages.current)
      if (!targetBoard) return
      const html = bake(pages.current[targetBoard.id] ?? '', design.tweaks)
      const name = `${design.slug}-${targetBoard.id}`
      const h = Math.max(targetBoard.height, heights[targetBoard.id] ?? 0)
      if (kind === 'html') exportHtml(name, html)
      if (kind === 'png') await exportPng(name, html, targetBoard.width, h)
      if (kind === 'pdf') exportPdf(html, targetBoard.width, h)
      if (kind === 'prompt') {
        await navigator.clipboard.writeText(asPrompt(design, targetBoard.id))
        say('Copied a prompt to build it anywhere')
      }
    } catch (e) {
      say(e instanceof Error ? e.message : 'Export failed')
    }
  }
  const share = async () => {
    if (!design) return
    await navigator.clipboard.writeText(`${location.origin}/chat/${conversationId}?design=${design.slug}`)
    say('Link copied. Anyone who can see this task can open and comment.')
  }

  // ---- render

  const selEl = elOf(sel)
  const hoverEl = elOf(hover)
  const box = (el: HTMLElement | null) => {
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { left: r.left, top: r.top, width: r.width, height: r.height }
  }
  void tick

  if (!slug && list.isSuccess) {
    return (
      <div className="ds" role="dialog" aria-label="Design canvas">
        <div className="ds-empty">
          <Ic.Palette s={28} />
          <h2>No designs in this task yet</h2>
          <p>Turn on Design in the message box and describe a screen. The designer draws a few options side by side here.</p>
          <button type="button" className="ds-btn" onClick={onClose}>
            Back to the task
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="ds" role="dialog" aria-label="Design canvas">
      <header className="ds-top" tabIndex={-1} ref={(n) => void (regions.current[0] = n)}>
        <button type="button" className="ds-ic" aria-label="Close the canvas (Esc)" title="Close (Esc)" onClick={onClose}>
          <Ic.Close />
        </button>
        <div className="ds-title">
          <button type="button" className="ds-switch" onClick={() => setMenu(menu === 'designs' ? null : 'designs')} aria-haspopup="menu">
            <Ic.Palette s={14} />
            <input
              key={design?.slug}
              defaultValue={design?.title ?? ''}
              aria-label="Design name"
              onClick={(e) => e.stopPropagation()}
              onBlur={(e) => design && e.target.value.trim() && e.target.value !== design.title && void patch({ title: e.target.value.trim() })}
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            />
            <Ic.ChevD />
          </button>
          {menu === 'designs' && (
            <div className="ds-menu" role="menu">
              {list.data?.designs.map((d) => (
                <button key={d.slug} type="button" role="menuitem" className={d.slug === slug ? 'on' : undefined} onClick={() => (onSlug(d.slug), setMenu(null), setSel(null))}>
                  <b>{d.title || d.slug}</b>
                  <span>{d.artboards.length} artboards</span>
                </button>
              ))}
            </div>
          )}
          {design && <span className="ds-ver">v{design.version + 1}</span>}
          {busy && (
            <span className="ds-live">
              <span className="spin" /> The designer is working
            </span>
          )}
        </div>
        <div className="ds-tools" role="toolbar" aria-label="Tools">
          <Tb on={tool === 'select'} label="Select (V)" onClick={() => setTool('select')}>
            <Ic.Cursor />
          </Tb>
          <Tb on={tool === 'hand'} label="Hand (H, or hold Space)" onClick={() => setTool('hand')}>
            <Ic.Hand />
          </Tb>
          <Tb on={tool === 'comment'} label="Comment (C)" onClick={() => setTool('comment')}>
            <Ic.Bubble />
          </Tb>
          <i />
          <Tb label="Text (T)" onClick={() => insert('text')}>
            <Ic.Text />
          </Tb>
          <Tb label="Shape (R)" onClick={() => insert('shape')}>
            <Ic.Square />
          </Tb>
          <Tb label="Note (N)" onClick={() => insert('note')}>
            <Ic.Note />
          </Tb>
          <i />
          <Tb on={layers} label="Layers (L)" onClick={() => setLayers((l) => !l)}>
            <Ic.Layers />
          </Tb>
          <Tb on={guides} label="Guides (Shift G)" onClick={() => setGuides((g) => !g)}>
            <Ic.Grid />
          </Tb>
        </div>
        <div className="ds-acts">
          <Tb on={side === 'tweaks'} label="Tweaks" onClick={() => setSide(side === 'tweaks' ? null : 'tweaks')}>
            <Ic.Sliders />
          </Tb>
          <Tb on={side === 'comments'} label="Comments" onClick={() => setSide(side === 'comments' ? null : 'comments')}>
            <Ic.Bubble />
            {openComments.length > 0 && <em>{openComments.length}</em>}
          </Tb>
          <Tb on={side === 'versions'} label="Versions" onClick={() => setSide(side === 'versions' ? null : 'versions')}>
            <Ic.Clock />
          </Tb>
          <Tb on={side === 'system'} label="Design system" onClick={() => setSide(side === 'system' ? null : 'system')}>
            <Ic.Palette />
          </Tb>
          <div className="ds-rel">
            <Tb label="Export" onClick={() => setMenu(menu === 'export' ? null : 'export')}>
              <Ic.Download />
            </Tb>
            {menu === 'export' && (
              <div className="ds-menu right" role="menu">
                <p>{targetBoard ? targetBoard.name : 'Pick an artboard'}</p>
                <button type="button" role="menuitem" onClick={() => void doExport('png')}>PNG image</button>
                <button type="button" role="menuitem" onClick={() => void doExport('pdf')}>PDF</button>
                <button type="button" role="menuitem" onClick={() => void doExport('html')}>Standalone HTML</button>
                <button type="button" role="menuitem" onClick={() => void doExport('prompt')}>Copy as prompt</button>
                <p>Whole design</p>
                <button type="button" role="menuitem" onClick={() => void doExport('zip')}>ZIP of every artboard</button>
              </div>
            )}
          </div>
          <Tb label="Copy link" onClick={() => void share()}>
            <Ic.Link />
          </Tb>
          <button type="button" className="ds-build" disabled={!targetBoard || busy} onClick={() => void build()} title="Saves the pick in the repository and asks the team to build it">
            Build {targetBoard ? <b>{targetBoard.name}</b> : 'this'}
          </button>
        </div>
      </header>

      <div className="ds-body">
        {layers && (
          <aside className="ds-layers" aria-label="Layers" tabIndex={-1} ref={(n) => void (regions.current[1] = n)}>
            <h3>Layers</h3>
            {boards.map((a) => {
              const d = doc(a.id)
              return (
                <details key={a.id} open={(sel?.aid ?? focusAid ?? boards[0]?.id) === a.id}>
                  <summary className={design?.picked === a.id ? 'picked' : undefined} onClick={() => setFocusAid(a.id)}>
                    {design?.picked === a.id && <Ic.Star s={11} />}
                    {a.name}
                  </summary>
                  {d?.body && <Tree el={d.body} body={d.body} aid={a.id} depth={0} sel={sel} onSel={setSel} onHover={setHover} />}
                </details>
              )
            })}
          </aside>
        )}

        <div
          className={`ds-canvas tool-${tool}${guides ? ' guides' : ''}`}
          ref={(n) => {
            canvas.current = n
            regions.current[2] = n
          }}
          tabIndex={0}
          aria-label="Canvas"
          onPointerDown={(e) => e.target === e.currentTarget && (setSel(null), startPan(e))}
          onPointerMove={dragMove}
          onPointerUp={dragEnd}
        >
          <div className="ds-board" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})` }}>
            {layout.map(({ a, x, h }) => {
              const html = loaded[a.id]
              const mine = (s: Sel | null) => (s?.aid === a.id ? s : null)
              const sb = box(mine(sel) ? selEl : null)
              const hb = box(mine(hover) && hover?.path.join() !== sel?.path.join() ? hoverEl : null)
              const pins = (design?.comments ?? []).filter((c) => c.artboard === a.id && c.state !== 'resolved')
              return (
                <section key={a.id} className={`ds-art${design?.picked === a.id ? ' picked' : ''}${focusAid === a.id ? ' focus' : ''}`} style={{ left: x, width: a.width }}>
                  <header style={{ fontSize: 13 / view.z }}>
                    {design?.picked === a.id && <Ic.Star s={12} />}
                    <input key={a.name} defaultValue={a.name} aria-label="Artboard name" onBlur={(e) => renameBoard(a, e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
                    <span>
                      {a.device} · {a.width}×{a.height}
                    </span>
                    <ArtMenu
                      z={view.z}
                      picked={design?.picked === a.id}
                      onPick={() => pick(design?.picked === a.id ? null : a.id)}
                      onDup={() => dupBoard(a)}
                      onDrop={() => dropBoard(a)}
                      onLeft={() => moveBoard(a, -1)}
                      onRight={() => moveBoard(a, 1)}
                      onMore={(w) => more(a, w)}
                    />
                  </header>
                  {a.notes && (
                    <p className="ds-notes" style={{ fontSize: 12 / view.z }}>
                      {a.notes}
                    </p>
                  )}
                  <div className="ds-frame" style={{ height: h }}>
                    {html !== undefined && (
                      <iframe
                        title={a.name}
                        sandbox="allow-same-origin"
                        srcDoc={prepare(html, [])}
                        width={a.width}
                        height={h}
                        ref={(n) => {
                          if (n) frames.current.set(a.id, n)
                          else frames.current.delete(a.id)
                        }}
                        onLoad={() => {
                          measure(a.id)
                          bump()
                        }}
                      />
                    )}
                    <div
                      className="ds-hit"
                      onPointerDown={(e) => onLayerDown(a.id, e)}
                      onPointerMove={(e) => onLayerMove(a.id, e)}
                      onPointerUp={dragEnd}
                      onPointerLeave={() => setHover(null)}
                      onDoubleClick={(e) => onLayerDbl(a.id, e)}
                    >
                      {hb && <div className="ds-hov" style={hb} />}
                      {sb && (
                        <div className="ds-sel" style={sb}>
                          <span style={{ fontSize: 11 / view.z }}>{selEl ? label(selEl) : ''}</span>
                          <i className="ds-size" style={{ width: 10 / view.z, height: 10 / view.z }} onPointerDown={startSize} />
                        </div>
                      )}
                      {editing?.aid === a.id && sb && (
                        <textarea
                          className="ds-edit"
                          autoFocus
                          style={{ left: sb.left, top: sb.top, width: Math.max(sb.width, 80), minHeight: sb.height, font: selEl?.ownerDocument.defaultView?.getComputedStyle(selEl).font }}
                          value={editing.value}
                          onChange={(e) => setEditing({ ...editing, value: e.target.value })}
                          onPointerDown={(e) => e.stopPropagation()}
                          onBlur={() => finishText(true)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey) {
                              e.preventDefault()
                              finishText(true)
                            }
                          }}
                        />
                      )}
                      {pins.map((c, i) => (
                        <button
                          key={c.id}
                          type="button"
                          className={`ds-pin ${c.state}`}
                          style={{ left: c.x * a.width, top: c.y * h, transform: `translate(-50%,-100%) scale(${1 / view.z})` }}
                          title={`${c.author}: ${c.text}`}
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={() => setSide('comments')}
                        >
                          {i + 1}
                        </button>
                      ))}
                    </div>
                  </div>
                </section>
              )
            })}
          </div>

          <div className="ds-zoom" onPointerDown={(e) => e.stopPropagation()}>
            <button type="button" aria-label="Zoom out" onClick={() => zoomBy(0.8)}>
              −
            </button>
            <button type="button" onClick={() => setView((v) => ({ ...v, z: 1 }))} title="Actual size (⌘0)">
              {Math.round(view.z * 100)}%
            </button>
            <button type="button" aria-label="Zoom in" onClick={() => zoomBy(1.25)}>
              +
            </button>
            <button type="button" onClick={fit} title="Fit (Shift 1)">
              Fit
            </button>
          </div>
          {toast && <div className="ds-toast">{toast}</div>}
          {!boards.length && <div className="ds-wait">{full.isLoading || list.isLoading ? <span className="spin" /> : 'This design has no artboards yet.'}</div>}
        </div>

        {side && design && (
          <aside className="ds-side" aria-label="Panel" tabIndex={-1} ref={(n) => void (regions.current[3] = n)}>
            {side === 'props' && <Props key={sel ? sel.aid + sel.path.join('.') : ''} el={selEl} style={style} onCommit={() => sel && commit(sel.aid)} />}
            {side === 'tweaks' && <Tweaks tweaks={design.tweaks} onChange={setTweak} />}
            {side === 'comments' && (
              <Comments
                comments={design.comments}
                boards={boards}
                busy={busy}
                onSend={sendComments}
                onResolve={(c) =>
                  void patch({ comments: design.comments.map((x) => (x.id === c.id ? { ...x, state: x.state === 'resolved' ? 'open' : 'resolved' } : x)) })
                }
                onDelete={(c) => void patch({ comments: design.comments.filter((x) => x.id !== c.id) })}
              />
            )}
            {side === 'versions' && (
              <Versions
                versions={full.data?.versions ?? []}
                onRestore={async (n) => {
                  if (!slug) return
                  try {
                    await restoreDesign(conversationId, slug, n)
                    dirty.current.clear()
                    saved.current = {}
                    await full.refetch()
                    say(`Restored version ${n}`)
                  } catch (e) {
                    say(e instanceof Error ? e.message : 'Could not restore')
                  }
                }}
              />
            )}
            {side === 'system' && (
              <System
                system={list.data?.system ?? null}
                onScan={async () => {
                  try {
                    await rescanSystem(conversationId)
                    await list.refetch()
                    say('Read the repository again')
                  } catch (e) {
                    say(e instanceof Error ? e.message : 'Could not read the repository')
                  }
                }}
              />
            )}
            <nav className="ds-tabs">
              <button type="button" className={side === 'props' ? 'on' : undefined} onClick={() => setSide('props')}>
                Properties
              </button>
              <button type="button" className={side === 'tweaks' ? 'on' : undefined} onClick={() => setSide('tweaks')}>
                Tweaks
              </button>
              <button type="button" className={side === 'comments' ? 'on' : undefined} onClick={() => setSide('comments')}>
                Comments
              </button>
            </nav>
          </aside>
        )}
      </div>

      {draft && (
        <CommentForm
          draft={draft}
          onCancel={() => setDraft(null)}
          onAdd={async (text, all) => {
            if (!slug) return
            try {
              const r = await addComment(conversationId, slug, { artboard: draft.aid, selector: draft.selector, target: draft.target, text, x: draft.x, y: draft.y, all })
              setDesign((cur) => (cur ? { ...cur, comments: r.design.comments } : r.design))
              setDraft(null)
            } catch (e) {
              say(e instanceof Error ? e.message : 'Could not add the comment')
            }
          }}
        />
      )}
    </div>
  )
}

function Tb({ on, label, onClick, children }: { on?: boolean; label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className={`ds-ic${on ? ' on' : ''}`} aria-label={label} aria-pressed={on} title={label} onClick={onClick}>
      {children}
    </button>
  )
}

function ArtMenu(p: {
  z: number
  picked: boolean
  onPick: () => void
  onDup: () => void
  onDrop: () => void
  onLeft: () => void
  onRight: () => void
  onMore: (w: 'options' | 'mobile' | 'desktop' | 'states') => void
}) {
  const [open, setOpen] = useState(false)
  const s = { fontSize: 12 / p.z } as CSSProperties
  const go = (f: () => void) => () => (setOpen(false), f())
  return (
    <div className="ds-rel ds-artmenu">
      <button type="button" className="ds-dots" aria-label="Artboard actions" onClick={() => setOpen((o) => !o)} style={s}>
        •••
      </button>
      {open && (
        <div className="ds-menu right" role="menu" style={s}>
          <button type="button" role="menuitem" onClick={go(p.onPick)}>{p.picked ? 'Unpick' : 'Pick for the build'}</button>
          <button type="button" role="menuitem" onClick={go(() => p.onMore('options'))}>More options like this</button>
          <button type="button" role="menuitem" onClick={go(() => p.onMore('mobile'))}>Add a mobile version</button>
          <button type="button" role="menuitem" onClick={go(() => p.onMore('desktop'))}>Add a desktop version</button>
          <button type="button" role="menuitem" onClick={go(() => p.onMore('states'))}>Draw its other states</button>
          <button type="button" role="menuitem" onClick={go(p.onDup)}>Duplicate</button>
          <button type="button" role="menuitem" onClick={go(p.onLeft)}>Move left</button>
          <button type="button" role="menuitem" onClick={go(p.onRight)}>Move right</button>
          <button type="button" role="menuitem" className="bad" onClick={go(p.onDrop)}>Delete</button>
        </div>
      )}
    </div>
  )
}

function Tree({ el, body, aid, depth, sel, onSel, onHover }: { el: Element; body: HTMLElement; aid: string; depth: number; sel: Sel | null; onSel: (s: Sel) => void; onHover: (s: Sel | null) => void }) {
  const kids = [...el.children].filter((c) => !c.hasAttribute('data-lc') && !['SCRIPT', 'STYLE', 'META', 'LINK'].includes(c.tagName)).slice(0, 60)
  if (depth > 9) return null
  return (
    <ul>
      {kids.map((c) => {
        const path = pathOf(c, body)
        const on = sel?.aid === aid && sel.path.join() === path.join()
        return (
          <li key={path.join('.')}>
            <button
              type="button"
              className={on ? 'on' : undefined}
              style={{ paddingLeft: 8 + depth * 12 }}
              onClick={() => onSel({ aid, path })}
              onMouseEnter={() => onHover({ aid, path })}
              onMouseLeave={() => onHover(null)}
            >
              {label(c)}
            </button>
            {c.children.length > 0 && depth < 9 && <Tree el={c} body={body} aid={aid} depth={depth + 1} sel={sel} onSel={onSel} onHover={onHover} />}
          </li>
        )
      })}
    </ul>
  )
}

const PROPS: { prop: string; label: string; kind: 'text' | 'color' | 'select'; options?: string[] }[] = [
  { prop: 'font-size', label: 'Size', kind: 'text' },
  { prop: 'font-weight', label: 'Weight', kind: 'select', options: ['300', '400', '500', '600', '700', '800'] },
  { prop: 'line-height', label: 'Line', kind: 'text' },
  { prop: 'letter-spacing', label: 'Tracking', kind: 'text' },
  { prop: 'color', label: 'Text', kind: 'color' },
  { prop: 'background-color', label: 'Fill', kind: 'color' },
  { prop: 'padding', label: 'Padding', kind: 'text' },
  { prop: 'margin', label: 'Margin', kind: 'text' },
  { prop: 'gap', label: 'Gap', kind: 'text' },
  { prop: 'border-radius', label: 'Radius', kind: 'text' },
  { prop: 'border', label: 'Border', kind: 'text' },
  { prop: 'box-shadow', label: 'Shadow', kind: 'text' },
  { prop: 'width', label: 'Width', kind: 'text' },
  { prop: 'height', label: 'Height', kind: 'text' },
  { prop: 'opacity', label: 'Opacity', kind: 'text' },
  { prop: 'display', label: 'Display', kind: 'select', options: ['block', 'flex', 'grid', 'inline-flex', 'inline-block', 'none'] },
  { prop: 'flex-direction', label: 'Direction', kind: 'select', options: ['row', 'column', 'row-reverse', 'column-reverse'] },
]

function Props({ el, style, onCommit }: { el: HTMLElement | null; style: (prop: string, v: string, final?: boolean) => void; onCommit: () => void }) {
  if (!el) {
    return (
      <div className="ds-pane">
        <h3>Properties</h3>
        <p className="ds-hint">Select anything on an artboard. Double-click text to edit it, drag to move, pull the corner to resize. Tab and Enter walk the layers, Alt ↑↓ reorders.</p>
      </div>
    )
  }
  const cs = el.ownerDocument.defaultView?.getComputedStyle(el)
  const ratio = contrast(el)
  const align = (prop: string, v: string) => style(prop, v, true)
  return (
    <div className="ds-pane">
      <h3>{label(el)}</h3>
      <div className="ds-align">
        {(['left', 'center', 'right', 'justify'] as const).map((v) => (
          <button key={v} type="button" className={cs?.textAlign === v ? 'on' : undefined} onClick={() => align('text-align', v)}>
            {v === 'justify' ? '≡' : v[0]!.toUpperCase()}
          </button>
        ))}
        {(['flex-start', 'center', 'flex-end', 'space-between'] as const).map((v) => (
          <button key={v} type="button" title={`justify-content: ${v}`} className={cs?.justifyContent === v ? 'on' : undefined} onClick={() => align('justify-content', v)}>
            {{ 'flex-start': '⇤', center: '↔', 'flex-end': '⇥', 'space-between': '⇹' }[v]}
          </button>
        ))}
        {(['flex-start', 'center', 'flex-end', 'stretch'] as const).map((v) => (
          <button key={'a' + v} type="button" title={`align-items: ${v}`} className={cs?.alignItems === v ? 'on' : undefined} onClick={() => align('align-items', v)}>
            {{ 'flex-start': '⤒', center: '↕', 'flex-end': '⤓', stretch: '⇕' }[v]}
          </button>
        ))}
      </div>
      <div className="ds-grid">
        {PROPS.map((p) => {
          const v = cs?.getPropertyValue(p.prop) ?? ''
          return (
            <label key={p.prop}>
              <span>{p.label}</span>
              {p.kind === 'color' ? (
                <span className="ds-color">
                  <input type="color" value={toHex(v)} onChange={(e) => style(p.prop, e.target.value)} onBlur={onCommit} />
                  <input key={v} defaultValue={v} onBlur={(e) => style(p.prop, e.target.value, true)} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
                </span>
              ) : p.kind === 'select' ? (
                <select value={p.options?.includes(v) ? v : ''} onChange={(e) => style(p.prop, e.target.value, true)}>
                  {!p.options?.includes(v) && <option value="">{v}</option>}
                  {p.options?.map((o) => (
                    <option key={o}>{o}</option>
                  ))}
                </select>
              ) : (
                <input key={v} defaultValue={v} onBlur={(e) => e.target.value !== v && style(p.prop, e.target.value, true)} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
              )}
            </label>
          )
        })}
      </div>
      {ratio !== null && (
        <p className={`ds-contrast ${ratio >= 4.5 ? 'ok' : ratio >= 3 ? 'meh' : 'bad'}`}>
          Contrast {ratio.toFixed(2)}:1 · {ratio >= 7 ? 'AAA' : ratio >= 4.5 ? 'AA' : ratio >= 3 ? 'AA for large text only' : 'fails AA'}
        </p>
      )}
    </div>
  )
}

function Tweaks({ tweaks, onChange }: { tweaks: Tweak[]; onChange: (id: string, v: unknown) => void }) {
  return (
    <div className="ds-pane">
      <h3>Tweaks</h3>
      {!tweaks.length && <p className="ds-hint">The designer adds live controls here (accent color, radius, density). Ask in the chat for the ones you want.</p>}
      {tweaks.map((t) => (
        <label key={t.id} className="ds-tweak">
          <span>
            {t.label}
            <code>
              {String(t.value)}
              {t.kind === 'range' ? t.unit : ''}
            </code>
          </span>
          {t.kind === 'color' ? (
            <input type="color" value={String(t.value ?? '#000000')} onChange={(e) => onChange(t.id, e.target.value)} />
          ) : t.kind === 'select' ? (
            <select value={String(t.value)} onChange={(e) => onChange(t.id, e.target.value)}>
              {t.options?.map((o) => (
                <option key={o}>{o}</option>
              ))}
            </select>
          ) : (
            <input type="range" min={t.min ?? 0} max={t.max ?? 100} step={t.step ?? 1} value={Number(t.value ?? 0)} onChange={(e) => onChange(t.id, Number(e.target.value))} />
          )}
        </label>
      ))}
    </div>
  )
}

function Comments(p: { comments: DesignComment[]; boards: Artboard[]; busy: boolean; onSend: () => void; onResolve: (c: DesignComment) => void; onDelete: (c: DesignComment) => void }) {
  const open = p.comments.filter((c) => c.state === 'open' || !c.state)
  const name = (id: string) => p.boards.find((b) => b.id === id)?.name ?? id
  return (
    <div className="ds-pane">
      <h3>Comments</h3>
      <p className="ds-hint">Press C, then click any element to pin a comment. Teammates who can see this task can comment too.</p>
      <button type="button" className="ds-btn primary" disabled={!open.length || p.busy} onClick={p.onSend}>
        Send {open.length || ''} to the designer
      </button>
      <ul className="ds-comments">
        {p.comments.map((c) => (
          <li key={c.id} className={c.state}>
            <div>
              <b>{c.author}</b>
              <span>
                {name(c.artboard)} · {c.target}
                {c.all ? ' · all artboards' : ''}
              </span>
            </div>
            <p>{c.text}</p>
            <div className="ds-crow">
              <em>{c.state === 'sent' ? 'With the designer' : c.state === 'resolved' ? 'Resolved' : 'Open'}</em>
              <button type="button" onClick={() => p.onResolve(c)}>
                {c.state === 'resolved' ? 'Reopen' : 'Resolve'}
              </button>
              <button type="button" onClick={() => p.onDelete(c)}>
                Delete
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Versions({ versions, onRestore }: { versions: { n: number; at: string; by: string; artboards: number }[]; onRestore: (n: number) => void }) {
  return (
    <div className="ds-pane">
      <h3>Versions</h3>
      <p className="ds-hint">Every redraw by the designer and every few minutes of your edits are kept. Restoring keeps the current state as a version too.</p>
      {!versions.length && <p className="ds-hint">No earlier versions yet.</p>}
      <ul className="ds-versions">
        {[...versions].reverse().map((v) => (
          <li key={v.n}>
            <div>
              <b>Version {v.n}</b>
              <span>
                {v.by === 'agent' ? 'Before the designer redrew' : v.by ? `Before ${v.by}'s edits` : ''} · {v.at ? new Date(v.at).toLocaleString() : ''}
              </span>
            </div>
            <button type="button" className="ds-btn" onClick={() => onRestore(v.n)}>
              Restore
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

function System({ system, onScan }: { system: DesignSystem | null; onScan: () => void }) {
  const colors = system ? colorTokens(system.tokens) : []
  return (
    <div className="ds-pane">
      <h3>Design system</h3>
      <p className="ds-hint">What the designer reads from your repository before drawing, so every option looks like your product. It is saved in the repo for the build.</p>
      <button type="button" className="ds-btn" onClick={onScan}>
        Read the repository again
      </button>
      {!system && <p className="ds-hint">Not read yet. The first design run reads it.</p>}
      {system && (
        <>
          {colors.length > 0 && (
            <div className="ds-swatches">
              {colors.slice(0, 48).map(([k, v]) => (
                <span key={k} title={`${k}: ${v}`}>
                  <i style={{ background: v }} />
                  {k.replace(/^--/, '')}
                </span>
              ))}
            </div>
          )}
          {system.fonts.length > 0 && (
            <p className="ds-kv">
              <b>Fonts</b> {system.fonts.slice(0, 6).join(' · ')}
            </p>
          )}
          {system.frameworks.length > 0 && (
            <p className="ds-kv">
              <b>Stack</b> {system.frameworks.join(' · ')}
            </p>
          )}
          <p className="ds-kv">
            <b>Components</b> {system.components.length}
            {system.shadcn ? ' · shadcn/ui' : ''}
          </p>
          <ul className="ds-files">
            {system.components.slice(0, 40).map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

function CommentForm({ draft, onCancel, onAdd }: { draft: { sx: number; sy: number; target: string }; onCancel: () => void; onAdd: (text: string, all: boolean) => void }) {
  const [text, setText] = useState('')
  const [all, setAll] = useState(false)
  return (
    <form
      className="ds-cform"
      style={{ left: Math.min(draft.sx + 12, window.innerWidth - 300), top: Math.min(draft.sy - 10, window.innerHeight - 200) }}
      onSubmit={(e) => {
        e.preventDefault()
        if (text.trim()) onAdd(text.trim(), all)
      }}
    >
      <p>{draft.target}</p>
      <textarea autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="What should change here?" rows={3} onKeyDown={(e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && (e.currentTarget.form?.requestSubmit())} />
      <label>
        <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Apply to every artboard
      </label>
      <div>
        <button type="button" className="ds-btn" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="ds-btn primary" disabled={!text.trim()}>
          Comment
        </button>
      </div>
    </form>
  )
}
