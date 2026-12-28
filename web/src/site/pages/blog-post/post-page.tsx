import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { NAME } from '@/lib/brand'
import { findPost, longDate, topicOf, type Post } from '../blog/blog.data'
import { useCopy } from '../docs/use-copy'
import { SecondReader } from './second-reader'
import { CONTENTS } from './second-reader.data'
import './blog-post.css'

/** A blog post: the full article where it is written, otherwise a short "being written" page. */
export function PostPage({ post }: { post: Post }) {
  return (
    <main className="pg-post">
      {post.full ? <FullPost post={post} /> : <SoonPost post={post} />}
      <Related current={post.slug} />
    </main>
  )
}

function Head({ post }: { post: Post }) {
  return (
    <section className="atmos pagehead">
      <div className="wrap">
        <div className="ahead">
          <Link className="back" to="/blog">
            ← All posts
          </Link>
          <div className="meta">
            <span className="tag">{topicOf(post.topic).label}</span>
            <time dateTime={post.date}>{longDate(post.date)}</time>
            <span className="dot" />
            <span>{post.minutes} min read</span>
            {post.example && <span className="tag">Example</span>}
          </div>
          <h1>{post.title}</h1>
          <p className="dek">{post.dek ?? post.summary}</p>
          <div className="by">
            <i aria-hidden="true" />
            <div>
              <span>The {NAME} team</span>
              <small>Written by the people who build it</small>
            </div>
          </div>
        </div>
      </div>
      <div className="fade" />
    </section>
  )
}

/** Reading progress (0 to 1) through `article`, and the contents entry in view. */
function useReading(article: RefObject<HTMLElement | null>) {
  const [state, setState] = useState({ p: 0, cur: -1 })
  useEffect(() => {
    const onScroll = () => {
      const el = article.current
      if (!el) return
      const r = el.getBoundingClientRect()
      const p = Math.max(0, Math.min(1, -r.top / (r.height - innerHeight * 0.6)))
      let cur = -1
      CONTENTS.forEach((c, i) => {
        const h = document.getElementById(c.id)
        if (h && h.getBoundingClientRect().top < 140) cur = i
      })
      setState((s) => (s.p === p && s.cur === cur ? s : { p, cur }))
    }
    onScroll()
    addEventListener('scroll', onScroll, { passive: true })
    return () => removeEventListener('scroll', onScroll)
  }, [article])
  return state
}

function FullPost({ post }: { post: Post }) {
  const article = useRef<HTMLElement>(null)
  const { p, cur } = useReading(article)
  const { text, copy } = useCopy('Copy link')
  const finished = p >= 0.98
  return (
    <>
      <div className="progress" style={{ '--p': p } as CSSProperties} aria-hidden="true" />
      <Head post={post} />
      <div className="layout">
        <nav className="toc" aria-label="Contents">
          <h4>Contents</h4>
          <ol>
            {CONTENTS.map((c, i) => (
              <li key={c.id}>
                <a href={`#${c.id}`} className={i === cur ? 'on' : undefined}>
                  {c.label}
                </a>
              </li>
            ))}
          </ol>
          <div className="time">
            <b>{finished ? 'Done' : `${Math.max(1, Math.ceil(post.minutes * (1 - p)))} min`}</b>
            {finished ? ', thanks for reading' : ' left to read'}
          </div>
          <div className="share">
            <button type="button" onClick={() => copy(location.href)}>
              {text}
            </button>
            <Link to="/blog">More posts</Link>
          </div>
        </nav>
        <SecondReader ref={article} />
      </div>
    </>
  )
}

/** A post that is listed but not published yet. */
function SoonPost({ post }: { post: Post }) {
  const lead = findPost('why-we-gave-our-agents-a-reviewer')
  return (
    <>
      <Head post={post} />
      <div className="layout soon">
        <div aria-hidden="true" />
        <article>
          <div className="aside">
            <b>This post is being written.</b> We publish a story when it is finished, not before, so this one is still on the workbench. The next post arrives in about two weeks.
          </div>
          {lead && (
            <p>
              Until then, here is one on checking an agent’s work:{' '}
              <Link to="/blog/$slug" params={{ slug: lead.slug }}>
                {lead.title}
              </Link>
              .
            </p>
          )}
        </article>
      </div>
    </>
  )
}

function Related({ current }: { current: string }) {
  return (
    <section className="related wrap">
      <h2 className="h3">Keep reading</h2>
      <div className="rows">
        {current === 'a-team-not-a-bot' ? (
          <Link className="r paint p1" to="/blog/$slug" params={{ slug: 'why-we-gave-our-agents-a-reviewer' }}>
            <div>
              <small>Engineering · 11 min</small>
              <b>What a second reader catches</b>
            </div>
            <span className="link">Read</span>
          </Link>
        ) : (
          <Link className="r paint p1" to="/blog/$slug" params={{ slug: 'a-team-not-a-bot' }}>
            <div>
              <small>Product · 8 min</small>
              <b>A team, not a bot: the reasoning behind four roles</b>
            </div>
            <span className="link">Read</span>
          </Link>
        )}
        <div className="stack">
          {current === 'writing-tasks-your-agents-can-actually-finish' ? (
            <Link className="r paint p3" to="/blog" style={{ minHeight: 0 }}>
              <div>
                <small>Blog · every post</small>
                <b>All posts from the workbench</b>
              </div>
            </Link>
          ) : (
            <Link className="r paint p3" to="/blog/$slug" params={{ slug: 'writing-tasks-your-agents-can-actually-finish' }} style={{ minHeight: 0 }}>
              <div>
                <small>Field notes · 7 min</small>
                <b>Writing tasks your agents can actually finish</b>
              </div>
            </Link>
          )}
          <div className="cta">
            <p>Hand over a real task and watch it work.</p>
            <Link className="btn" to="/signup">
              Start building
            </Link>
          </div>
        </div>
      </div>
    </section>
  )
}
