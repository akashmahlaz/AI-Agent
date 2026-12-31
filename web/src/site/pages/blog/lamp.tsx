import { useEffect, useRef, type RefObject } from 'react'
import type { Post } from './blog.data'
import { MotifView } from './cover'

/**
 * The lamp: a post's cover that follows the pointer over the list, easing behind it.
 * Hidden by CSS on narrow screens. `post` is the last post hovered (kept while the lamp fades out),
 * `on` whether the pointer is over a post, and `target` where the lamp should go.
 */
export function Lamp({ post, on, target }: { post: Post | null; on: boolean; target: RefObject<{ x: number; y: number }> }) {
  const el = useRef<HTMLDivElement>(null)
  const pos = useRef<{ x: number; y: number } | null>(null)

  useEffect(() => {
    if (!on) {
      pos.current = null
      return
    }
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
    let raf = 0
    const loop = () => {
      const t = target.current
      const p = (pos.current ??= { ...t })
      p.x += (t.x - p.x) * (reduce ? 1 : 0.18)
      p.y += (t.y - p.y) * (reduce ? 1 : 0.18)
      if (el.current) {
        el.current.style.left = `${p.x}px`
        el.current.style.top = `${p.y}px`
      }
      raf = requestAnimationFrame(loop)
    }
    loop()
    return () => cancelAnimationFrame(raf)
  }, [on, target])

  return (
    <div className={on ? 'lamp on' : 'lamp'} ref={el} aria-hidden="true">
      {post && (
        <div className={`cover cv-${post.cover}`}>
          {post.motif && <MotifView motif={post.motif} />}
        </div>
      )}
    </div>
  )
}
