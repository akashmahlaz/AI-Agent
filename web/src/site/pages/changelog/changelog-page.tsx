import { Link } from '@tanstack/react-router'
import { confirmedFromEmail, formError, sendForm, useFormTicket } from '@/site/live'
import { Trap, trapValue } from '@/site/trap'
import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type RefObject } from 'react'
import { useReveal } from '@/site/use-reveal'
import { ALSO_LABEL, AREAS, RELEASES, areaColor, yearPct, type Area, type Release, type Rich } from './changelog.data'
import { ReleaseVisual } from './visuals'
import './changelog.css'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const dot = (c: string) => ({ '--c': c }) as CSSProperties

function RichText({ parts }: { parts: Rich }) {
  return (
    <>
      {parts.map((p, i) =>
        typeof p === 'string' ? (
          p
        ) : (
          <Link key={i} to={p.to} hash={p.hash} style={{ textDecoration: 'underline' }}>
            {p.text}
          </Link>
        ),
      )}
    </>
  )
}

/**
 * Lights the releases above the reading line (45% down the screen) and grows the rail to it.
 * The rail's height is written straight to the element, since it changes on every scroll frame.
 */
function useReading(timeline: RefObject<HTMLDivElement | null>, fill: RefObject<HTMLElement | null>, shown: Release[]) {
  const [lit, setLit] = useState<string[]>([])
  useEffect(() => {
    const onScroll = () => {
      const tl = timeline.current
      if (!tl) return
      const r = tl.getBoundingClientRect(), mid = innerHeight * 0.45
      if (fill.current) fill.current.style.height = `${Math.max(0, Math.min(r.height, mid - r.top))}px`
      const next = shown.filter((rel) => {
        const el = document.getElementById(rel.id)
        return el ? el.getBoundingClientRect().top < mid : false
      }).map((rel) => rel.id)
      setLit((prev) => (prev.join() === next.join() ? prev : next))
    }
    onScroll()
    addEventListener('scroll', onScroll, { passive: true })
    addEventListener('resize', onScroll)
    return () => {
      removeEventListener('scroll', onScroll)
      removeEventListener('resize', onScroll)
    }
  }, [timeline, fill, shown])
  return lit
}

/** The changelog: a map of the year, area filters, and every release on a lit timeline. */
export function ChangelogPage() {
  const root = useRef<HTMLElement>(null)
  useReveal(root)
  const [area, setArea] = useState<Area | 'all'>('all')
  const shown = useMemo(() => (area === 'all' ? RELEASES : RELEASES.filter((r) => r.area === area)), [area])
  const timeline = useRef<HTMLDivElement>(null)
  const fill = useRef<HTMLElement>(null)
  const lit = useReading(timeline, fill, shown)
  const current = lit.length ? RELEASES.find((r) => r.id === lit[lit.length - 1]) : undefined

  return (
    <main className="pg-log" ref={root}>
      <section className="atmos pagehead">
        <div className="wrap">
          <span className="pill">
            <b />
            Latest: {LATEST.version.slice(1)}, {new Date(`${LATEST.date}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}
          </span>
          <h1 className="h1" style={{ marginTop: 24 }}>
            Every release, in the order we shipped it
          </h1>
          <p className="lead">What changed, why we changed it, and what it looks like on your screen. Scroll down the year, or jump to a release from the map.</p>

          <div className="river glass" aria-label="Releases in 2026">
            <div className="top">
              <span>
                <b>2026</b> · {RELEASES.length} releases
              </span>
              <span>{current ? `Reading ${current.version} · ${current.dateLabel}` : 'Jump to a release'}</span>
            </div>
            <div className="months">
              {MONTHS.map((m) => (
                <span key={m}>{m}</span>
              ))}
              {RELEASES.map((r) => (
                <a
                  key={r.id}
                  className={r === current ? 'drop on' : 'drop'}
                  href={`#${r.id}`}
                  aria-label={`${r.version}, ${r.dateLabel}: ${r.title}`}
                  style={{
                    left: `${yearPct(r.date)}%`,
                    '--c': areaColor(r.area),
                    ...(r.tags[1] === 'Major' ? { '--s': '20px' } : {}),
                    ...(shown.includes(r) ? {} : { opacity: 0.25 }),
                  } as CSSProperties}
                >
                  <em>{r.version}</em>
                </a>
              ))}
            </div>
          </div>

          <div className="filters" role="group" aria-label="Filter releases by area">
            <button type="button" aria-pressed={area === 'all'} onClick={() => setArea('all')}>
              All areas
            </button>
            {AREAS.map((a) => (
              <button key={a.id} type="button" aria-pressed={area === a.id} style={dot(a.color)} onClick={() => setArea(a.id)}>
                <i />
                {a.label}
              </button>
            ))}
          </div>
        </div>
        <div className="fade" />
      </section>

      <div className="tl" ref={timeline}>
        <div className="rail" aria-hidden="true">
          <i ref={fill} />
        </div>
        {RELEASES.map((r) => (
          <Entry key={r.id} r={r} hidden={!shown.includes(r)} lit={lit.includes(r.id)} />
        ))}
        <p className={shown.length ? 'empty' : 'empty show'}>
          No releases in this area yet.{' '}
          <button type="button" className="link" onClick={() => setArea('all')}>
            Show all areas
          </button>
        </p>
      </div>

      <div className="older reveal">
        <div className="in">
          <b>Before August 2026</b>
          <p>Earlier releases covered the first private beta: single-agent tasks, the GitHub App, and the review view. Their notes are kept in the docs archive.</p>
          <Link className="link" to="/docs">
            Open the docs
          </Link>
        </div>
      </div>

      <Subscribe />
    </main>
  )
}

