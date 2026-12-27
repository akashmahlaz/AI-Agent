// Design mode's canvas. Turning Design on morphs the task: this canvas
// fills it, the conversation folds into a panel, and the message box stays
// where it is. Every screen the designer draws lands here as an artboard,
// in rows (the flow, other options) with arrows for where taps go, and
// draws itself while the designer writes it. Select any element to edit it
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
  cacheDesign,
  colorTokens,
  designQuery,
  designsQuery,
  patchDesign,
  rescanSystem,
  restoreDesign,
  saveArtboard,
  type Artboard,
  type Design,
  type DesignRun,
  type DesignSystem,
  type DraftBoard,
  type Tweak,
} from '@/lib/design'
import { asPrompt, bake, exportHtml, exportPdf, exportPng, exportZip, sketchPng, tweakCss } from './export'
import './design.css'

export interface StudioProps {
  conversationId: string
  slug: string | null
  onSlug: (slug: string) => void
  onClose: () => void
  /** Sends a message to the agents from the canvas (refine, build). */
  onRun: (prompt: string, design: DesignRun) => void
  busy: boolean
  /** Artboards being written right now, from the run's events. */
  drafts: Record<string, DraftBoard>
  /** Puts a file (a sketch, a screenshot) on the next message. */
  onAttach: (file: File) => void
}

type Tool = 'select' | 'comment' | 'hand' | 'edit' | 'draw'
type Float = 'tweaks' | 'layers' | null
type Menu = 'export' | 'files' | 'versions' | 'system' | null
interface Pos {
  a: Artboard
  draft?: DraftBoard
  x: number
  y: number
  h: number
}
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
const ROWGAP = 150
const LABEL = 56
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

