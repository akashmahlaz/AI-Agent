import { NAME } from '@/lib/brand'
import { Logo } from '@/components/logo'
import { Link, useRouter } from '@tanstack/react-router'
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { CONTACT, DOCS, HOME, STATUS, rank, type KnownPage } from './pages'

type Who = 'agent' | 'you'
type Post = { id: number; who: Who; body: ReactNode }

function Suggestions({ pages }: { pages: KnownPage[] }) {
  return (
    <div className="sugg">
      {pages.map((p) => (
        <Link key={p.href} to={p.to} params={p.params}>
          <b>{p.label}</b>
          <small>{p.href}</small>
        </Link>
      ))}
    </div>
  )
}

function PostView({ post }: { post: Post }) {
  const you = post.who === 'you'
  return (
    <div className="post">
      {you ? (
        <span className="agent" style={{ background: 'var(--ink)', color: '#fff' }}>
          Y
        </span>
      ) : (
        <Logo size={24} />
      )}
      <div>
        <div className="who">
          <b>{you ? 'You' : NAME}</b>
          {!you && <small>just now</small>}
        </div>
        <p>{post.body}</p>
      </div>
    </div>
  )
}

/** The agent "searching" for the missing page, then pointing to the closest real pages. */
export function PageSearch({ asked }: { asked: string }) {
  const router = useRouter()
  const routeCount = Object.keys(router.routesByPath).length
  const [posts, setPosts] = useState<Post[]>([])
  const [typing, setTyping] = useState(false)
  const [done, setDone] = useState(false)
  const [query, setQuery] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const nextId = useRef(0)
  const timers = useRef<number[]>([])
  const later = (fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(fn, ms))
  }
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), [])

  useEffect(() => {
    const guess = asked ? rank(asked.replace(/[-_/]/g, ' ').trim().split(' ')[0] ?? '') : []
    const where = asked ? <code>/{asked.replace(/[<>&"]/g, '')}</code> : 'this address'
    const script: Omit<Post, 'id'>[] = [
      { who: 'agent', body: <>Looking for {where}. Checking three things: routes, old links, spelling.</> },
      { who: 'agent', body: <>Checked every route on the site, all {routeCount} of them. Nothing answers at {where}.</> },
      { who: 'agent', body: <>Tried it with a trailing slash, without <code>.html</code> and in lower case. Still 404, every time.</> },
      {
        who: 'agent',
        body: guess.length ? (
          <>
            Confirmed it doesn't exist. Closest real {guess.length > 1 ? 'pages' : 'page'}:<Suggestions pages={guess} />
          </>
        ) : (
          <>
            Confirmed: there is nothing here. These three are the safest places to go next:
            <Suggestions pages={[HOME, DOCS, STATUS]} />
          </>
        ),
      },
    ]
    const add = (p: Omit<Post, 'id'>) => setPosts((list) => [...list, { ...p, id: nextId.current++ }])
    setPosts([])
    setDone(false)
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      script.forEach(add)
      setDone(true)
      return
    }
    const ids: number[] = []
    const wait = (fn: () => void, ms: number) => ids.push(window.setTimeout(fn, ms))
    const step = (i: number) => {
      setTyping(true)
      wait(() => {
        setTyping(false)
        add(script[i]!)
        if (i + 1 < script.length) wait(() => step(i + 1), 450)
        else setDone(true)
      }, 900)
    }
    wait(() => step(0), 600)
    return () => {
      ids.forEach((t) => window.clearTimeout(t))
      setTyping(false)
    }
  }, [asked, routeCount])

  const ask = (e: FormEvent) => {
    e.preventDefault()
    const q = query.trim()
    if (!q) {
      input.current?.focus()
      return
    }
    const safe = q.replace(/[<>&"]/g, '').slice(0, 60)
    setPosts((list) => [...list, { id: nextId.current++, who: 'you', body: safe }])
    const found = rank(q)
    const answer: Omit<Post, 'id'> = {
      who: 'agent',
      body: found.length ? (
        <>
          Found {found.length === 1 ? 'it' : `${found.length} matches`} for “{safe}”:<Suggestions pages={found} />
        </>
      ) : (
        <>
          Nothing matches “{safe}”. The docs search covers the most ground:<Suggestions pages={[DOCS, CONTACT]} />
        </>
      ),
    }
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
    later(() => setPosts((list) => [...list, { ...answer, id: nextId.current++ }]), reduce ? 0 : 500)
    setQuery('')
  }

  return (
    <div className="team glass" aria-label="The agent searching for the page">
      <div className="hd">
        <Logo size={22} />
        <b>Find the missing page</b>
        <span className={done ? 'live done' : 'live'}>
          <i />
          <span>{done ? 'Done' : 'Searching'}</span>
        </span>
      </div>
      <div className="feed" aria-live="polite">
        {posts.map((p) => (
          <PostView key={p.id} post={p} />
        ))}
        {typing && (
          <div className="typing">
            <i />
            <i />
            <i />
          </div>
        )}
      </div>
      <form className="ask" role="search" onSubmit={ask}>
        <label htmlFor="where" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>
          Where were you going?
        </label>
        <input ref={input} id="where" placeholder="Where were you going?" autoComplete="off" value={query} onChange={(e) => setQuery(e.target.value)} />
        <button type="submit" aria-label="Ask the team">
          ↑
        </button>
      </form>
    </div>
  )
}