function Entry({ r, hidden, lit }: { r: Release; hidden: boolean; lit: boolean }) {
  return (
    <article className={lit ? 'entry lit' : 'entry'} id={r.id} hidden={hidden} style={dot(areaColor(r.area))}>
      <div className="when">
        <time dateTime={r.date}>{r.dateLabel}</time>
        <span className="v">{r.version}</span>
      </div>
      <div className="body">
        <div className="tags">
          {r.tags.map((t, i) => (
            <span className="tag" key={t}>
              {i === 0 && <i />}
              {t}
            </span>
          ))}
        </div>
        <h2>{r.title}</h2>
        <p>
          <RichText parts={r.body} />
        </p>
        <div className={`vis paint ${r.paint}`}>
          <ReleaseVisual kind={r.visual} />
        </div>
        <dl className="also">
          {r.also.map((a, i) => (
            <Also key={i} kind={a.kind} text={a.text} />
          ))}
        </dl>
      </div>
    </article>
  )
}

function Also({ kind, text }: Release['also'][number]) {
  return (
    <>
      <dt className={kind}>{ALSO_LABEL[kind]}</dt>
      <dd>
        <RichText parts={text} />
      </dd>
    </>
  )
}

/** The newest release, and the one after it, from the releases content. */
const LATEST = RELEASES[0]!
const NEXT = (() => {
  const [maj, min] = LATEST.version.slice(1).split('.').map(Number)
  return `${maj}.${(min ?? 0) + 1}`
})()

function Subscribe() {
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  // 'check': waiting for the confirmation link; 'yes': confirmed from the email.
  const [done, setDone] = useState<false | 'check' | 'yes'>(() => (confirmedFromEmail() ? 'yes' : false))
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const ticket = useFormTicket()
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (busy) return
    if (!EMAIL.test(email.trim())) {
      setError('Please enter a valid email address.')
      input.current?.focus()
      return
    }
    const form = e.currentTarget
    setBusy(true)
    try {
      await sendForm('/subscriptions/release-notes', { email: email.trim() }, await ticket(), trapValue(form))
      setError('')
      setDone('check')
    } catch (err) {
      setError(formError(err).message)
      input.current?.focus()
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className={done ? 'sub wrap done' : 'sub wrap'} id="subscribe">
      <div className="paint p3 reveal">
        <div>
          <h2 className="h3">Release notes, once a fortnight</h2>
          <p className="muted" style={{ marginTop: 10 }}>
            One short email when a release ships. No marketing, unsubscribe in one click.
          </p>
        </div>
        <div>
          <form noValidate onSubmit={submit}>
            <label htmlFor="subEmail" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>
              Work email
            </label>
            <input ref={input} className="input" id="subEmail" type="email" placeholder="you@company.com" autoComplete="email" style={{ background: '#fffd' }} value={email} onChange={(e) => setEmail(e.target.value)} />
            <Trap />
            <button className="btn" type="submit" disabled={busy} aria-busy={busy || undefined}>
              Subscribe
            </button>
          </form>
          <p className="err" role="alert">
            {error}
          </p>
          <p className="ok" role="status">
            {done === 'check' ? `✓ Check ${email.trim()} for a link to confirm. The next notes arrive with ${NEXT}.` : `✓ You're on the list. The next notes arrive with ${NEXT}.`}
          </p>
        </div>
      </div>
    </section>
  )
}