export default function DesignStudio({ conversationId, slug: wanted, onSlug, onClose, onRun, busy, drafts, onAttach }: StudioProps) {
  const list = useQuery(designsQuery(conversationId, true))
  const drawing = useMemo(() => Object.values(drafts).sort((a, b) => a.i - b.i), [drafts])
  const slug = wanted ?? list.data?.designs[0]?.slug ?? drawing[0]?.slug ?? null
  // A design the designer is drawing for the first time isn't saved yet.
  const known = !!slug && !!list.data?.designs.some((d) => d.slug === slug)
  const full = useQuery({ ...designQuery(conversationId, slug ?? ''), enabled: known })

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
  const [float, setFloat] = useState<Float>(null)
  const [mode, setMode] = useState<'canvas' | 'proto'>('canvas')
  const [modal, setModal] = useState<'share' | 'build' | null>(null)
  const [pinOpen, setPinOpen] = useState<string | null>(null)
  // Sketches drawn with the Draw tool, per artboard, as SVG path data.
  const [ink, setInk] = useState<Record<string, string[]>>({})
  const stroke = useRef<{ aid: string; d: string } | null>(null)
  const moved = useRef(false)
  const [guides, setGuides] = useState(false)
  const [sel, setSel] = useState<Sel | null>(null)
  const [hover, setHover] = useState<Sel | null>(null)
  const [focusAid, setFocusAid] = useState<string | null>(null)
  const [view, setView] = useState<View>({ x: 80, y: 90, z: 0.5 })
  const [menu, setMenu] = useState<Menu>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [editing, setEditing] = useState<{ aid: string; path: number[]; value: string } | null>(null)
  const [draft, setDraft] = useState<{ aid: string; selector: string; target: string; x: number; y: number; sx: number; sy: number } | null>(null)
  const clip = useRef<string | null>(null)
  const canvas = useRef<HTMLDivElement>(null)
  const root = useRef<HTMLDivElement>(null)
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

  const boards = useMemo(() => design?.artboards ?? [], [design])
  // This design's artboards in rows by group, with what is being drawn now:
  // a redrawn artboard shows its draft in place, a new one joins its row.
  const mine = useMemo(() => drawing.filter((d) => d.slug === slug), [drawing, slug])
  const lay = useMemo(() => {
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
    const named = rows.length > 1 || rows.some((r) => r.label)
    const pos: Pos[] = []
    const labels: { label: string; y: number; n: number }[] = []
    let y = 0
    for (const r of rows) {
      if (named) {
        labels.push({ label: r.label || 'More screens', y, n: r.items.length })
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
  }, [boards, mine, heights])
  const layout = lay.pos
  const all = useMemo(() => layout.map((p) => p.a), [layout])

  const doc = useCallback((aid: string) => frames.current.get(aid)?.contentDocument ?? null, [])
  const elOf = useCallback(
    (s: Sel | null) => {
      if (!s) return null
      const d = doc(s.aid)
      return d?.body ? elAt(d.body, s.path) : null
    },
    [doc],
  )

  // Fit everything in view, above the message box.
  const userMoved = useRef(false)
  const fit = useCallback(() => {
    const box = canvas.current?.getBoundingClientRect()
    if (!box || !layout.length) return
    const w = Math.max(...layout.map((p) => p.x + p.a.width))
    const h = Math.max(...layout.map((p) => p.y + p.h))
    const z = Math.min((box.width - 120) / w, (box.height - 280) / h, 1)
    setView({ z, x: (box.width - w * z) / 2, y: 84 })
  }, [layout])
  const fitted = useRef('')
  useEffect(() => {
    // Again whenever an artboard joins, until you move the view yourself.
    const key = `${slug}:${layout.length}`
    if (!layout.length || fitted.current === key || (userMoved.current && fitted.current.startsWith(`${slug}:`))) return
    fitted.current = key
    requestAnimationFrame(fit)
  }, [slug, layout, fit])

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
    if (tool === 'draw') {
      // A sketch on the artboard, to send with the next message.
      stroke.current = { aid, d: `M${x.toFixed(1)} ${y.toFixed(1)}` }
      e.currentTarget.setPointerCapture(e.pointerId)
      setInk((k) => ({ ...k, [aid]: [...(k[aid] ?? []), stroke.current!.d] }))
      return
    }
    if (!el || !body) return
    if (tool === 'edit') return editText(aid, el, body)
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
    if (stroke.current?.aid === aid) {
      const { x, y } = pointAt(aid, e, e.currentTarget)
      const st = stroke.current
      st.d += ` L${x.toFixed(1)} ${y.toFixed(1)}`
      setInk((k) => {
        const list = [...(k[aid] ?? [])]
        list[list.length - 1] = st.d
        return { ...k, [aid]: list }
      })
      return
    }
    if (tool === 'hand' || tool === 'draw') return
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
    if (g.kind === 'pan') {
      userMoved.current = true
      return setView((v) => ({ ...v, x: g.ox + dx, y: g.oy + dy }))
    }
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
    stroke.current = null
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
  const editText = (aid: string, el: HTMLElement, body: HTMLElement) => {
    if (el === body) return
    if (el.children.length > 0 && [...el.children].some((c) => !['B', 'I', 'EM', 'STRONG', 'SPAN', 'BR', 'A', 'SMALL'].includes(c.tagName))) return
    setSel({ aid, path: pathOf(el, body) })
    setEditing({ aid, path: pathOf(el, body), value: el.innerText })
  }
  const onLayerDbl = (aid: string, e: React.MouseEvent<HTMLDivElement>) => {
    const { el, body } = pointAt(aid, e, e.currentTarget)
    if (el && body) editText(aid, el, body)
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
      userMoved.current = true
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
      // Typing in the message box belongs to the chat.
      const inside = e.target instanceof Node && !!root.current?.contains(e.target)
      if (typing(e.target) && !inside) return
      if (e.key === 'Escape') {
        // Escape closes what the canvas has open first; with nothing open
        // it goes on to the chat (which stops a running reply).
        const take = () => e.preventDefault()
        if (editing) return take(), finishText(false)
        if (draft) return take(), setDraft(null)
        if (modal) return take(), setModal(null)
        if (menu) return take(), setMenu(null)
        if (pinOpen) return take(), setPinOpen(null)
        if (typing(e.target)) return take(), (e.target as HTMLElement).blur()
        if (mode === 'proto') return take(), setMode('canvas')
        if (sel) return take(), setSel(sel.path.length ? { ...sel, path: sel.path.slice(0, -1) } : null)
        if (float) return take(), setFloat(null)
        return
      }
      if (modal || mode === 'proto') return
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
      if (mod && k === '\\') return e.preventDefault(), setFloat((f) => (f === 'tweaks' ? null : 'tweaks'))
      if (e.shiftKey && !mod && k === 'g') return setGuides((g) => !g)
      if (!mod && !e.shiftKey && !e.altKey) {
        if (k === 'v') return setTool('select')
        if (k === 'c') return setTool('comment')
        if (k === 'h') return setTool('hand')
        if (k === 'e') return setTool('edit')
        if (k === 'd') return setTool('draw')
        if (k === 'p') return setMode('proto')
        if (k === 't') return insert('text')
        if (k === 'r') return insert('shape')
        if (k === 'n') return insert('note')
        if (k === 'l') return setFloat((f) => (f === 'layers' ? null : 'layers'))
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
  const put = useCallback(
    (d: Design) => {
      setDesign((cur) => (cur ? { ...d, tweaks: cur.tweaks } : d))
      cacheDesign(queryClient, conversationId, d)
    },
    [conversationId],
  )
  const comment = async (c: { artboard: string; selector: string; target: string; text: string; x: number; y: number; all: boolean }) => {
    if (!slug || !known) return say('Wait for the first screen to finish drawing')
    try {
      const r = await addComment(conversationId, slug, c)
      put(r.design)
      say('Queued for your next message')
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not add the comment')
    }
  }
  /** A note about the selected element, queued like a comment. */
  const askAbout = (text: string) => {
    const el = elOf(sel)
    const d = sel ? doc(sel.aid) : null
    const a = boards.find((b) => b.id === sel?.aid)
    if (!el || !d?.body || !a || !sel) return
    const r = el.getBoundingClientRect()
    void comment({ artboard: a.id, selector: cssPath(el, d.body), target: label(el), text, x: (r.left + r.width / 2) / a.width, y: r.top / Math.max(a.height, heights[a.id] ?? 0), all: false })
  }
  const askTweak = (text: string) => {
    const a = targetBoard ?? boards[0]
    if (a) void comment({ artboard: a.id, selector: 'body', target: 'Tweaks', text: `Add a tweak: ${text}`, x: 0.5, y: 0.02, all: true })
  }
  const more = (a: Artboard, what: 'options' | 'mobile' | 'desktop' | 'states') => {
    if (!design) return
    const ask = {
      options: `Draw 2 more options in the direction of "${a.name}", in a row named "Other options for ${a.name}".`,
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

  /** The sketch on an artboard, drawn over the page, on the next message. */
  const sendSketch = async (aid: string) => {
    const a = all.find((b) => b.id === aid)
    const strokes = ink[aid] ?? []
    if (!a || !strokes.length || !design) return
    try {
      const h = Math.max(a.height, heights[aid] ?? 0)
      const file = await sketchPng(`Sketch on ${a.name}`, bake(pages.current[aid] ?? '', design.tweaks), a.width, h, strokes)
      onAttach(file)
      setInk((k) => ({ ...k, [aid]: [] }))
      say('The sketch goes with your next message')
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not draw the sketch')
    }
  }

  const goTo = (aid: string) => {
    const p = layout.find((q) => q.a.id === aid)
    const box = canvas.current?.getBoundingClientRect()
    if (!p || !box) return
    userMoved.current = true
    const z = Math.min((box.width - 160) / p.a.width, (box.height - 300) / p.h, 1)
    setView({ z, x: box.width / 2 - (p.x + p.a.width / 2) * z, y: 90 - p.y * z })
    setFocusAid(aid)
    setMenu(null)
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

  const system = list.data?.system ?? null
  const swatches = system ? colorTokens(system.tokens).slice(0, 4) : []
  const inked = Object.entries(ink).filter(([, v]) => v.length)
  const flows = useMemo(() => {
    const out: { key: string; d: string; mx: number; my: number; label: string }[] = []
    for (const p of layout) {
      for (const l of p.a.links ?? []) {
        const q = layout.find((r) => r.a.id === l.to)
        if (!q || q === p) continue
        const sy = p.y + Math.min(p.h, 900) / 2
        const ty = q.y + Math.min(q.h, 900) / 2
        let d: string
        if (q.y === p.y && q.x > p.x) {
          const sx = p.x + p.a.width + 8
          const tx = q.x - 8
          const c = (tx - sx) / 2
          d = `M${sx} ${sy} C${sx + c} ${sy} ${tx - c} ${ty} ${tx} ${ty}`
        } else {
          // Back along the row, or to another row: over the top.
          const sx = p.x + p.a.width / 2
          const tx = q.x + q.a.width / 2
          const top = Math.min(p.y, q.y) - 70
          d = `M${sx} ${p.y - 8} C${sx} ${top} ${tx} ${top} ${tx} ${q.y - 8}`
        }
        const mx = q.y === p.y && q.x > p.x ? (p.x + p.a.width + q.x) / 2 : (p.x + q.x + q.a.width) / 2
        const my = q.y === p.y && q.x > p.x ? (sy + ty) / 2 : Math.min(p.y, q.y) - 52
        out.push({ key: `${p.a.id}>${q.a.id}:${l.label}`, d, mx, my, label: l.label })
      }
    }
    return out
  }, [layout])
  const worldW = Math.max(1, ...layout.map((p) => p.x + p.a.width))
  const worldH = Math.max(1, ...layout.map((p) => p.y + p.h))
  const showStart = !slug && !busy && !drawing.length
  const ghost = busy && !layout.length

  const head = (
    <div className="ds-head" onPointerDown={(e) => e.stopPropagation()}>
      <button type="button" className="ds-ic" aria-label="Leave Design mode" title="Back to the chat" onClick={onClose}>
        <span className="flip"><Ic.ChevR s={14} /></span>
      </button>
      <div className="ds-crumb">
        <input
          key={design?.slug ?? 'new'}
          defaultValue={design?.title ?? (mine[0]?.title || 'New design')}
          aria-label="Design name"
          disabled={!design}
          onBlur={(e) => design && e.target.value.trim() && e.target.value !== design.title && void patch({ title: e.target.value.trim() })}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
        <small>
          {busy ? (
            <>
              <span className="spin" /> {mine.length ? `Drawing ${mine[mine.length - 1]!.name}` : 'The designer is working'}
            </>
          ) : design ? (
            `v${design.version + 1} · ${all.length} screen${all.length === 1 ? '' : 's'}`
          ) : (
            'Nothing drawn yet'
          )}
        </small>
      </div>
      <div className="ds-rel">
        <button type="button" className="ds-pill" aria-expanded={menu === 'files'} onClick={() => setMenu(menu === 'files' ? null : 'files')}>
          <Ic.Layers s={13} /> Design files
        </button>
        {menu === 'files' && (
          <div className="ds-menu" role="menu">
            {(list.data?.designs ?? []).map((d) => (
              <div key={d.slug} className="ds-files-d">
                <button type="button" role="menuitem" className={d.slug === slug ? 'on' : undefined} onClick={() => (onSlug(d.slug), setMenu(null), setSel(null))}>
                  <b>{d.title || d.slug}</b>
                  <span>{d.artboards.length} screens</span>
                </button>
                {d.slug === slug &&
                  all.map((a) => (
                    <button key={a.id} type="button" role="menuitem" className="ds-files-a" onClick={() => goTo(a.id)}>
                      {design?.picked === a.id && <Ic.Star s={11} />}
                      {a.name}
                      <span>{a.group || a.device}</span>
                    </button>
                  ))}
              </div>
            ))}
            {!list.data?.designs.length && <p>Nothing saved yet</p>}
          </div>
        )}
      </div>
      <div className="ds-rel">
        <button type="button" className="ds-pill" aria-expanded={menu === 'system'} title="Your design system, read from the repository" onClick={() => setMenu(menu === 'system' ? null : 'system')}>
          <span className="ds-sw">
            {swatches.length ? swatches.map(([k, v]) => <i key={k} style={{ background: v }} />) : <Ic.Palette s={13} />}
          </span>
          Design system
        </button>
        {menu === 'system' && (
          <div className="ds-menu ds-pop" role="dialog" aria-label="Design system">
            <System
              system={system}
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
          </div>
        )}
      </div>
    </div>
  )

  const acts = (
    <div className="ds-acts" onPointerDown={(e) => e.stopPropagation()}>
      <div className="ds-seg" role="group" aria-label="View">
        <button type="button" aria-pressed={mode === 'canvas'} onClick={() => setMode('canvas')}>
          Canvas
        </button>
        <button type="button" aria-pressed={mode === 'proto'} disabled={!boards.length} onClick={() => setMode('proto')} title="Tap through the flow (P)">
          Prototype
        </button>
      </div>
      <div className="ds-rel">
        <Tb on={menu === 'versions'} label="Versions" onClick={() => setMenu(menu === 'versions' ? null : 'versions')}>
          <Ic.Clock />
        </Tb>
        {menu === 'versions' && (
          <div className="ds-menu right ds-pop" role="dialog" aria-label="Versions">
            <Versions
              versions={full.data?.versions ?? []}
              onRestore={async (n) => {
                if (!slug) return
                try {
                  await restoreDesign(conversationId, slug, n)
                  dirty.current.clear()
                  saved.current = {}
                  await full.refetch()
                  setMenu(null)
                  say(`Restored version ${n}`)
                } catch (e) {
                  say(e instanceof Error ? e.message : 'Could not restore')
                }
              }}
            />
          </div>
        )}
      </div>
      <button type="button" className="ds-btn" disabled={!design} onClick={() => setModal('share')}>
        Share
      </button>
      <div className="ds-rel">
        <button type="button" className="ds-btn" disabled={!design} aria-expanded={menu === 'export'} onClick={() => setMenu(menu === 'export' ? null : 'export')}>
          <Ic.Download s={13} /> Export
        </button>
        {menu === 'export' && (
          <div className="ds-menu right" role="menu">
            <p>{targetBoard ? targetBoard.name : 'Pick an artboard'}</p>
            <button type="button" role="menuitem" onClick={() => void doExport('png')}>PNG image</button>
            <button type="button" role="menuitem" onClick={() => void doExport('pdf')}>PDF</button>
            <button type="button" role="menuitem" onClick={() => void doExport('html')}>Standalone HTML</button>
            <button type="button" role="menuitem" onClick={() => void doExport('prompt')}>Copy as prompt</button>
            <p>Whole design</p>
            <button type="button" role="menuitem" onClick={() => void doExport('zip')}>ZIP of every screen</button>
            <button type="button" role="menuitem" onClick={() => (setMenu(null), setModal('build'))}>Hand off to the team</button>
          </div>
        )}
      </div>
      <button type="button" className="ds-build" disabled={!boards.length || busy} onClick={() => setModal('build')} title="Pick screens and hand them to the team to build">
        <i /> Build
      </button>
    </div>
  )

  const toolbar = (
    <div className="ds-toolbar" role="toolbar" aria-label="Tools" onPointerDown={(e) => e.stopPropagation()}>
      <Tk on={tool === 'select'} label="Select" k="V" onClick={() => setTool('select')}>
        <Ic.Cursor />
      </Tk>
      <Tk on={tool === 'hand'} label="Hand" k="H" onClick={() => setTool('hand')}>
        <Ic.Hand />
      </Tk>
      <Tk on={tool === 'comment'} label="Comment" k="C" onClick={() => setTool('comment')}>
        <Ic.Bubble />
      </Tk>
      <Tk on={tool === 'edit'} label="Edit text" k="E" onClick={() => setTool('edit')}>
        <Ic.Text />
      </Tk>
      <Tk on={tool === 'draw'} label="Draw" k="D" onClick={() => setTool('draw')}>
        <Ic.Pencil />
      </Tk>
      <i className="sep" />
      <Tk on={float === 'tweaks'} label="Tweaks" onClick={() => setFloat(float === 'tweaks' ? null : 'tweaks')}>
        <Ic.Sliders /> Tweaks
      </Tk>
      <Tk on={float === 'layers'} label="Layers" k="L" onClick={() => setFloat(float === 'layers' ? null : 'layers')}>
        <Ic.Layers />
      </Tk>
      <i className="sep" />
      <Tk label="Undo" k="⌘Z" onClick={() => (sel?.aid ?? focusAid) && step((sel?.aid ?? focusAid)!, true)}>
        <span className="flip"><Ic.Retry /></span>
      </Tk>
      <Tk label="Redo" k="⇧⌘Z" onClick={() => (sel?.aid ?? focusAid) && step((sel?.aid ?? focusAid)!, false)}>
        <Ic.Retry />
      </Tk>
    </div>
  )

  return (
    <div className="ds" ref={root} aria-label="Design canvas">
      <div
        className={`ds-canvas tool-${tool}${guides ? ' guides' : ''}`}
        ref={(n) => {
          canvas.current = n
          regions.current[0] = n
        }}
        tabIndex={0}
        aria-label="Canvas"
        onPointerDown={(e) => {
          if (e.target !== e.currentTarget) return
          setSel(null)
          setMenu(null)
          setPinOpen(null)
          startPan(e)
        }}
        onPointerMove={dragMove}
        onPointerUp={dragEnd}
      >
        <div className="ds-board" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})` }}>
          {lay.labels.map((l) => (
            <h4 key={l.label + l.y} className="ds-row" style={{ top: l.y, fontSize: 15 / Math.max(view.z, 0.25) }}>
              {l.label}
              <small>{l.n}</small>
            </h4>
          ))}
          {flows.length > 0 && (
            <svg className="ds-flow" width={worldW} height={worldH} viewBox={`0 0 ${worldW} ${worldH}`} style={{ overflow: 'visible' }} aria-hidden>
              <defs>
                <marker id="ds-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                  <path d="M0 0 10 5 0 10z" fill="context-stroke" />
                </marker>
              </defs>
              {flows.map((f) => (
                <path key={f.key} d={f.d} markerEnd="url(#ds-arrow)" style={{ strokeWidth: 2 / Math.max(view.z, 0.25) }} />
              ))}
            </svg>
          )}
          {flows.map(
            (f) =>
              f.label && (
                <span key={f.key} className="ds-flowtag" style={{ left: f.mx, top: f.my, fontSize: 12 / Math.max(view.z, 0.25) }}>
                  <i />
                  {f.label}
                </span>
              ),
          )}
          {layout.map(({ a, draft: drawn, x, y, h }) => {
            const html = loaded[a.id]
            const mine = (s: typeof sel) => (s?.aid === a.id ? s : null)
            const sb = box(mine(sel) ? selEl : null)
            const hb = box(mine(hover) && hover?.path.join() !== sel?.path.join() ? hoverEl : null)
            const pins = (design?.comments ?? []).filter((c) => c.artboard === a.id && c.state !== 'resolved')
            const strokes = ink[a.id] ?? []
            return (
              <section
                key={a.id}
                className={`ds-art${design?.picked === a.id ? ' picked' : ''}${focusAid === a.id ? ' focus' : ''}${drawn ? ' drawing' : ''}`}
                style={{ left: x, top: y, width: a.width }}
              >
                <header style={{ fontSize: 13 / view.z }}>
                  {design?.picked === a.id && <Ic.Star s={12} />}
                  {drawn ? (
                    <b>{a.name}</b>
                  ) : (
                    <input key={a.name} defaultValue={a.name} aria-label="Artboard name" onBlur={(e) => renameBoard(a, e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
                  )}
                  <span>{drawn ? 'Drawing…' : `${a.device} · ${a.width}×${a.height}`}</span>
                  {!drawn && design && (
                    <ArtMenu
                      z={view.z}
                      picked={design.picked === a.id}
                      onPick={() => pick(design.picked === a.id ? null : a.id)}
                      onDup={() => dupBoard(a)}
                      onDrop={() => dropBoard(a)}
                      onLeft={() => moveBoard(a, -1)}
                      onRight={() => moveBoard(a, 1)}
                      onMore={(w) => more(a, w)}
                    />
                  )}
                </header>
                {a.notes && !drawn && (
                  <p className="ds-notes" style={{ fontSize: 12 / view.z }}>
                    {a.notes}
                  </p>
                )}
                {drawn ? (
                  <DraftFrame draft={drawn} z={view.z} />
                ) : (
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
                    {strokes.length > 0 && (
                      <svg className="ds-ink" width={a.width} height={h} aria-hidden>
                        {strokes.map((d, i) => (
                          <path key={i} d={d} />
                        ))}
                      </svg>
                    )}
                    <div
                      className="ds-hit"
                      onPointerDown={(e) => onLayerDown(a.id, e)}
                      onPointerMove={(e) => onLayerMove(a.id, e)}
                      onPointerUp={dragEnd}
                      onPointerLeave={() => setHover(null)}
                      onDoubleClick={(e) => onLayerDbl(a.id, e)}
                    >
                      {hb && tool !== 'draw' && <div className="ds-hov" style={hb} />}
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
                        <div key={c.id} className="ds-pinwrap" style={{ left: c.x * a.width, top: c.y * h, transform: `scale(${1 / view.z})` }} onPointerDown={(e) => e.stopPropagation()}>
                          <button type="button" className={`ds-pin ${c.state}`} title={`${c.author}: ${c.text}`} aria-expanded={pinOpen === c.id} onClick={() => setPinOpen(pinOpen === c.id ? null : c.id)}>
                            {i + 1}
                          </button>
                          {pinOpen === c.id && design && (
                            <div className="ds-pincard">
                              <b>{c.author}</b>
                              <p>{c.text}</p>
                              <small>{c.state === 'sent' ? 'With the designer' : c.all ? 'Every screen · queued' : 'Queued for your next message'}</small>
                              <div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void patchDesign(conversationId, design.slug, { comments: design.comments.map((x) => (x.id === c.id ? { ...x, state: 'resolved' } : x)) }).then((r) => (put(r.design), setPinOpen(null)))
                                  }
                                >
                                  Resolve
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void patchDesign(conversationId, design.slug, { comments: design.comments.filter((x) => x.id !== c.id) }).then((r) => (put(r.design), setPinOpen(null)))}
                                >
                                  Delete
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            )
          })}
        </div>

        {ghost && (
          <div className="ds-ghost" aria-live="polite">
            <div className="ds-ghostart">
              <i />
              <i />
              <i />
              <i />
            </div>
            <p>
              <span className="spin" /> {system ? 'Reading your design system and planning the screens' : 'Reading your repository and planning the screens'}
            </p>
          </div>
        )}

        {head}
        {toolbar}
        {acts}

        {inked.map(([aid]) => {
          const a = all.find((b) => b.id === aid)
          return (
            a && (
              <div key={aid} className="ds-inkbar" onPointerDown={(e) => e.stopPropagation()}>
                <Ic.Pencil s={13} /> Sketch on <b>{a.name}</b>
                <button type="button" className="ds-btn" onClick={() => setInk((k) => ({ ...k, [aid]: [] }))}>
                  Clear
                </button>
                <button type="button" className="ds-btn primary" onClick={() => void sendSketch(aid)}>
                  Add to message
                </button>
              </div>
            )
          )
        })}

        {float === 'tweaks' && design && (
          <aside className="ds-float" aria-label="Tweaks" onPointerDown={(e) => e.stopPropagation()}>
            <Tweaks tweaks={design.tweaks} onChange={setTweak} onAsk={askTweak} onClose={() => setFloat(null)} />
          </aside>
        )}
        {float === 'layers' && (
          <aside className="ds-float" aria-label="Layers" onPointerDown={(e) => e.stopPropagation()}>
            <div className="ds-pane">
              <h3>
                Layers
                <button type="button" className="ds-ic" aria-label="Close" onClick={() => setFloat(null)}>
                  <Ic.Close s={12} />
                </button>
              </h3>
              <div className="ds-layers">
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
              </div>
            </div>
          </aside>
        )}
        {!float && sel && tool === 'select' && (
          <aside className="ds-float" aria-label="Inspector" onPointerDown={(e) => e.stopPropagation()}>
            <Props key={sel.aid + sel.path.join('.')} el={selEl} style={style} onCommit={() => commit(sel.aid)} />
            <Ask placeholder="Ask about this part" onAsk={askAbout} />
          </aside>
        )}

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
          <button type="button" onClick={() => ((userMoved.current = false), fit())} title="Fit (Shift 1)">
            Fit
          </button>
        </div>
        {toast && <div className="ds-toast">{toast}</div>}
        {!layout.length && !ghost && !showStart && (
          <div className="ds-wait">{full.isLoading || list.isLoading ? <span className="spin" /> : 'This design has no screens yet.'}</div>
        )}
        {showStart && list.isSuccess && <StartSheet system={system} onAttach={onAttach} onStart={(prompt, run) => onRun(prompt, run)} />}
        {mode === 'proto' && design && (
          <Prototype
            design={design}
            pages={pages.current}
            start={targetBoard?.id ?? boards[0]?.id ?? ''}
            onClose={() => setMode('canvas')}
          />
        )}
      </div>

      {draft && (
        <CommentForm
          draft={draft}
          onCancel={() => setDraft(null)}
          onAdd={async (text, every) => {
            await comment({ artboard: draft.aid, selector: draft.selector, target: draft.target, text, x: draft.x, y: draft.y, all: every })
            setDraft(null)
          }}
        />
      )}
      {modal === 'share' && design && <ShareModal design={design} conversationId={conversationId} onClose={() => setModal(null)} say={say} />}
      {modal === 'build' && design && (
        <BuildModal
          design={design}
          pages={pages.current}
          heights={heights}
          initial={design.picked ? [design.picked] : targetBoard ? [targetBoard.id] : []}
          onClose={() => setModal(null)}
          onCopy={async (id) => {
            await navigator.clipboard.writeText(asPrompt(design, id))
            say('Copied a prompt to build it anywhere')
          }}
          onBuild={async (ids) => {
            await patch({ picked: ids[0] ?? null })
            const names = ids.map((i) => boards.find((b) => b.id === i)?.name ?? i)
            onRun(`Build ${names.map((n) => `"${n}"`).join(', ')} from the ${design.title} design.`, { action: 'build', slug: design.slug, artboard: ids[0], artboards: ids })
            setModal(null)
            onClose()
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

function Tweaks({ tweaks, onChange, onAsk, onClose }: { tweaks: Tweak[]; onChange: (id: string, v: unknown) => void; onAsk: (text: string) => void; onClose: () => void }) {
  return (
    <div className="ds-pane">
      <h3>
        Tweaks
        <button type="button" className="ds-ic" aria-label="Close" onClick={onClose}>
          <Ic.Close s={12} />
        </button>
      </h3>
      <p className="ds-hint">Live controls the designer made for this design. They change every screen at once.</p>
      {!tweaks.length && <p className="ds-hint">None yet. Ask for one below, like an accent color or corner radius.</p>}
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
      <Ask placeholder="Ask for a control" onAsk={onAsk} />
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
        <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Same change on every screen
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

/** A toolbar button with its shortcut. */
function Tk({ on, label, k, onClick, children }: { on?: boolean; label: string; k?: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className="tb" aria-label={label} aria-pressed={on} title={k ? `${label} (${k})` : label} onClick={onClick}>
      {children}
      {k && k.length === 1 && <kbd>{k}</kbd>}
    </button>
  )
}

/** One line to ask the designer something, queued with the next message. */
function Ask({ placeholder, onAsk }: { placeholder: string; onAsk: (text: string) => void }) {
  const [text, setText] = useState('')
  return (
    <form
      className="ds-ask"
      onSubmit={(e) => {
        e.preventDefault()
        if (!text.trim()) return
        onAsk(text.trim())
        setText('')
      }}
    >
      <input value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} aria-label={placeholder} />
      <button type="submit" className="ds-btn" disabled={!text.trim()}>
        Queue
      </button>
    </form>
  )
}

/** An artboard the designer is writing: the page is written into its frame
 * as the words arrive, and the designer's pen sits where it writes. */
function DraftFrame({ draft, z }: { draft: DraftBoard; z: number }) {
  const ref = useRef<HTMLIFrameElement>(null)
  const [ready, setReady] = useState(false)
  const written = useRef('')
  const [pen, setPen] = useState(24)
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
    setPen(Math.max(24, Math.min(h, draft.height - 30)))
  }, [ready, draft.html, draft.height])
  return (
    <div className="ds-frame" style={{ height: draft.height }}>
      <iframe ref={ref} title={`${draft.name}, being drawn`} sandbox="allow-same-origin" src="about:blank" width={draft.width} height={draft.height} onLoad={() => setReady(true)} />
      <span className="ds-pen" style={{ top: pen, transform: `scale(${1 / Math.max(z, 0.2)})` }} aria-hidden>
        <em>Designer</em>
      </span>
    </div>
  )
}

const KINDS: { id: NonNullable<DesignRun['kind']>; name: string; hint: string }[] = [
  { id: 'flow', name: 'Screens and flow', hint: 'Every screen of a journey, joined by taps' },
  { id: 'page', name: 'One page', hint: 'A landing page, a dashboard, a form' },
  { id: 'wireframe', name: 'Wireframe', hint: 'Quick grey boxes to agree the layout' },
  { id: 'redesign', name: 'Redesign', hint: 'Start from a screen you already have' },
]

/** What a new design starts from: the kind, the context and the brief. */
function StartSheet({ system, onAttach, onStart }: { system: DesignSystem | null; onAttach: (f: File) => void; onStart: (prompt: string, run: DesignRun) => void }) {
  const [kind, setKind] = useState<NonNullable<DesignRun['kind']>>('flow')
  const [brief, setBrief] = useState('')
  const [site, setSite] = useState('')
  const [siteOpen, setSiteOpen] = useState(false)
  const [shots, setShots] = useState<string[]>([])
  const [options, setOptions] = useState(3)
  const [device, setDevice] = useState('auto')
  const picker = useRef<HTMLInputElement>(null)
  const colors = system ? colorTokens(system.tokens).slice(0, 5) : []
  const start = () => {
    const parts = [brief.trim()]
    if (site.trim()) parts.push(`Match the look and feel of ${site.trim()}.`)
    onStart(parts.filter(Boolean).join('\n\n'), { action: 'explore', options, device, kind })
  }
  return (
    <div className="ds-start" onPointerDown={(e) => e.stopPropagation()}>
      <form
        className="ds-sheet"
        onSubmit={(e) => {
          e.preventDefault()
          if (brief.trim()) start()
        }}
      >
        <h2>What should we design?</h2>
        <p className="ds-lead">The designer reads your repository first, so every screen looks like your product. You watch them draw.</p>
        <div className="ds-kinds" role="radiogroup" aria-label="Kind">
          {KINDS.map((k) => (
            <button key={k.id} type="button" role="radio" aria-checked={kind === k.id} onClick={() => setKind(k.id)}>
              <b>{k.name}</b>
              <small>{k.hint}</small>
            </button>
          ))}
        </div>
        <div className="ds-ctx">
          <span className="ds-chip on" title={system ? `${Object.keys(system.tokens).length} tokens, ${system.components.length} components` : 'Read on the first run'}>
            <span className="ds-sw">{colors.length ? colors.map(([k, v]) => <i key={k} style={{ background: v }} />) : <Ic.Palette s={13} />}</span>
            {system ? 'Your design system' : 'Reads your design system'}
          </span>
          <button type="button" className="ds-chip" onClick={() => picker.current?.click()}>
            <Ic.Attach s={13} /> {shots.length ? `${shots.length} screenshot${shots.length > 1 ? 's' : ''}` : 'Add a screenshot'}
          </button>
          <button type="button" className={site ? 'ds-chip on' : 'ds-chip'} onClick={() => setSiteOpen((o) => !o)}>
            <Ic.Globe s={13} /> {site ? 'Site added' : 'Match a site'}
          </button>
          <input
            ref={picker}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(e) => {
              for (const f of Array.from(e.target.files ?? [])) {
                onAttach(f)
                setShots((s) => [...s, f.name])
              }
              e.target.value = ''
            }}
          />
        </div>
        {siteOpen && <input className="ds-in" value={site} onChange={(e) => setSite(e.target.value)} placeholder="https://a-site-whose-feel-you-like.com" aria-label="Site to match" />}
        <textarea
          className="ds-in"
          autoFocus
          rows={4}
          value={brief}
          onChange={(e) => setBrief(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && e.currentTarget.form?.requestSubmit()}
          placeholder={kind === 'redesign' ? 'Which screen, and what feels wrong about it today?' : 'Who is it for, and what should they feel? A checkout that feels like a gift, a dashboard a nurse reads at 3 AM…'}
          aria-label="Brief"
        />
        <div className="ds-foot">
          <label>
            <select value={options} onChange={(e) => setOptions(Number(e.target.value))} aria-label="Options">
              {[1, 2, 3, 4].map((n) => (
                <option key={n} value={n}>
                  {n} {n === 1 ? 'direction' : 'directions'}
                </option>
              ))}
            </select>
          </label>
          <label>
            <select value={device} onChange={(e) => setDevice(e.target.value)} aria-label="Screen size">
              <option value="auto">Any size</option>
              <option value="mobile">Phone</option>
              <option value="tablet">Tablet</option>
              <option value="desktop">Desktop</option>
              <option value="poster">Poster</option>
            </select>
          </label>
          <span className="sp" />
          <button type="submit" className="ds-build" disabled={!brief.trim()}>
            <i /> Start designing
          </button>
        </div>
      </form>
    </div>
  )
}

/** Tap through the screens: anything marked data-go="<artboard>" goes there. */
function Prototype({ design, pages, start, onClose }: { design: Design; pages: Record<string, string>; start: string; onClose: () => void }) {
  const [trail, setTrail] = useState<string[]>([start])
  const [spots, setSpots] = useState(false)
  const [rects, setRects] = useState<{ to: string; left: number; top: number; width: number; height: number }[]>([])
  const frame = useRef<HTMLIFrameElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const [fitZ, setFitZ] = useState(1)
  const cur = trail[trail.length - 1] ?? start
  const a = design.artboards.find((b) => b.id === cur) ?? design.artboards[0]
  useEffect(() => {
    const r = stage.current?.getBoundingClientRect()
    if (!r || !a) return
    setFitZ(Math.min((r.width - 60) / a.width, (r.height - 120) / a.height, 1))
  }, [a])
  if (!a) return null
  const go = (to: string) => design.artboards.some((b) => b.id === to) && setTrail((t) => [...t, to])
  const measure = () => {
    const d = frame.current?.contentDocument
    if (!d) return
    setRects(
      [...d.querySelectorAll<HTMLElement>('[data-go]')].map((n) => {
        const r = n.getBoundingClientRect()
        return { to: n.dataset.go ?? '', left: r.left, top: r.top, width: r.width, height: r.height }
      }),
    )
  }
  const mobile = a.device === 'mobile' || a.width <= 480
  return (
    <div className="ds-proto" ref={stage} onPointerDown={(e) => e.stopPropagation()}>
      <div className="ds-protobar">
        <button type="button" className="ds-btn" onClick={onClose}>
          Back to canvas
        </button>
        <span className="ds-crumbs">
          {trail.slice(-4).map((id, i, l) => (
            <span key={i}>
              {i > 0 && ' › '}
              {i === l.length - 1 ? <b>{design.artboards.find((b) => b.id === id)?.name ?? id}</b> : design.artboards.find((b) => b.id === id)?.name ?? id}
            </span>
          ))}
        </span>
        <button type="button" className="ds-btn" disabled={trail.length < 2} onClick={() => setTrail((t) => t.slice(0, -1))}>
          Back
        </button>
        <button type="button" className="ds-btn" onClick={() => setTrail([start])}>
          Start over
        </button>
        <label className="ds-check">
          <input type="checkbox" checked={spots} onChange={(e) => setSpots(e.target.checked)} /> Show tap areas
        </label>
        <button type="button" className="ds-btn" onClick={() => void stage.current?.requestFullscreen?.()}>
          Present
        </button>
      </div>
      <div className={mobile ? 'ds-device phone' : 'ds-device'} style={{ width: a.width * fitZ + (mobile ? 20 : 0), height: a.height * fitZ + (mobile ? 20 : 0) }}>
        <div className="ds-screen slide" key={cur} style={{ width: a.width, height: a.height, transform: `scale(${fitZ})` }}>
          <iframe ref={frame} title={a.name} sandbox="allow-same-origin" srcDoc={prepare(bake(pages[a.id] ?? '', design.tweaks), [])} width={a.width} height={a.height} onLoad={measure} />
          <div
            className="ds-taps"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect()
              const d = frame.current?.contentDocument
              const el = d?.elementFromPoint((e.clientX - r.left) / fitZ, (e.clientY - r.top) / fitZ)
              const to = (el?.closest('[data-go]') as HTMLElement | null)?.dataset.go
              if (to) go(to)
              else {
                const link = a.links?.[0]
                if (link && !rects.length) go(link.to)
              }
            }}
          >
            {spots && rects.map((t, i) => <i key={i} style={{ left: t.left, top: t.top, width: t.width, height: t.height }} title={`Goes to ${t.to}`} />)}
          </div>
        </div>
      </div>
      {!rects.length && <p className="ds-protohint">{a.links?.length ? 'Tap the screen to go on.' : 'This screen has no taps yet. Ask the designer to join the screens into a flow.'}</p>}
    </div>
  )
}

function Modal({ title, lead, onClose, children }: { title: string; lead: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="ds-scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="ds-modal" role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        <p className="ds-lead">{lead}</p>
        {children}
      </div>
    </div>
  )
}

function ShareModal({ design, conversationId, onClose, say }: { design: Design; conversationId: string; onClose: () => void; say: (t: string) => void }) {
  const url = `${location.origin}/chat/${conversationId}?design=${design.slug}`
  return (
    <Modal title={`Share ${design.title}`} lead="The link opens this canvas in the task. People who can open the task can see every screen and pin comments; only you send messages to the designer." onClose={onClose}>
      <div className="ds-link">
        <input readOnly value={url} aria-label="Link" onFocus={(e) => e.target.select()} />
        <button
          type="button"
          className="ds-btn primary"
          onClick={() =>
            void navigator.clipboard.writeText(url).then(() => {
              say('Link copied')
              onClose()
            })
          }
        >
          <Ic.Link s={13} /> Copy link
        </button>
      </div>
      <p className="ds-note">To let someone in, add them to this task from its people menu at the top of the chat.</p>
      <div className="ds-foot">
        <span className="sp" />
        <button type="button" className="ds-btn" onClick={onClose}>
          Done
        </button>
      </div>
    </Modal>
  )
}

function BuildModal(p: {
  design: Design
  pages: Record<string, string>
  heights: Record<string, number>
  initial: string[]
  onClose: () => void
  onCopy: (id: string) => void
  onBuild: (ids: string[]) => void
}) {
  const [picked, setPicked] = useState<string[]>(p.initial.length ? p.initial : p.design.artboards.slice(0, 1).map((a) => a.id))
  const flip = (id: string) => setPicked((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]))
  return (
    <Modal title="Hand it to the team" lead="Pick the screens to build. They're saved in the repository with a hand-off note, so the code matches what you see here." onClose={p.onClose}>
      <div className="ds-picks">
        {p.design.artboards.map((a) => {
          const scale = 168 / a.width
          return (
            <button key={a.id} type="button" className="ds-pickcard" aria-pressed={picked.includes(a.id)} onClick={() => flip(a.id)}>
              <span className="ds-mini" style={{ height: Math.min(130, a.height * scale) }}>
                <iframe
                  title=""
                  tabIndex={-1}
                  sandbox="allow-same-origin"
                  srcDoc={prepare(bake(p.pages[a.id] ?? '', p.design.tweaks), [])}
                  width={a.width}
                  height={Math.max(a.height, p.heights[a.id] ?? 0)}
                  style={{ transform: `scale(${scale})` }}
                />
              </span>
              <b>{a.name}</b>
              <small>{a.group || a.device}</small>
              <i className="ds-tick">
                <Ic.Check s={11} />
              </i>
            </button>
          )
        })}
      </div>
      <div className="ds-how">
        <div>
          <span className="ag p">P</span>
          <p>
            <b>Planner</b> splits the screens into steps and finds the components you already have.
          </p>
        </div>
        <div>
          <span className="ag c">C</span>
          <p>
            <b>Coder</b> builds them in your stack, with your tokens, in this task's workspace.
          </p>
        </div>
        <div>
          <span className="ag r">R</span>
          <p>
            <b>Reviewer</b> holds the result against the design before you open the pull request.
          </p>
        </div>
      </div>
      <div className="ds-foot">
        <small>
          {picked.length} screen{picked.length === 1 ? '' : 's'} picked
        </small>
        <button type="button" className="ds-btn" disabled={!picked[0]} onClick={() => picked[0] && p.onCopy(picked[0])}>
          Copy as prompt
        </button>
        <button type="button" className="ds-build" disabled={!picked.length} onClick={() => p.onBuild(picked)}>
          <i /> Send to the team
        </button>
      </div>
    </Modal>
  )
}
