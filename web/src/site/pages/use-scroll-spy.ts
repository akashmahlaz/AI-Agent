import { useEffect, useState } from 'react'

/** The id of the section being read, for a page's contents list. */
export function useScrollSpy(ids: string[], rootMargin: string) {
  const [active, setActive] = useState<string | null>(null)
  const key = ids.join(' ')
  useEffect(() => {
    if (!('IntersectionObserver' in window)) return
    const spy = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && setActive(e.target.id)), { rootMargin })
    key.split(' ').forEach((id) => {
      const el = document.getElementById(id)
      if (el) spy.observe(el)
    })
    return () => spy.disconnect()
  }, [key, rootMargin])
  return active
}
