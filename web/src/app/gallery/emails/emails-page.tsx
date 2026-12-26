// /emails: every email the product sends, inside a mail client frame, with
// a list to switch between them and toggles for phone width, a dark mail
// client and the plain-text part (site/emails.html). The emails are real
// components (web/src/emails) written so they can be sent as they are.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { Link, useLocation, useNavigate, useRouter } from '@tanstack/react-router'
import { Menu } from '@/components/icons'
import { NAME } from '@/lib/brand'
import { useSidebar } from '@/lib/sidebar'
import { APP_URL, ASK_ANSWERS, DOMAIN, type Layout } from '@/emails'
import { cx } from '@/app/ui-kit/cx'
import { FIRST, GALLERY_NOW, GROUPS, MAILS, RESTORE_END, type EmailId, type MailItem } from './emails.data'
import { BackIcon, MailIcon, MoonIcon, SearchIcon } from './icons'
import s from './emails.module.css'
import { savePref } from '@/lib/prefs'

type Width = 'desk' | 'phone'
type Client = 'light' | 'dark'
type Format = 'html' | 'text'

const isId = (v: string): v is EmailId => MAILS.some((m) => m.id === v)

/** True while the page itself is at most `px` wide (the design's breakpoint). */
function useNarrow(ref: React.RefObject<HTMLElement | null>, px: number) {
  const [narrow, setNarrow] = useState(() => typeof matchMedia !== 'undefined' && matchMedia(`(max-width: ${px}px)`).matches)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setNarrow((e?.contentRect.width ?? 1000) <= px))
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref, px])
  return narrow
}

