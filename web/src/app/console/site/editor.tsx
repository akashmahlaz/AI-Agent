import { useQueryClient } from '@tanstack/react-query'
import { Link, useBlocker, useNavigate } from '@tanstack/react-router'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Dialog, Seg, Switch, useToast } from '@/app/ui-kit'
import { COVERS, type Motif } from '@/site/pages/blog/blog.data'
import { TOPICS, type Topic } from '@/site/pages/blog/topics'
import { Head as PostHead } from '@/site/pages/blog-post/post-page'
import { Article } from '@/site/pages/blog-post/article'
import { SecondReader } from '@/site/pages/blog-post/second-reader'
import { drop, put, say, when, type OwnPost } from '../api'
import { Actions, Failed, Skeleton, useRead } from '../bits'
import { CoverView, motifOf, wordsOf } from './cover'
import { Frame } from './frame'
import { StateTag, stateOf } from './posts'
import './site.css'

type Full = OwnPost & { body: string }
type Draft = Pick<Full, 'slug' | 'title' | 'topic' | 'summary' | 'dek' | 'cover' | 'motif' | 'body'>
const draftOf = (p: Full): Draft => ({ slug: p.slug, title: p.title, topic: p.topic, summary: p.summary, dek: p.dek, cover: p.cover, motif: p.motif, body: p.body })

export function EditorPage({ id }: { id: string }) {
  const q = useRead<Full>(`/platform/site/posts/${id}`)
  // The first answer starts the editor; what comes later must not replace what is being typed.
  const [first, setFirst] = useState<Full | null>(null)
  useEffect(() => {
    if (q.data && !q.isPlaceholderData && !q.isFetching) setFirst((f) => f ?? q.data)
  }, [q.data, q.isPlaceholderData, q.isFetching])
  if (first) return <Editor id={id} first={first} />
  return q.isError ? <Failed q={q} /> : <Skeleton rows={8} />
}

