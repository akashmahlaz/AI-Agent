import { Link, useNavigate, useRouterState } from '@tanstack/react-router'
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { usePill } from '@/site/live'
import { ContactCard } from './contact-card'
import { BEFORE, HOURS, isPath, PATH_KEYS, PATHS, type PathKey } from './contact.data'
import './contact.css'

const ICONS: Record<PathKey, ReactNode> = {
  sales: (
    <>
      <path d="M2.5 12.5l3.5-4 2.5 2.5 5-6" />
      <path d="M10 5h3.5v3.5" />
    </>
  ),
  support: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <circle cx="8" cy="8" r="2.2" />
      <path d="M4.1 4.1l2.3 2.3M9.6 9.6l2.3 2.3M11.9 4.1L9.6 6.4M6.4 9.6l-2.3 2.3" />
    </>
  ),
  press: (
    <>
      <path d="M2.5 3.5h9v9h-9z" />
      <path d="M11.5 6h2v6a1 1 0 01-2 0M4.5 6h5M4.5 8.5h5M4.5 11h3" />
    </>
  ),
}

/** Contact: pick Sales, Support or Press. The chosen path lives in the address, as #support. */
export function ContactPage() {
  const hash = useRouterState({ select: (s) => s.location.hash })
  const navigate = useNavigate()
  const path: PathKey = isPath(hash) ? hash : 'sales'
  const btnRefs = useRef<Partial<Record<PathKey, HTMLButtonElement | null>>>({})
  const c = PATHS[path]

  // #support names a path, not a place on the page: open at the top, as a fresh page would.
  useEffect(() => {
    if (isPath(window.location.hash.slice(1))) window.scrollTo(0, 0)
  }, [])

  const setPath = (p: PathKey, focus = false) => {
    navigate({ to: '/contact', hash: p, replace: true, resetScroll: false, hashScrollIntoView: false })
    if (focus) btnRefs.current[p]?.focus()
  }
  const onKey = (e: KeyboardEvent) => {
    const i = PATH_KEYS.indexOf(path)
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
      e.preventDefault()
      setPath(PATH_KEYS[(i + 1) % 3]!, true)
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
      e.preventDefault()
      setPath(PATH_KEYS[(i + 2) % 3]!, true)
    }
  }

  return (
    <main className="pg-contact">
      <section className="atmos hero">
        <div className="wrap layout">
          <div>
            <span className="pill">
              <b />
              Contact
            </span>
            <h1 className="h1">Talk to a person.</h1>
            <p className="lead">
              A question about plans, a task that went sideways, or a story you're writing. Choose a path and your message goes straight to the people who can
              help.
            </p>

            <div className="paths" role="radiogroup" aria-label="What is your message about?" onKeyDown={onKey}>
              {PATH_KEYS.map((k) => {
                const p = PATHS[k]
                return (
                  <button
                    key={k}
                    type="button"
                    className="path"
                    role="radio"
                    aria-checked={k === path}
                    tabIndex={k === path ? 0 : -1}
                    ref={(el) => void (btnRefs.current[k] = el)}
                    onClick={() => setPath(k)}
                  >
                    <span className="ic" style={{ background: p.icon.bg }}>
                      <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke={p.icon.stroke} strokeWidth="1.5">
                        {ICONS[k]}
                      </svg>
                    </span>
                    <span>
                      <b>{p.title}</b>
                      <span className="d">{p.desc}</span>
                    </span>
                    <span className="eta">
                      {p.eta}
                      <i>first reply</i>
                    </span>
                  </button>
                )
              })}
            </div>
            <p className="aside" aria-live="polite">
              {c.aside.map((x, i) =>
                typeof x === 'string' ? (
                  x
                ) : (
                  <Link key={i} to={x.to}>
                    {x.t}
                  </Link>
                ),
              )}
            </p>
          </div>

          <ContactCard path={path} />
        </div>
        <div className="fade" />
      </section>

      <section className="before wrap" aria-labelledby="before-h">
        <p className="eyebrow">Before you write</p>
        <h2 className="h3" id="before-h" style={{ marginTop: 8 }}>
          The answer might already be waiting
        </h2>
        <div className="row">
          {BEFORE.map((b) => (
            <Link key={b.to} to={b.to}>
              {b.status && <StatusChip />}
              <b>{b.title}</b>
              <span>{b.text}</span>
            </Link>
          ))}
        </div>
      </section>

      <section className="hours wrap" aria-labelledby="hours-h">
        <div>
          <p className="eyebrow">When we answer</p>
          <h2 className="h2" id="hours-h" style={{ marginTop: 12 }}>
            Real people, honest times
          </h2>
          <p>
            We're a remote team spread across time zones. Support is staffed Monday to Friday, 06:00 to 22:00 UTC. Enterprise customers can reach on-call
            engineers at any hour for blocking issues.
          </p>
        </div>
        <table>
          <thead>
            <tr>
              <th scope="col">Path</th>
              <th scope="col">First reply</th>
              <th scope="col">Hours</th>
            </tr>
          </thead>
          <tbody>
            {HOURS.map((h) => (
              <tr key={h.path + (h.note ?? '')}>
                <td>
                  {h.path}
                  {h.note && <small>{h.note}</small>}
                </td>
                <td>{h.first}</td>
                <td>{h.hours}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </main>
  )
}

/** The live status chip on the "Status" card. */
function StatusChip() {
  const pill = usePill(true)
  return (
    <span className="st" data-level={pill.level}>
      <i />
      {pill.text}
    </span>
  )
}
