import { Link, useNavigate } from '@tanstack/react-router'
import { useRef, useState, type CSSProperties, type FormEvent, type MouseEvent } from 'react'
import { NAME } from '@/lib/brand'
import { confirmedFromEmail, formError, sendForm, useFormTicket } from '@/site/live'
import { Trap, trapValue } from '@/site/trap'
import { useReveal } from '@/site/use-reveal'
import { POSTS, TOPICS, shortDate, topicOf, type Post, type Topic } from './blog.data'
import { Lamp } from './lamp'
import './blog.css'

const FEATURED = POSTS[0]!
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

/** The blog index: the featured story, a topic filter over every post, and the newsletter. */
export function BlogPage({ topic }: { topic: Topic | undefined }) {
  const root = useRef<HTMLElement>(null)
  useReveal(root)
  return (
    <main className="pg-blog" ref={root}>
      <section className="atmos pagehead">
        <div className="wrap">
          <span className="pill">
            <b />
            <span>The {NAME} blog</span>
          </span>
          <div className="headrow">
            <div>
              <h1 className="h1" style={{ marginTop: 24 }}>
                Notes from the workbench
              </h1>
              <p className="lead">
                How the agents work, why we built them this way, and what we got wrong on the way. Written by the people building it, for the people who ship code.
              </p>
            </div>
            <div className="stats" aria-label="Blog at a glance">
              <span>
                <b>{POSTS.length}</b>posts this year
              </span>
              <span>
                <b>{TOPICS.length}</b>topics
              </span>
              <span>
                <b>2 wks</b>between posts
              </span>
            </div>
          </div>
        </div>
        <div className="fade" />
      </section>

      <div className="wrap">
        <Featured />
        <PostList topic={topic} />
        <Newsletter />
      </div>
    </main>
  )
}

function Featured() {
  const to = { to: '/blog/$slug', params: { slug: FEATURED.slug } } as const
  return (
    <article className="feat reveal">
      <Link {...to} aria-label={`Featured: ${FEATURED.title}`}>
        <div className="cover cv-review" aria-hidden="true">
          <div className="stack">
            <div className="glass">
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 8 }}>
                <b style={{ fontWeight: 500 }}>billing/rounding.ts</b>
                <span className="tag" style={{ background: '#fdeeee', color: '#c63d3d' }}>
                  Blocked
                </span>
              </div>
              <div className="ln d">
                <span>19</span>
                <span>-  return Math.round(qty * price)</span>
              </div>
              <div className="ln a">
                <span>19</span>
                <span>+  return Math.round(qty * price * 100) / 100</span>
              </div>
            </div>
            <div className="glass rvw">
              <span className="agent a-review">R</span>
              <span>This still rounds each line. Round once, at the end.</span>
            </div>
          </div>
        </div>
      </Link>
      <div>
        <div className="meta">
          <span className="tag" style={{ background: '#e9f8ef', color: '#178a4c' }}>
            Featured
          </span>
          <span>{topicOf(FEATURED.topic).label}</span>
          <span className="dot" />
          <time dateTime={FEATURED.date}>{shortDate(FEATURED.date)}</time>
          <span className="dot" />
          <span>{FEATURED.minutes} min read</span>
        </div>
        <h2>
          <Link {...to}>{FEATURED.title}</Link>
        </h2>
        <p className="ex">
          A single agent checking its own work kept approving its own mistakes. Adding a second pair of eyes sounded like overhead. It turned out to be the change that made the rest of the system trustworthy.
        </p>
        <div className="meta" style={{ marginTop: 20 }}>
          <span className="by">
            <i aria-hidden="true" />
            <span>The {NAME} team</span>
          </span>
        </div>
        <Link className="link" {...to}>
          Read the story
        </Link>
      </div>
    </article>
  )
}