function Editor({ id, first }: { id: string; first: Full }) {
  const qc = useQueryClient()
  const go = useNavigate()
  const [node, toast] = useToast()
  // What the server has, and what is on screen.
  const [kept, setKept] = useState(first)
  const [d, setD] = useState(() => draftOf(first))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [ask, setAsk] = useState<'' | 'publish' | 'down' | 'delete'>('')
  const [side, setSide] = useState<'write' | 'see'>('write')
  const [screen, setScreen] = useState<'wide' | 'phone'>('wide')
  const set = (v: Partial<Draft>) => {
    setErr('')
    setD((o) => ({ ...o, ...v }))
  }
  const dirty = JSON.stringify(d) !== JSON.stringify(draftOf(kept))
  const state = stateOf(kept)
  const wasOut = state === 'live'
  const lock = useRef(false)

  const save = async (to: { state?: OwnPost['state']; publishAt?: string | null; mail?: boolean } = {}) => {
    if (lock.current) return false
    lock.current = true
    setBusy(true)
    const next = { ...d, state: to.state ?? kept.state, publishAt: 'publishAt' in to ? to.publishAt! : kept.publishAt, mail: to.mail ?? kept.mail }
    try {
      const r = await put<{ updatedAt: string; publishAt: string | null }>(`/platform/site/posts/${id}`, { ...next, since: kept.updatedAt })
      setKept({ ...kept, ...next, ...r })
      setErr('')
      qc.removeQueries({ queryKey: ['platform', `/platform/site/posts/${id}`] })
      void qc.invalidateQueries({ queryKey: ['platform', '/platform/site/posts'] })
      void qc.invalidateQueries({ queryKey: ['site'] })
      return true
    } catch (e) {
      setErr(say(e))
      return false
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  // A draft keeps itself. What people can already read changes only when asked.
  const quiet = kept.state === 'draft'
  const saveNow = useRef(save)
  useEffect(() => {
    saveNow.current = save
  })
  useEffect(() => {
    if (!quiet || !dirty || busy || err || !d.title.trim()) return
    const t = setTimeout(() => void saveNow.current(), 1200)
    return () => clearTimeout(t)
  }, [quiet, dirty, busy, err, d])
  useBlocker({
    enableBeforeUnload: () => dirty,
    shouldBlockFn: async () => {
      if (!dirty) return false
      if (quiet && (await saveNow.current())) return false
      return !confirm('Leave this post? What you changed since the last save will be lost.')
    },
  })

  const took = async (s: 'draft', say: string) => {
    if (await save({ state: s, publishAt: null, mail: false })) toast(say)
    setAsk('')
  }
  const remove = async () => {
    setBusy(true)
    try {
      await drop(`/platform/site/posts/${id}`)
      setKept({ ...kept, ...d })
      await qc.invalidateQueries({ queryKey: ['platform', '/platform/site/posts'] })
      await go({ to: '/console/site', ignoreBlocker: true })
    } catch (e) {
      setErr(say(e))
      setAsk('')
    } finally {
      setBusy(false)
    }
  }
  const saved = busy ? 'Saving…' : err ? 'Not saved' : dirty ? 'Not saved yet' : 'Saved'

  return (
    <div className="st-ed" data-side={side}>
      <div className="st-bar">
        <Link to="/console/site" className="btn ghost sm">
          ← Blog
        </Link>
        <StateTag p={kept} />
        <small role="status">{saved}</small>
        <span className="sp" />
        <Seg className="st-side" label="Show" value={side} onChange={setSide} options={[['write', 'Write'], ['see', 'Preview']]} />
        {wasOut && (
          <a className="btn sm" href={`/blog/${kept.slug}`} target="_blank" rel="noreferrer">
            Open on the site
          </a>
        )}
        {!quiet && (
          <button type="button" className="btn sm" disabled={busy} onClick={() => setAsk('down')}>
            {wasOut ? 'Take down' : 'Back to draft'}
          </button>
        )}
        {!quiet && (
          <button type="button" className={wasOut || state === 'timed' ? 'btn pri sm' : 'btn sm'} disabled={busy || !dirty} onClick={() => void save().then((ok) => ok && toast(wasOut ? 'Updated on the site' : 'Saved'))}>
            {wasOut ? 'Update' : 'Save'}
          </button>
        )}
        {!wasOut && (
          <button type="button" className={state === 'timed' ? 'btn sm' : 'btn pri sm'} disabled={busy} onClick={() => setAsk('publish')}>
            {state === 'timed' ? 'Change time' : 'Publish'}
          </button>
        )}
      </div>
      {err && (
        <div className="errbox" role="alert">
          <span className="sp">{err}</span>
          <button type="button" className="btn sm" onClick={() => void save()}>
            Try again
          </button>
        </div>
      )}
      <div className="st-two">
        <div className="st-write">
          <div className="card st-paper">
            <Grow className="ti" label="Title" placeholder="Title" max={160} value={d.title} onChange={(title) => set({ title: title.replace(/\n/g, ' ') })} />
            <Grow className="de" label="Opening line" placeholder="An opening line under the title. Empty: the summary." max={600} value={d.dek} onChange={(dek) => set({ dek: dek.replace(/\n/g, ' ') })} />
            <Body value={d.body} inCode={kept.inCode} onChange={(body) => set({ body })} />
          </div>
          <div className="card st-about">
            <div className="fld">
              <span className="lb">Topic</span>
              <Seg<Topic> label="Topic" value={d.topic} onChange={(topic) => set({ topic })} options={TOPICS.map((t) => [t.id, t.label] as const)} />
            </div>
            <div className="fld">
              <label htmlFor="ed-sum">Summary</label>
              <textarea id="ed-sum" className="inp" rows={3} maxLength={400} value={d.summary} onChange={(e) => set({ summary: e.target.value })} />
              <span className="hint">The blog’s list shows it, and so do search engines and the mail to readers.</span>
            </div>
            <CoverPick d={d} set={set} />
            <div className="fld">
              <label htmlFor="ed-slug">Address</label>
              <span className="st-addr">
                <span>/blog/</span>
                <input id="ed-slug" className="inp mono" maxLength={80} disabled={wasOut} value={d.slug} onChange={(e) => set({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, '-') })} />
              </span>
              {wasOut && <span className="hint">It stays as it is: people may have linked to it.</span>}
            </div>
            {quiet && !kept.inCode && (
              <button type="button" className="btn red sm st-del" onClick={() => setAsk('delete')}>
                Delete draft
              </button>
            )}
          </div>
        </div>
        <div className="st-see">
          <div className="st-seehead">
            <small>As people will see it</small>
            <Seg label="Screen" value={screen} onChange={setScreen} options={[['wide', 'Computer'], ['phone', 'Phone']]} />
          </div>
          <Frame width={screen === 'wide' ? 1200 : 390} title="Preview of the post">
            <div className="site">
              <main className="pg-post">
                <PostHead post={{ ...kept, ...d, title: d.title || 'Untitled', state: 'live', minutes: d.body.trim() ? Math.max(1, Math.ceil(d.body.trim().split(/\s+/).length / 220)) : kept.minutes }} />
                <div className="layout st-solo">
                  <div aria-hidden="true" />
                  {!d.body.trim() && kept.inCode ? <SecondReader /> : <Article text={d.body} />}
                </div>
              </main>
            </div>
          </Frame>
        </div>
      </div>
      {ask === 'publish' && (
        <Publish
          post={kept}
          busy={busy}
          onClose={() => setAsk('')}
          onGo={async (to, done) => {
            const ok = await save(to)
            setAsk('')
            if (ok) toast(done)
          }}
        />
      )}
      <Dialog
        open={ask === 'down'}
        onClose={() => setAsk('')}
        title={wasOut ? 'Take this post down?' : 'Back to a draft?'}
        sub={wasOut ? 'Its address stops working and it leaves the blog. The text stays here.' : 'It leaves the blog’s list. The text stays here.'}
        actions={<Actions busy={busy} ok={wasOut ? 'Take down' : 'Back to draft'} />}
        onSubmit={(v) => {
          if (v !== 'ok') return
          void took('draft', wasOut ? 'Taken down' : 'A draft again')
          return false
        }}
      />
      <Dialog
        open={ask === 'delete'}
        onClose={() => setAsk('')}
        title="Delete this draft?"
        sub="Its text is gone for good."
        actions={<Actions busy={busy} ok="Delete draft" red />}
        onSubmit={(v) => {
          if (v !== 'ok') return
          void remove()
          return false
        }}
      />
      {node}
    </div>
  )
}

/** A line of text that grows with what is in it. */
function Grow({ className, label, placeholder, max, value, onChange }: { className: string; label: string; placeholder: string; max: number; value: string; onChange: (v: string) => void }) {
  return <textarea className={`st-grow ${className}`} rows={1} aria-label={label} placeholder={placeholder} maxLength={max} value={value} onChange={(e) => onChange(e.target.value)} />
}

const TOOLS: [label: string, face: ReactNode, before: string, after: string, sample: string][] = [
  ['Heading', 'Heading', '\n\n## ', '\n\n', 'Heading'],
  ['Bold', <b key="b">B</b>, '**', '**', 'bold'],
  ['Italic', <i key="i">I</i>, '_', '_', 'italic'],
  ['Link', 'Link', '[', '](https://)', 'the words'],
  ['Code', 'Code', '\n\n```ts\n', '\n```\n\n', 'const love = true'],
  ['List', 'List', '\n\n- ', '\n', 'First'],
  ['Quote', 'Quote', '\n\n> ', '\n\n', 'A line worth stopping at.'],
  ['Picture', 'Picture', '\n\n![', '](https://)\n\n', 'What it shows'],
]

function Body({ value, inCode, onChange }: { value: string; inCode: boolean; onChange: (v: string) => void }) {
  const el = useRef<HTMLTextAreaElement>(null)
  const put = (before: string, after: string, sample: string) => {
    const t = el.current
    if (!t) return
    const [a, b] = [t.selectionStart, t.selectionEnd]
    const head = value.slice(0, a)
    // No more empty lines than needed.
    const lead = before.startsWith('\n') ? '\n'.repeat(Math.max(0, (head ? 2 : 0) - (/\n*$/.exec(head)?.[0].length ?? 0))) + before.trimStart() : before
    const words = value.slice(a, b) || sample
    onChange(head + lead + words + after + value.slice(b))
    requestAnimationFrame(() => {
      t.focus()
      t.setSelectionRange(head.length + lead.length, head.length + lead.length + words.length)
    })
  }
  const words = value.trim() ? value.trim().split(/\s+/).length : 0
  return (
    <>
      <div className="st-tools" role="toolbar" aria-label="Format">
        {TOOLS.map(([label, face, a, b, sample]) => (
          <button key={label} type="button" aria-label={label} title={label} onMouseDown={(e) => e.preventDefault()} onClick={() => put(a, b, sample)}>
            {face}
          </button>
        ))}
        <small>
          {words.toLocaleString('en-US')} {words === 1 ? 'word' : 'words'}
        </small>
      </div>
      <textarea
        ref={el}
        className="st-grow bo"
        aria-label="Text, in Markdown"
        placeholder={inCode ? 'This article came with the site’s code, and people read that one. Write here to replace it.' : 'Write. Markdown works, and the preview follows along.'}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (!(e.metaKey || e.ctrlKey)) return
          const t = TOOLS.find(([l]) => l === ({ b: 'Bold', i: 'Italic', k: 'Link' } as Record<string, string>)[e.key.toLowerCase()])
          if (!t) return
          e.preventDefault()
          put(t[2], t[3], t[4])
        }}
      />
    </>
  )
}

