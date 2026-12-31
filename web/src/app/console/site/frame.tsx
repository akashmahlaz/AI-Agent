import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/**
 * A page inside the page, as wide as a real screen and scaled to fit: the
 * site's own styles decide by that width, so a phone preview is a phone.
 */
export function Frame({ width, title, children }: { width: number; title: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const [root, setRoot] = useState<HTMLElement | null>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  useEffect(() => {
    const f = frame.current
    if (!f) return
    let mo: MutationObserver | undefined
    const fill = () => {
      const doc = f.contentDocument
      if (!doc) return
      // This page's styles, and those a part loads later.
      const had = new Set<Element>()
      const copy = () => {
        for (const s of document.head.querySelectorAll<HTMLElement>('link[rel=stylesheet],style')) {
          if (had.has(s)) continue
          had.add(s)
          const c = doc.importNode(s, true)
          if (c instanceof HTMLLinkElement || 'href' in c) (c as HTMLLinkElement).href = (s as HTMLLinkElement).href
          doc.head.append(c)
        }
      }
      copy()
      mo?.disconnect()
      mo = new MutationObserver(copy)
      mo.observe(document.head, { childList: true })
      doc.documentElement.lang = 'en'
      // The app fills the window and scrolls inside; a page of the site scrolls itself.
      doc.documentElement.style.cssText = 'height:auto;overflow:auto;background:#fff'
      doc.body.style.cssText = 'height:auto;overflow:visible;margin:0;background:#fff'
      // It is to look at: a link would leave the preview.
      doc.addEventListener('click', (e) => e.preventDefault(), true)
      doc.addEventListener('submit', (e) => e.preventDefault(), true)
      setRoot(doc.body)
    }
    fill()
    // Firefox puts a new document in once the frame has loaded.
    f.addEventListener('load', fill)
    return () => {
      f.removeEventListener('load', fill)
      mo?.disconnect()
    }
  }, [])
  const scale = size.w ? Math.min(1, size.w / width) : 1
  return (
    <div className="st-frame" ref={box}>
      <iframe ref={frame} title={title} tabIndex={-1} style={{ width, height: size.h / scale, transform: `scale(${scale})`, marginLeft: Math.max(0, (size.w - width * scale) / 2) }} />
      {root && createPortal(children, root)}
    </div>
  )
}
