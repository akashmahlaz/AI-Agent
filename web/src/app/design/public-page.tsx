// /d/<token>: a design someone shared with a link. No sign-in: every screen
// in its rows, and any of them in full with its taps working.
import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import '@/app/ui-kit/kit.css'
import { ApiError } from '@/lib/api'
import { NAME } from '@/lib/brand'
import { publicDesignQuery, type Artboard, type PublicDesign } from '@/lib/design'
import { prepare } from './frame'
import { Expand, Play, rowsOf } from './play'
import './public.css'

const route = getRouteApi('/d/$token')

export function PublicDesignPage() {
  const { token } = route.useParams()
  const { screen } = route.useSearch()
  const navigate = route.useNavigate()
  const { data, error, isPending, refetch } = useQuery(publicDesignQuery(token))
  useEffect(() => {
    if (data) document.title = `${data.title} · ${NAME}`
  }, [data])
  const show = (id: string | undefined, replace = false) => void navigate({ search: { screen: id }, replace })
  if (isPending)
    return (
      <Shell>
        <div className="dzv-say" role="status">
          <p>Opening the design…</p>
        </div>
      </Shell>
    )
  if (error || !data) {
    const gone = error instanceof ApiError && error.status === 404
    return (
      <Shell>
        <div className="dzv-say">
          <h1>{gone ? 'This design isn’t shared any more' : 'The design didn’t load'}</h1>
          <p>{gone ? 'The person who shared it turned the link off, or the address is incomplete. Ask them for a new one.' : 'Check your connection and try again.'}</p>
          {!gone && (
            <button type="button" className="btn" onClick={() => void refetch()}>
              Try again
            </button>
          )}
        </div>
      </Shell>
    )
  }
  const open = data.artboards.find((a) => a.id === screen)
  return (
    <Shell title={data.title} count={data.artboards.length}>
      <main className="dzv-rows" inert={!!open}>
        {rowsOf(data.artboards).map((r, _, all) => (
          <section key={r.label}>
            {all.length > 1 && <h2>{r.label || 'More screens'}</h2>}
            <div className={r.boards.every(isPhone) ? 'dzv-row phones' : 'dzv-row'}>
              {r.boards.map((a) => (
                <Card key={a.id} a={a} d={data} onOpen={() => show(a.id)} />
              ))}
            </div>
          </section>
        ))}
      </main>
      {open && <Play design={data} pages={data.pages} start={open.id} back="All screens" onClose={() => show(undefined)} onScreen={(id) => id !== screen && show(id, true)} />}
    </Shell>
  )
}

function Shell({ title, count, children }: { title?: string; count?: number; children: React.ReactNode }) {
  return (
    <div className="kit dzv">
      <header>
        <a href="/" aria-label={NAME}>
          <i className="mark" />
          <span>{NAME}</span>
        </a>
        {title && (
          <>
            <b>{title}</b>
            <small>
              {count} screen{count === 1 ? '' : 's'}
            </small>
          </>
        )}
      </header>
      {children}
    </div>
  )
}

const isPhone = (a: Artboard) => a.device === 'mobile' || a.width <= 480

/** A still copy of the screen, drawn once it is near the window. */
function Card({ a, d, onOpen }: { a: Artboard; d: PublicDesign; onOpen: () => void }) {
  const ref = useRef<HTMLButtonElement>(null)
  const [near, setNear] = useState(false)
  const [w, setW] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const io = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && setNear(true), { rootMargin: '400px' })
    const ro = new ResizeObserver(() => setW(el.clientWidth))
    io.observe(el)
    ro.observe(el)
    return () => {
      io.disconnect()
      ro.disconnect()
    }
  }, [])
  return (
    <button type="button" ref={ref} className={isPhone(a) ? 'dzv-card phone' : 'dzv-card'} onClick={onOpen} title={`See ${a.name} in full`}>
      <span className="pic" style={{ aspectRatio: `${a.width} / ${a.height}` }}>
        {near && w > 0 && <iframe title="" tabIndex={-1} sandbox="allow-same-origin" srcDoc={prepare(d.pages[a.id] ?? '', d.tweaks)} width={a.width} height={a.height} style={{ transform: `scale(${w / a.width})` }} />}
      </span>
      <span className="cap">
        <b>{a.name}</b>
        <Expand s={13} />
      </span>
    </button>
  )
}