export function EmailsPage() {
  const root = useRef<HTMLDivElement>(null)
  const narrow = useNarrow(root, 760)
  const navigate = useNavigate()
  const hash = useLocation({ select: (l) => l.hash })
  const id: EmailId = isId(hash) ? hash : FIRST
  const [width, setWidth] = useState<Width>('desk')
  const [client, setClient] = useState<Client>('light')
  const [format, setFormat] = useState<Format>('html')
  const [query, setQuery] = useState('')
  const [read, setRead] = useState<Set<EmailId>>(() => new Set([id]))
  // On a phone the list and the email are two screens; opening an email
  // from an address (#ask) starts on the email.
  const [reading, setReading] = useState(() => !!hash && typeof matchMedia !== 'undefined' && matchMedia('(max-width: 760px)').matches)
  const search = useRef<HTMLInputElement>(null)
  const sidebar = useSidebar()

  const open = useCallback(
    (next: EmailId) => {
      setRead((r) => (r.has(next) ? r : new Set(r).add(next)))
      void navigate({ to: '/emails', hash: next, replace: true })
    },
    [navigate],
  )
  useEffect(() => setRead((r) => (r.has(id) ? r : new Set(r).add(id))), [id])

  const hits = useMemo(() => {
    const q = query.trim().toLowerCase()
    return MAILS.filter((m) => !q || `${m.subject} ${m.preview} ${m.group}`.toLowerCase().includes(q))
  }, [query])
  const order = useMemo(() => GROUPS.flatMap((g) => hits.filter((m) => m.group === g).map((m) => m.id)), [hits])

  // "/" searches; arrows (or j and k) move through the list.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.closest('input')) {
        if (e.key === 'Escape') (t as HTMLInputElement).blur()
        return
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === '/') {
        e.preventDefault()
        search.current?.focus()
      }
      if (!order.length) return
      const i = order.indexOf(id)
      if (e.key === 'ArrowDown' || e.key === 'j') {
        e.preventDefault()
        open(order[(i + 1) % order.length]!)
      }
      if (e.key === 'ArrowUp' || e.key === 'k') {
        e.preventDefault()
        open(order[(i - 1 + order.length) % order.length]!)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [order, id, open])

  const mail = MAILS.find((m) => m.id === id)!
  const layout: Layout = width === 'phone' ? 'phone' : narrow ? 'narrow' : 'wide'

  const toggleTheme = () => {
    const d = document.documentElement.classList.toggle('dark')
    try {
      savePref('lc-theme', d ? 'dark' : 'light')
    } catch {
      /* private mode: the choice lasts for this page only */
    }
  }

  return (
    <div ref={root} className={s.root}>
      <header className={s.gal}>
        <button type="button" className={cx(s.iconbtn, s.menu)} aria-label="Open sidebar" onClick={sidebar.show}>
          <Menu />
        </button>
        <Link className={s.brand} to="/chat">
          <span className={s.mark} />
          <span>{NAME}</span>
        </Link>
        <span className={s.gl}>
          Emails · <span>{MAILS.length}</span>
        </span>
        <span className={s.sp} />
        <div className={s.ctrls}>
          <Seg k="w" label="Width" value={width} onChange={setWidth} options={[['desk', 'Desktop'], ['phone', 'Phone']]} />
          <Seg k="c" label="Mail client" value={client} onChange={setClient} options={[['light', 'Light client'], ['dark', 'Dark client']]} />
          <Seg k="f" label="Format" value={format} onChange={setFormat} options={[['html', 'HTML'], ['text', 'Plain text']]} />
        </div>
        <button type="button" className={s.iconbtn} aria-label="Switch light or dark" onClick={toggleTheme}>
          <MoonIcon />
        </button>
        <Link className={s.open} to="/chat">
          Open the app
        </Link>
      </header>

      <div className={cx(s.body, reading && s.reading)}>
        <aside className={s.list} aria-label="Emails">
          <label className={s.lsearch}>
            <SearchIcon />
            <input ref={search} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search emails" autoComplete="off" />
            <kbd>/</kbd>
          </label>
          <div className={s.items}>
            {hits.length === 0 ? (
              <div className={s.lempty}>
                <b>No emails match “{query.trim()}”</b>Try a word from a subject, like receipt or review.
              </div>
            ) : (
              GROUPS.map((g) => {
                const list = hits.filter((m) => m.group === g)
                if (!list.length) return null
                return (
                  <div key={g}>
                    <div className={s.lg}>
                      {g}
                      <span>{list.length}</span>
                    </div>
                    {list.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        className={cx(s.it, m.id === id && s.on)}
                        onClick={() => {
                          open(m.id)
                          setReading(true)
                        }}
                      >
                        {m.unread && !read.has(m.id) && <span className={s.un} />}
                        <span className={s.ico}>
                          <MailIcon name={m.icon} />
                        </span>
                        <span>
                          <span className={s.r1}>
                            <b>{m.subject}</b>
                            <time>{m.when.replace('Today, ', '')}</time>
                          </span>
                          <span className={s.pre}>{m.preview}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                )
              })
            )}
          </div>
          <div className={s.lnote}>
            Every email is one column, 600 px wide, with solid colours behind every gradient, so each one can become plain HTML email without a
            redesign.
          </div>
        </aside>

        <main className={s.view} aria-live="polite">
          <div className={s.vh}>
            <button type="button" className={s.back} onClick={() => setReading(false)}>
              <BackIcon />
              Emails
            </button>
            <h1>{mail.subject}</h1>
            <div className={s.from}>
              <span className={s.fav}>
                <span className={s.mark} />
              </span>
              <div>
                <b>{NAME}</b> <small>notifications@{DOMAIN}</small>
                <small>to {mail.to}</small>
              </div>
              <div className={s.when}>
                <span>{mail.when}</span>
                <span>{mail.rel}</span>
              </div>
            </div>
          </div>
          {/* Each email, width, client and format starts fresh, as in the design. */}
          <Canvas key={`${id}|${layout}|${client}|${format}`} mail={mail} layout={layout} phone={width === 'phone'} dark={client === 'dark'} format={format} />
        </main>
      </div>
    </div>
  )
}

