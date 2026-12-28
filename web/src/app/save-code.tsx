// A task without a repository: where its code goes. Download it, or put it
// in a new GitHub repository (after which the task works like any other,
// with branches and pull requests).
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as Ic from '@/components/icons'
import { ApiError, api, apiFetch, post } from '@/lib/api'
import { githubQuery } from '@/lib/queries'
import { connectGitHub } from '@/lib/github'
import { useMenu } from './use-menu'

const slug = (t: string) =>
  t
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50) || 'my-project'

async function download(id: string, name: string) {
  const res = await apiFetch(`/agent/conversations/${id}/files.zip`)
  if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { message?: string } | null)?.message ?? "The download didn't work. Try again.")
  const a = document.createElement('a')
  a.href = URL.createObjectURL(await res.blob())
  a.download = `${name}.zip`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
}

export function SaveCode({ id, title, busy }: { id: string; title: string; busy: boolean }) {
  const menu = useMenu()
  // Shown once there is something to take.
  const files = useQuery({ queryKey: ['files', id], queryFn: () => api<{ files: string[]; truncated: boolean }>(`/agent/conversations/${id}/files`) })
  const { refetch } = files
  useEffect(() => {
    if (!busy) void refetch()
  }, [busy, refetch])
  if (!files.data?.files.length) return null
  return (
    <div className="save code" ref={menu.ref} onKeyDown={menu.onKeyDown}>
      <button type="button" className="pr calm" aria-label="Get the code" title="Get the code" aria-haspopup="dialog" aria-expanded={menu.open} onClick={() => menu.setOpen((o) => !o)}>
        <Ic.Download />
        <span className="lbl">Get the code</span>
      </button>
      {menu.open && <Choices id={id} title={title} busy={busy} onDone={() => menu.setOpen(false)} />}
    </div>
  )
}

function Choices({ id, title, busy, onDone }: { id: string; title: string; busy: boolean; onDone: () => void }) {
  const qc = useQueryClient()
  const [name, setName] = useState(slug(title))
  const [open, setOpen] = useState(false)
  const gh = useQuery(githubQuery)
  const zip = useMutation({ mutationFn: () => download(id, slug(title)), onSuccess: onDone })
  const put = useMutation({
    mutationFn: (existing: boolean) => post<{ repo: string }>(`/agent/conversations/${id}/repository`, { name: name.trim(), private: !open, existing }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['conversation', id] })
      void qc.invalidateQueries({ queryKey: ['conversations'] })
      void qc.invalidateQueries({ queryKey: ['changes', id] })
      onDone()
    },
  })
  const err = put.error instanceof ApiError ? put.error : null
  // GitHub wants the person to make it themselves, or to let the app in.
  const byHand = err?.code === 'create_on_github' || err?.code === 'no_access'
  const url = err?.detail?.url as string | undefined
  const manage = err?.detail?.manageUrl as string | undefined
  return (
    <div className="pop" role="dialog" aria-label="Get the code">
      <button type="button" className="opt" disabled={zip.isPending} onClick={() => zip.mutate()}>
        <Ic.Download />
        <span>
          {zip.isPending ? 'Preparing…' : 'Download as .zip'}
          <small>Every file, to open on your computer</small>
        </span>
      </button>
      {zip.error && <p className="say bad">{zip.error.message}</p>}
      <hr />
      <div className="lab">Put on GitHub</div>
      {gh.data && !gh.data.connected ? (
        <div className="gh">
          <p className="say">The task then gets branches and pull requests, and you can share it.</p>
          <button type="button" className="btn ink" onClick={() => void connectGitHub()}>
            Connect GitHub
          </button>
        </div>
      ) : (
        <form
          className="gh"
          onSubmit={(e) => {
            e.preventDefault()
            put.mutate(byHand)
          }}
        >
          <label>
            <span>{gh.data?.login ? `${gh.data.login} /` : 'Name'}</span>
            <input
              value={name}
              aria-label="Repository name"
              spellCheck={false}
              onChange={(e) => {
                setName(e.target.value)
                put.reset()
              }}
            />
          </label>
          <label className="chk">
            <input type="checkbox" checked={!open} onChange={(e) => setOpen(!e.target.checked)} />
            Private, only you can see it
          </label>
          {busy && <p className="say">Ready as soon as the agent finishes.</p>}
          {put.error && <p className={byHand ? 'say' : 'say bad'}>{put.error.message}</p>}
          {byHand && (url || manage) && (
            <a className="btn" href={url ?? manage} target="_blank" rel="noreferrer">
              {url ? 'Create it on GitHub' : 'Check access on GitHub'}
            </a>
          )}
          <button type="submit" className="btn ink" disabled={busy || put.isPending || !name.trim()}>
            {put.isPending ? 'Putting it on GitHub…' : byHand ? "It's there, send the code" : 'Create and send the code'}
          </button>
        </form>
      )}
    </div>
  )
}
