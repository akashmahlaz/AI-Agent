// Share: a link anyone can open, off until the task's starter turns it on,
// and the task's own link for people already on it.
import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import * as Ic from '@/components/icons'
import { queryClient } from '@/lib/query'
import { designLinkQuery, publishDesign, unpublishDesign } from '@/lib/design'

export function ShareMenu({ conversationId, slug, onClose, say }: { conversationId: string; slug: string; onClose: () => void; say: (t: string) => void }) {
  const q = designLinkQuery(conversationId, slug)
  const { data, isPending, error, refetch } = useQuery(q)
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState('')
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const out = (e: PointerEvent) => !(e.target as HTMLElement).closest('.dz-share') && onClose()
    document.addEventListener('pointerdown', out, true)
    return () => document.removeEventListener('pointerdown', out, true)
  }, [onClose])
  const url = data?.token ? `${location.origin}/d/${data.token}` : ''
  const copy = async (text: string, done: string) => {
    try {
      await navigator.clipboard.writeText(text)
      say(done)
    } catch {
      setProblem('The browser didn’t allow copying. Select the link and copy it.')
    }
  }
  const toggle = async () => {
    setSaving(true)
    setProblem('')
    try {
      const next = data?.token ? await unpublishDesign(conversationId, slug) : await publishDesign(conversationId, slug)
      queryClient.setQueryData(q.queryKey, next)
      if (!next.token) say('Link turned off. The old link no longer opens.')
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Could not change the link')
    } finally {
      setSaving(false)
    }
  }
  return (
    <div className="dz-menu dz-sharebox" role="dialog" aria-label="Share this design" ref={box}>
      {error ? (
        <p className="bad" role="alert">
          Could not load the link.{' '}
          <button type="button" onClick={() => void refetch()}>
            Try again
          </button>
        </p>
      ) : (
        <>
          <label className="pub">
            <Ic.Globe s={16} />
            <span>
              <b>Anyone with the link</b>
              <small>{isPending ? 'Checking…' : data?.token ? 'Can see the screens, live. No sign-in, no editing.' : data?.mine ? 'Off. Only people on this task can open it.' : 'Only the person who started this task can turn it on.'}</small>
            </span>
            <input type="checkbox" role="switch" checked={!!data?.token} disabled={saving || isPending || !data?.mine} onChange={() => void toggle()} />
          </label>
          {url && (
            <div className="url">
              <input readOnly value={url} aria-label="Public link" onFocus={(e) => e.currentTarget.select()} />
              <button type="button" className="dz-btn pri" onClick={() => void copy(url, 'Link copied. Anyone can open it.')}>
                Copy
              </button>
              <a className="dz-btn" href={url} target="_blank" rel="noreferrer" aria-label="Open the public page" title="Open it">
                <Ic.Out s={14} />
              </a>
            </div>
          )}
        </>
      )}
      {problem && (
        <p className="bad" role="alert">
          {problem}
        </p>
      )}
      <hr />
      <button type="button" onClick={() => void copy(`${location.origin}/chat/${conversationId}?design=${encodeURIComponent(slug)}`, 'Link copied. People on this task open the design from it.')}>
        <Ic.People /> Copy link for people on this task
      </button>
    </div>
  )
}