function CoverPick({ d, set }: { d: Draft; set: (v: Partial<Draft>) => void }) {
  const logo = d.motif === 'agents'
  const [words, setWords] = useState(() => wordsOf(d.motif))
  const say = (w: string) => {
    setWords(w)
    set({ motif: motifOf(w) })
  }
  const preview: Motif | null = d.motif
  return (
    <div className="fld">
      <span className="lb">Cover</span>
      <div className="st-cov">
        <CoverView cover={d.cover} motif={preview} />
        <div className="st-covr">
          <div className="st-sw" role="group" aria-label="Painting">
            {COVERS.map((c, i) => (
              <button key={c} type="button" aria-label={`Painting ${i + 1}`} aria-pressed={c === d.cover} onClick={() => set({ cover: c })}>
                <CoverView cover={c} motif={null} />
              </button>
            ))}
          </div>
          <Seg label="On the cover" value={logo ? 'logo' : 'words'} onChange={(v) => set({ motif: v === 'logo' ? 'agents' : motifOf(words) })} options={[['words', 'A few words'], ['logo', 'The heart']]} />
          {!logo && <textarea className="inp mono" rows={2} maxLength={90} aria-label="Words on the cover" placeholder={'+ a green line\n- a red one'} value={words} onChange={(e) => say(e.target.value.split('\n').slice(0, 3).join('\n'))} />}
        </div>
      </div>
    </div>
  )
}

