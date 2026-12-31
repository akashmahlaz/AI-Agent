import { Logo } from '@/components/logo'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { useRef, useState, type CSSProperties, type FormEvent, type MouseEvent } from 'react'
import { NAME } from '@/lib/brand'
import { confirmedFromEmail, formError, sendForm, useFormTicket } from '@/site/live'
import { Trap, trapValue } from '@/site/trap'
import { useReveal } from '@/site/use-reveal'
import { postsQuery } from '@/lib/queries'
import { TOPICS, shortDate, topicOf, type Post, type Topic } from './blog.data'
import { MotifView } from './cover'
import { Lamp } from './lamp'
import './blog.css'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

/** The blog index: the featured story, a topic filter over every post, and the newsletter. */
export function BlogPage({ topic }: { topic: Topic | undefined }) {
  const root = useRef<HTMLElement>(null)
  useReveal(root)
  const q = useQuery(postsQuery)
  const posts = q.data
  const out = posts?.filter((p) => p.state === 'live') ?? []
  const coming = (posts?.length ?? 0) - out.length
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
            {posts && (
              <div className="stats" aria-label="Blog at a glance">
                <span>
                  <b>{out.length}</b>
                  {out.length === 1 ? 'story to read' : 'stories to read'}
                </span>
                {coming > 0 && (
                  <span>
                    <b>{coming}</b>being written
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
        <div className="fade" />
      </section>

      <div className="wrap">
        {out[0] && <Featured post={out[0]} />}
        {posts ? <PostList posts={posts} topic={topic} /> : q.isError ? <Unread again={() => void q.refetch()} /> : <Waiting />}
        <Newsletter />
      </div>
    </main>
  )
}

function Unread({ again }: { again: () => void }) {
  return (
    <div className="unread" role="alert">
      <p>The posts didn’t load.</p>
      <button type="button" className="btn ghost" onClick={again}>
        Try again
      </button>
    </div>
  )
}

function Waiting() {
  return (
    <ul className="list wait" aria-busy="true" aria-label="Loading posts">
      {[62, 48, 70, 55, 66].map((w) => (
        <li key={w} className="post">
          <i style={{ width: `${w}%` }} />
          <i style={{ width: `${w - 22}%` }} />
        </li>
      ))}
    </ul>
  )
}

function Featured({ post }: { post: Post }) {
  const to = { to: '/blog/$slug', params: { slug: post.slug } } as const
  return (
    <article className="feat">
      <Link {...to} aria-label={`Featured: ${post.title}`}>
        <div className={`cover cv-${post.cover}`} aria-hidden="true">
          {post.inCode ? <ReviewScene /> : post.motif && <MotifView motif={post.motif} />}
        </div>
      </Link>
      <div>
        <div className="meta">
          <span className="tag" style={{ background: '#e9f8ef', color: '#178a4c' }}>
            Featured
          </span>
          <span>{topicOf(post.topic).label}</span>
          <span className="dot" />
          <Day post={post} />
          <span className="dot" />
          <span>{post.minutes} min read</span>
        </div>
        <h2>
          <Link {...to}>{post.title}</Link>
        </h2>
        <p className="ex">{post.dek || post.summary}</p>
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

/** The first story's cover: the bug it tells of. */
function ReviewScene() {
  return (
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
        <Logo size={20} />
        <span>This still rounds each line. Round once, at the end.</span>
      </div>
    </div>
  )
}

/** The day a post came out, or that it is on its way. */
const Day = ({ post }: { post: Post }) => (post.publishAt && post.state === 'live' ? <time dateTime={post.publishAt}>{shortDate(post.publishAt)}</time> : <time>Coming</time>)

function PostList({ posts, topic }: { posts: Post[]; topic: Topic | undefined }) {
  const navigate = useNavigate({ from: '/blog/' })
  // Posts fade in one after another once a topic has been picked, as in the design.
  const [stagger, setStagger] = useState(topic !== undefined)
  const pick = (t: Topic | undefined) => {
    setStagger(true)
    void navigate({ search: t ? { topic: t } : {}, replace: true, resetScroll: false })
  }
  const shown = posts.filter((p) => !topic || p.topic === topic)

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
            All <small>{posts.length}</small>
          </button>
          {TOPICS.map((t) => (
            <button key={t.id} type="button" aria-pressed={topic === t.id} onClick={() => pick(t.id)}>
              {t.label} <small>{posts.filter((p) => p.topic === t.id).length}</small>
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
                <Day post={p} />
                <span className="cat" style={{ '--c': t.color } as CSSProperties}>
                  <i />
                  {t.label}
                </span>
                <span className="main">
                  <h3>
                    {p.title}
                  </h3>
                  <p>{p.summary}</p>
                </span>
                <span className="rt">{p.state === 'live' ? `${p.minutes} min` : 'Being written'}</span>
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
          Each story once, when it comes out. Engineering detail, no announcements dressed up as essays.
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
          {done === 'check' && `✓ Check ${email.trim()} for a link to confirm. ${onlyEng ? 'Then you will only get engineering posts.' : 'The next post comes to you.'}`}
          {done === 'yes' && '✓ Subscribed.'}
        </p>
      </div>
    </section>
  )
}
