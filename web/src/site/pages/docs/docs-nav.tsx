import { Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { NAV, type NavItem } from './docs.data'

const LETTER = { plan: 'P', code: 'C', test: 'T', review: 'R' } as const

/** Marks the first place `q` appears in `label`. */
function Marked({ label, q }: { label: string; q: string }) {
  const i = q ? label.toLowerCase().indexOf(q) : -1
  if (i < 0) return <>{label}</>
  return (
    <>
      {label.slice(0, i)}
      <mark>{label.slice(i, i + q.length)}</mark>
      {label.slice(i + q.length)}
    </>
  )
}

function ItemBody({ item, q }: { item: NavItem; q: string }) {
  return (
    <>
      {item.agent && (
        <span className={`agent a-${item.agent}`} aria-hidden="true">
          {LETTER[item.agent]}
        </span>
      )}
      <Marked label={item.label} q={q} />
      {item.meta && (
        <>
          {' '}
          <span className="m">{item.meta}</span>
        </>
      )}
    </>
  )
}

type Props = {
  /** Section in view; its first link is marked as the current page. */
  active: string
  open: boolean
  setOpen: (open: boolean) => void
  /** The mobile toggle; when it is hidden the nav is always shown. */
  toggle: RefObject<HTMLButtonElement | null>
}

/** The docs' left navigation: search, grouped links and the mobile drawer. */
export function DocsNav({ active, open, setOpen, toggle }: Props) {
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const navigate = useNavigate()
  const nav = useRef<HTMLElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const links = useRef(new Map<string, HTMLAnchorElement>())

  const groups = useMemo(
    () =>
      NAV.map((g) => {
        const inTitle = g.title.toLowerCase().includes(q)
        const items = g.items.map((item) => ({
          item,
          hit: !q || inTitle || item.label.toLowerCase().includes(q) || item.keys.includes(q),
        }))
        return { ...g, items, any: items.some((x) => x.hit) }
      }),
    [q],
  )
  const none = !groups.some((g) => g.any)
  const isMobile = () => !!toggle.current && getComputedStyle(toggle.current).display !== 'none'

  // "/" jumps to the search box, as on most docs sites.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = document.activeElement?.tagName ?? ''
      if (e.key !== '/' || /INPUT|TEXTAREA/.test(tag)) return
      e.preventDefault()
      if (isMobile()) setOpen(true)
      input.current?.focus()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- isMobile only reads a ref
  }, [setOpen])

  // Keep the current link in view while the page scrolls.
  const firstHash = NAV.flatMap((g) => g.items).find((i) => 'hash' in i && i.hash === active)
  const activeKey = firstHash ? `${firstHash.label}#${active}` : ''
  useEffect(() => {
    const box = nav.current, a = links.current.get(activeKey)
    if (!box || !a || getComputedStyle(box).position !== 'sticky') return
    const nr = box.getBoundingClientRect(), ar = a.getBoundingClientRect()
    if (ar.top < nr.top + 60 || ar.bottom > nr.bottom - 40) box.scrollTop += ar.top - nr.top - nr.height / 3
  }, [activeKey])

  const go = (item: NavItem) => {
    setOpen(false)
    if ('to' in item) void navigate({ to: item.to })
    else {
      location.hash = ''
      location.hash = item.hash
    }
  }

  return (
    <aside className={open ? 'dnav open' : 'dnav'} id="dnav" aria-label="Documentation" ref={nav}>
      <div className="search" role="search">
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <circle cx="7" cy="7" r="4.5" />
          <path d="M10.5 10.5L14 14" />
        </svg>
        <label htmlFor="q" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>
          Search the docs
        </label>
        <input
          ref={input}
          className="input"
          id="q"
          type="search"
          placeholder="Search the docs"
          autoComplete="off"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              const first = groups.flatMap((g) => (g.any ? g.items : [])).find((x) => x.hit)
              if (first) go(first.item)
            }
            if (e.key === 'Escape') {
              setQuery('')
              e.currentTarget.blur()
            }
          }}
        />
        <kbd aria-hidden="true">/</kbd>
      </div>
      <div>
        {groups.map((g) => (
          <div className="ng" key={g.title} hidden={!g.any}>
            <h4>{g.title}</h4>
            <ul>
              {g.items.map(({ item, hit }) => {
                const key = `${item.label}#${'hash' in item ? item.hash : item.to}`
                return (
                  <li key={key} hidden={!hit}>
                    {'to' in item ? (
                      <Link to={item.to} onClick={() => setOpen(false)}>
                        <ItemBody item={item} q={q} />
                      </Link>
                    ) : (
                      <a
                        href={`#${item.hash}`}
                        className={key === activeKey ? 'on' : undefined}
                        onClick={() => setOpen(false)}
                        ref={(el) => {
                          if (el) links.current.set(key, el)
                          else links.current.delete(key)
                        }}
                      >
                        <ItemBody item={item} q={q} />
                      </a>
                    )}
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </div>
      <p className={none ? 'nores show' : 'nores'} role="status">
        No pages match. Try “branch”, “keys” or “events”.
      </p>
    </aside>
  )
}