const local = (t: Date) => new Date(t.getTime() - t.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)

function Publish({ post, busy, onClose, onGo }: { post: Full; busy: boolean; onClose: () => void; onGo: (to: { state: OwnPost['state']; publishAt: string | null; mail: boolean }, done: string) => Promise<void> }) {
  const readers = useRead<{ readers: number }>('/platform/site/posts').data?.readers
  const timed = stateOf(post) === 'timed'
  const [how, setHow] = useState<'now' | 'later' | 'soon'>(timed ? 'later' : 'now')
  const [at, setAt] = useState(() => (timed ? local(new Date(post.publishAt!)) : local(new Date(new Date().setHours(33, 0, 0, 0)))))
  const [mail, setMail] = useState(post.mail)
  const time = new Date(at)
  const options: [typeof how, string, string][] = [
    ['now', 'Now', 'People can read it as soon as you press the button.'],
    ['later', 'At a time', 'It goes out by itself.'],
    ...(post.state === 'soon' ? [] : ([['soon', 'Only announce it', 'The blog lists its title and summary as being written.']] as [typeof how, string, string][])),
  ]
  return (
    <Dialog
      open
      onClose={onClose}
      title="Publish"
      sub={post.title}
      actions={<Actions busy={busy} ok={how === 'now' ? 'Publish now' : how === 'later' ? 'Set the time' : 'Announce'} />}
      onSubmit={(v) => {
        if (v !== 'ok') return
        if (how === 'soon') void onGo({ state: 'soon', publishAt: null, mail: false }, 'Announced on the blog')
        else if (how === 'now') void onGo({ state: 'live', publishAt: new Date().toISOString(), mail }, 'It’s out')
        else void onGo({ state: 'live', publishAt: time.toISOString(), mail }, `Goes out ${when(time.toISOString())}`)
        return false
      }}
    >
      <div className="radios">
        {options.map(([k, label, say]) => (
          <label key={k} className="radio">
            <input type="radio" name="how" checked={how === k} onChange={() => setHow(k)} />
            <span>
              <b>{label}</b>
              <small>{say}</small>
            </span>
          </label>
        ))}
      </div>
      {how === 'later' && (
        <div className="fld">
          <label htmlFor="pb-at">Day and time, on your clock</label>
          <input id="pb-at" className="inp" type="datetime-local" required min={local(new Date())} value={at} onChange={(e) => setAt(e.target.value)} />
        </div>
      )}
      {how !== 'soon' && !post.mailedAt && (
        <div className="st-mail">
          <span>
            <b>Mail it to readers</b>
            <small>{readers === undefined ? 'Those who subscribed to the blog.' : readers === 0 ? 'Nobody has subscribed to the blog yet.' : `${readers.toLocaleString('en-US')} subscribed. Each gets it once, if they follow its topic.`}</small>
          </span>
          <Switch checked={mail} onChange={setMail} label="Mail it to readers" />
        </div>
      )}
    </Dialog>
  )
}
