import { type ComponentType, useEffect, useRef, useState } from 'react'

/** The terminal section, fetched when the reader comes near it, so the first
    screen of the home page does not wait for a recording far below it. */
export function LoveLater() {
  const [Section, setSection] = useState<ComponentType>()
  const place = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!place.current) return
    let live = true
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e?.isIntersecting) return
        io.disconnect()
        void import('./love-section').then((m) => {
          if (live) setSection(() => m.LoveSection)
        })
      },
      { rootMargin: '1200px 0px' },
    )
    io.observe(place.current)
    return () => {
      live = false
      io.disconnect()
    }
  }, [])

  return (
    <div className="love-place" ref={place}>
      {Section && <Section />}
    </div>
  )
}
