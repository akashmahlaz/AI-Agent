import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { NAME } from '@/lib/brand'
import { useQuery } from '@tanstack/react-query'
import { postsQuery } from '@/lib/queries'
import { longDate, topicOf, type Post } from '../blog/blog.data'
import { Article } from './article'
import { useCopy } from '../docs/use-copy'
import { SecondReader } from './second-reader'
import { CONTENTS } from './second-reader.data'
import './blog-post.css'

/** A blog post: the full article where it is written, otherwise a short "being written" page. */
export function PostPage({ post }: { post: Post }) {
  return (
    <main className="pg-post">
      {post.state === 'live' ? <FullPost post={post} /> : <SoonPost post={post} />}
      <Related current={post.slug} />
    </main>
  )
}

export function Head({ post }: { post: Post }) {
  return (
    <section className="atmos pagehead">
      <div className="wrap">
        <div className="ahead">
          <Link className="back" to="/blog">
            ← All posts
          </Link>
          <div className="meta">
            <span className="tag">{topicOf(post.topic).label}</span>
            {post.state === 'soon' ? (
              <span>Being written</span>
            ) : (
              <>
                <time dateTime={post.publishAt ?? undefined}>{longDate(post.publishAt ?? new Date().toISOString())}</time>
                <span className="dot" />
                <span>{post.minutes} min read</span>
              </>
            )}
          </div>
          <h1>{post.title}</h1>
          <p className="dek">{post.dek || post.summary}</p>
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

type Section = { id: string; label: string }

/** Reading progress (0 to 1) through `article`, and the contents entry in view. */
function useReading(article: RefObject<HTMLElement | null>, contents: readonly Section[]) {
  const [state, setState] = useState({ p: 0, cur: -1 })
  useEffect(() => {
    const onScroll = () => {
      const el = article.current
      if (!el) return
      const r = el.getBoundingClientRect()
      const p = Math.max(0, Math.min(1, -r.top / (r.height - innerHeight * 0.6)))
      let cur = -1
      contents.forEach((c, i) => {
        const h = document.getElementById(c.id)
        if (h && h.getBoundingClientRect().top < 140) cur = i
      })
      setState((s) => (s.p === p && s.cur === cur ? s : { p, cur }))
    }
    onScroll()
    addEventListener('scroll', onScroll, { passive: true })
    return () => removeEventListener('scroll', onScroll)
  }, [article, contents])
  return state
}

function FullPost({ post }: { post: Post }) {
  const article = useRef<HTMLElement>(null)
  // Written in the Console, or still the article that came with the site's code.
  const written = !!post.body?.trim()
  const [found, setFound] = useState<Section[]>([])
  const contents: readonly Section[] = written ? found : CONTENTS
  const { p, cur } = useReading(article, contents)
  const { text, copy } = useCopy('Copy link')
  const finished = p >= 0.98
  return (
    <>
      <div className="progress" style={{ '--p': p } as CSSProperties} aria-hidden="true" />
      <Head post={post} />
      <div className="layout">
        <nav className="toc" aria-label="Contents">
          {contents.length > 0 && <h4>Contents</h4>}
          <ol>
            {contents.map((c, i) => (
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
        {written ? <Article ref={article} text={post.body!} onSections={setFound} /> : <SecondReader ref={article} />}
      </div>
    </>
  )
}

/** A post that is listed but not published yet. */
function SoonPost({ post }: { post: Post }) {
  const lead = useQuery(postsQuery).data?.find((p) => p.state === 'live')
  return (
    <>
      <Head post={post} />
      <div className="layout soon">
        <div aria-hidden="true" />
        <article>
          <div className="aside">
            <b>This post is being written.</b> We publish a story when it is finished, not before, so this one is still on the workbench.
          </div>
          {lead && (
            <p>
              Until then, here is our latest:{' '}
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
  const [a, b] = (useQuery(postsQuery).data ?? []).filter((p) => p.slug !== current)
  const small = (p: Post) => `${topicOf(p.topic).label} · ${p.state === 'live' ? `${p.minutes} min` : 'being written'}`
  return (
    <section className="related wrap">
      <h2 className="h3">Keep reading</h2>
      <div className="rows">
        {a ? (
          <Link className="r paint p1" to="/blog/$slug" params={{ slug: a.slug }}>
            <div>
              <small>{small(a)}</small>
              <b>{a.title}</b>
            </div>
            <span className="link">Read</span>
          </Link>
        ) : (
          <Link className="r paint p1" to="/blog">
            <div>
              <small>Blog</small>
              <b>All posts from the workbench</b>
            </div>
            <span className="link">Read</span>
          </Link>
        )}
        <div className="stack">
          {b && (
            <Link className="r paint p3" to="/blog/$slug" params={{ slug: b.slug }} style={{ minHeight: 0 }}>
              <div>
                <small>{small(b)}</small>
                <b>{b.title}</b>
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