function PostList({ topic }: { topic: Topic | undefined }) {
  const navigate = useNavigate({ from: '/blog/' })
  // Posts fade in one after another once a topic has been picked, as in the design.
  const [stagger, setStagger] = useState(topic !== undefined)
  const pick = (t: Topic | undefined) => {
    setStagger(true)
    void navigate({ search: t ? { topic: t } : {}, replace: true, resetScroll: false })
  }
  const shown = POSTS.filter((p) => !topic || p.topic === topic)

  // The lamp follows the pointer; it sits beside the pointer, or before it near the right edge.
  const target = useRef({ x: 0, y: 0 })
  const [lamp, setLamp] = useState<{ post: Post | null; on: boolean }>({ post: null, on: false })
  const aim = (e: MouseEvent) => {
    const cx = e.clientX
    target.current = { x: cx > innerWidth - 420 ? cx - 200 : cx + 210, y: e.clientY }
  }

  return (
    <>
      <div className="bar">
        <h2>All posts</h2>
        <div className="cats" role="group" aria-label="Filter posts by topic">
          <button type="button" aria-pressed={!topic} onClick={() => pick(undefined)}>
            All <small>{POSTS.length}</small>
          </button>
          {TOPICS.map((t) => (
            <button key={t.id} type="button" aria-pressed={topic === t.id} onClick={() => pick(t.id)}>
              {t.label} <small>{POSTS.filter((p) => p.topic === t.id).length}</small>
            </button>
          ))}
        </div>
      </div>

      <ul className="list" onMouseLeave={() => setLamp((l) => ({ ...l, on: false }))}>
        {shown.map((p, n) => {
          const t = topicOf(p.topic)
          return (
            <li className="post" key={`${topic ?? 'all'}-${p.slug}`} style={stagger ? { animationDelay: `${n * 40}ms` } : undefined}>
              <Link
                to="/blog/$slug"
                params={{ slug: p.slug }}
                onMouseEnter={(e) => {
                  aim(e)
                  setLamp({ post: p, on: true })
                }}
                onMouseMove={aim}
                onMouseLeave={() => setLamp((l) => ({ ...l, on: false }))}
              >
                <span className={`thumb cover cv-${p.cover}`} aria-hidden="true">
                  <span className="mini">
                    <i />
                    <i />
                    <i />
                  </span>
                </span>
                <time dateTime={p.date}>{shortDate(p.date)}</time>
                <span className="cat" style={{ '--c': t.color } as CSSProperties}>
                  <i />
                  {t.label}
                </span>
                <span className="main">
                  <h3>
                    {p.title}
                    {p.example && (
                      <>
                        {' '}
                        <span className="tag ex-label">Example</span>
                      </>
                    )}
                  </h3>
                  <p>{p.summary}</p>
                </span>
                <span className="rt">{p.minutes} min</span>
              </Link>
            </li>
          )
        })}
      </ul>
      <p className={shown.length ? 'none' : 'none show'} role="status">
        No posts in this topic yet.
      </p>
      <Lamp post={lamp.post} on={lamp.on} target={target} />
    </>
  )
}

function Newsletter() {
  const [email, setEmail] = useState('')
  const [onlyEng, setOnlyEng] = useState(false)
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
      await sendForm('/subscriptions/blog', { email: email.trim(), topics: onlyEng ? ['engineering'] : [] }, await ticket(), trapValue(form))
      setError('')
      setDone('check')
    } catch (err) {
      setError(formError(err).message)
      input.current?.focus()
    } finally {
      setBusy(false)
    }
  }
  // The section was faded in by useReveal before anyone can submit, so it keeps `in` when it changes class.
  return (
    <section className={done ? 'news paint p4 reveal in done' : 'news paint p4 reveal'} id="news">
      <div>
        <h2 className="h3">New posts in your inbox</h2>
        <p className="muted" style={{ marginTop: 10 }}>
          About twice a month. Engineering detail, no announcements dressed up as essays.
        </p>
      </div>
      <div>
        <form noValidate onSubmit={submit}>
          <label htmlFor="nEmail" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>
            Email
          </label>
          <input ref={input} className="input" id="nEmail" type="email" placeholder="you@company.com" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <Trap />
          <button className="btn" type="submit" disabled={busy} aria-busy={busy || undefined}>
            Subscribe
          </button>
        </form>
        <label className="chk" hidden={!!done}>
          <input type="checkbox" checked={onlyEng} onChange={(e) => setOnlyEng(e.target.checked)} /> Only engineering posts
        </label>
        <p className="err" role="alert">
          {error}
        </p>
        <p className="ok" role="status">
          {done === 'check' && `✓ Check ${email.trim()} for a link to confirm. ${onlyEng ? 'Then you will only get engineering posts.' : 'The next post arrives in about two weeks.'}`}
          {done === 'yes' && '✓ Subscribed. The next post arrives in about two weeks.'}
        </p>
      </div>
    </section>
  )
}