function Seg<V extends string>({ k, label, value, onChange, options }: { k: string; label: string; value: V; onChange: (v: V) => void; options: [V, string][] }) {
  return (
    <div className={s.seg} data-k={k} role="group" aria-label={label}>
      {options.map(([v, l]) => (
        <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>
          {l}
        </button>
      ))}
    </div>
  )
}

/** The email (or its plain text) and the line under it. */
function Canvas({ mail, layout, phone, dark, format }: { mail: MailItem; layout: Layout; phone: boolean; dark: boolean; format: Format }) {
  const router = useRouter()
  const frame = useRef<HTMLDivElement>(null)
  const [kb, setKb] = useState(1)
  // The moments: what each email does when you use it in the gallery.
  const [copied, setCopied] = useState(false)
  const [answered, setAnswered] = useState<string>()
  const [filled, setFilled] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [left, setLeft] = useState(() => Math.floor((RESTORE_END.getTime() - GALLERY_NOW.getTime()) / 1000))

  useLayoutEffect(() => {
    if (format === 'html' && frame.current) setKb(Math.max(1, Math.round(new Blob([frame.current.innerHTML]).size / 1024)))
  }, [format])
  useEffect(() => {
    if (format !== 'html') return
    if (mail.id === 'budget') {
      const t = setTimeout(() => setFilled(true), 250)
      return () => clearTimeout(t)
    }
    if (mail.id === 'deleted') {
      const t = setInterval(() => setLeft((x) => x - 1), 1000)
      return () => clearInterval(t)
    }
  }, [mail.id, format])
  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(false), 1800)
    return () => clearTimeout(t)
  }, [copied])

  // Links in an email go to the app's pages, inside the app.
  const follow = (e: MouseEvent) => {
    const a = (e.target as HTMLElement).closest('a')
    const href = a?.getAttribute('href')
    if (!href?.startsWith('/')) return
    e.preventDefault()
    router.history.push(href)
  }

  const countdown = () => {
    const d = Math.floor(left / 86400), h = Math.floor((left % 86400) / 3600), m = Math.floor((left % 3600) / 60), x = left % 60
    const p = (n: number) => String(n).padStart(2, '0')
    return `${d}d ${p(h)}h ${p(m)}m ${p(x)}s`
  }

  const opts = { dark, layout, interactive: true }
  const extra: Record<string, unknown> =
    mail.id === 'verify'
      ? {
          copied,
          onCopy: () => {
            try {
              void navigator.clipboard?.writeText('482913').catch(() => {})
            } catch {
              /* no clipboard: the label still confirms */
            }
            setCopied(true)
          },
        }
      : mail.id === 'ask'
        ? { answered, onAnswer: (a: (typeof ASK_ANSWERS)[number]) => setAnswered(a) }
        : mail.id === 'budget'
          ? { filled }
          : mail.id === 'device'
            ? { confirmed, onConfirm: () => setConfirmed(true) }
            : mail.id === 'deleted'
              ? { countdown: countdown() }
              : {}
  const Email = mail.Email as React.ComponentType<Record<string, unknown>>
  const pre = mail.preview.length > 64 ? mail.preview.slice(0, 64) + '…' : mail.preview

  return (
    <div className={cx(s.canvas, phone && s.phone)} ref={(el) => { if (el) el.scrollTop = 0 }}>
      <div className={s.frame} ref={frame} onClick={follow}>
        {format === 'text' ? (
          <pre className={s.txt}>{`${mail.text()}\n\n—\nEmail settings: ${APP_URL}/settings/notifications`}</pre>
        ) : (
          <div className={cx(s.em, dark && s.dk)}>
            <Email {...opts} {...extra} />
          </div>
        )}
      </div>
      <div className={s.meta}>
        <span>
          <i />
          Preview text: “{pre}”
        </span>
        <span>{format === 'text' ? 'Plain-text part, sent with every email' : `About ${kb} KB of HTML · one column · no images needed`}</span>
      </div>
    </div>
  )
}
