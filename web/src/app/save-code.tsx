// A task without a repository: where its code goes. Download it, or put it
// in a new GitHub repository (after which the task works like any other,
// with branches and pull requests).
import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as Ic from '@/components/icons'
import { ApiError, api, apiFetch, post } from '@/lib/api'
import { githubQuery } from '@/lib/queries'
import { connectGitHub } from '@/lib/github'
import { publishQuery } from './hosts/data'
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

/** The app's own name says more than the first message. */
const nameOf = (project: string | undefined, title: string) => slug(project ?? title)

export function SaveCode({ id, title, busy }: { id: string; title: string; busy: boolean }) {
  const menu = useMenu()
  // Shown once there is something to take.
  const files = useQuery({ queryKey: ['files', id], queryFn: () => api<{ files: string[]; truncated: boolean }>(`/agent/conversations/${id}/files`) })
  const project = useQuery(publishQuery(id)).data?.project?.name
  const { refetch } = files
  useEffect(() => {
    if (!busy) void refetch()
  }, [busy, refetch])
  // Back from GitHub's page: go on where they left.
  const { setOpen } = menu
  useEffect(() => {
    if (keptMaking(id)) return setOpen(true)
    try {
      if (sessionStorage.getItem(AFTER) !== id) return
      sessionStorage.removeItem(AFTER)
    } catch {
      return
    }
    setOpen(true)
  }, [id, setOpen])
  if (!files.data?.files.length) return null
  return (
    <div className="save code" ref={menu.ref} onKeyDown={menu.onKeyDown}>
      <button type="button" className="pr calm" aria-label="Get the code" title="Put it on GitHub, or download it" aria-haspopup="dialog" aria-expanded={menu.open} onClick={() => menu.setOpen((o) => !o)}>
        <Ic.GitHub />
        <span className="lbl">Get the code</span>
      </button>
      {menu.open && <Choices id={id} name={nameOf(project, title)} busy={busy} onDone={() => menu.setOpen(false)} />}
    </div>
  )
}

const AFTER = 'lovecode:code-after'
/** How long to look for the repository they make on GitHub's page. */
const LOOK_FOR = 10 * 60_000
/** The repository a task waits for, kept in case GitHub's page opens in this same tab. */
const MAKING = 'lovecode:code-making'
interface Making {
  task: string
  repo: string
  url: string
  /** When they went to GitHub. */
  went: number
}
function keptMaking(task: string): Making | null {
  try {
    const m = JSON.parse(sessionStorage.getItem(MAKING) ?? 'null') as Making | null
    return m?.task === task && Date.now() - m.went < LOOK_FOR ? m : null
  } catch {
    return null
  }
}
function keepMaking(m: Making | null) {
  try {
    if (m) sessionStorage.setItem(MAKING, JSON.stringify(m))
    else sessionStorage.removeItem(MAKING)
  } catch {
    // Then only this page waits for it.
  }
}

function Choices({ id, name: suggested, busy, onDone }: { id: string; name: string; busy: boolean; onDone: () => void }) {
  const qc = useQueryClient()
  // The app's name may arrive after this has opened.
  const [typed, setTyped] = useState<string | null>(null)
  const name = typed ?? suggested
  const [open, setOpen] = useState(false)
  /** The GitHub account it goes to; the first one until they pick. */
  const [owner, setOwner] = useState('')
  const [created, setCreated] = useState<{ repo: string; url: string } | null>(null)
  // They are making the repository on GitHub's page; the code follows by itself.
  const [making, setMaking] = useState<{ repo: string; url: string } | null>(() => keptMaking(id))
  const gh = useQuery(githubQuery)
  const zip = useMutation({ mutationFn: () => download(id, suggested), onSuccess: onDone })
  const put = useMutation({
    mutationFn: (existing: boolean) => post<{ repo: string; url: string }>(`/agent/conversations/${id}/repository`, { name: making?.repo ?? (owner && !name.includes('/') ? `${owner}/${name.trim()}` : name.trim()), private: !open, existing }),
    onSuccess: (res) => {
      keepMaking(null)
      setCreated({ repo: res.repo, url: res.url })
      for (const key of [['conversation', id], ['conversations'], ['changes', id], ['publish', id], ['projects'], ['ship', id]]) void qc.invalidateQueries({ queryKey: key })
    },
    onError: (e) => {
      if (e instanceof ApiError && e.code === 'create_on_github') setMaking({ repo: String(e.detail?.repo), url: String(e.detail?.url) })
    },
  })
  const err = put.error instanceof ApiError ? put.error : null
  const waiting = !!making && !created && (!err || err.code === 'create_on_github' || err.code === 'no_access')

  // Looks for it when they come back to this tab, and now and then.
  const { mutate, isPending } = put
  const trying = useRef(false)
  trying.current = isPending || busy
  const [went, setWent] = useState(() => keptMaking(id)?.went ?? 0)
  useEffect(() => {
    if (!waiting || !went) return
    const look = () => {
      if (!trying.current && Date.now() - went < LOOK_FOR) mutate(true)
    }
    look()
    const t = setInterval(look, 5000)
    window.addEventListener('focus', look)
    return () => {
      clearInterval(t)
      window.removeEventListener('focus', look)
    }
  }, [waiting, went, mutate])

  const connect = useMutation({
    mutationFn: async () => {
      try {
        sessionStorage.setItem(AFTER, id)
      } catch {
        // They open the menu themselves.
      }
      await connectGitHub()
    },
  })
  const reconnect = err?.code === 'reconnect_github' || err?.code === 'connect_github'

  if (created)
    return (
      <div className="pop" role="dialog" aria-label="Get the code">
        <div className="shipline">
          <span className="shipdot ok" />
          <span>
            The code is in <b>{created.repo}</b>
          </span>
        </div>
        <div className="gh">
          <a className="btn ink wide" href={created.url} target="_blank" rel="noreferrer" onClick={onDone}>
            Open on GitHub
          </a>
        </div>
      </div>
    )
  if (making)
    return (
      <div className="pop" role="dialog" aria-label="Get the code">
        <div className="lab">Put on GitHub</div>
        <div className="gh">
          <p className="say">
            GitHub lets only you make <b>{making.repo}</b>. Press its green button there and add nothing else.
          </p>
          <a className={went ? 'btn wide' : 'btn ink wide'} href={making.url} target="_blank" rel="noreferrer" onClick={() => {
            const now = Date.now()
            keepMaking({ task: id, ...making, went: now })
            setWent(now)
          }}>
            {went ? 'Open GitHub again' : 'Create it on GitHub'}
          </a>
          {went > 0 && waiting && (
            <p className="say wait" role="status">
              <span className="spin" /> {busy ? 'Waiting for the agent to finish' : 'Waiting for the repository. The code goes in by itself.'}
            </p>
          )}
          {went > 0 && err?.code === 'no_access' && typeof err.detail?.manageUrl === 'string' && (
            <p className="say">
              Made it already?{' '}
              <a href={err.detail.manageUrl} target="_blank" rel="noreferrer">
                Give lovecode access to it
              </a>
            </p>
          )}
          {err && !waiting && (
            <>
              <p className="say bad" role="alert">
                {err.message}
              </p>
              <button type="button" className="btn ink wide" disabled={isPending} onClick={() => mutate(true)}>
                Try again
              </button>
            </>
          )}
          <button
            type="button"
            className="btn ghosted"
            onClick={() => {
              keepMaking(null)
              setMaking(null)
              setWent(0)
              put.reset()
            }}
          >
            Back
          </button>
        </div>
      </div>
    )
  return (
    <div className="pop" role="dialog" aria-label="Get the code">
      <div className="lab">Put on GitHub</div>
      {(gh.data && !gh.data.connected) || reconnect ? (
        <div className="gh">
          <p className="say">{reconnect && err ? err.message : 'The code gets its own repository, with branches and pull requests from then on.'}</p>
          <button type="button" className="btn ink wide" disabled={connect.isPending} onClick={() => connect.mutate()}>
            Connect GitHub
          </button>
          {connect.error && <p className="say bad">{connect.error.message}</p>}
        </div>
      ) : (
        <form
          className="gh"
          onSubmit={(e) => {
            e.preventDefault()
            mutate(false)
          }}
        >
          <label className="nm">
            {(gh.data?.accounts?.length ?? 0) > 1 ? (
              <select aria-label="GitHub account" value={owner || gh.data!.login!} onChange={(e) => (setOwner(e.target.value), put.reset())}>
                {gh.data!.accounts!.map((a) => (
                  <option key={a.login} value={a.login}>
                    {a.login} /
                  </option>
                ))}
              </select>
            ) : (
              <span>{gh.data?.login ? `${gh.data.login} /` : 'Name'}</span>
            )}
            <input
              value={name}
              aria-label="Repository name"
              spellCheck={false}
              onChange={(e) => {
                setTyped(e.target.value)
                put.reset()
              }}
            />
          </label>
          <label className="chk">
            <input type="checkbox" checked={!open} onChange={(e) => setOpen(!e.target.checked)} />
            Private, only you can see it
          </label>
          {put.error && (
            <p className="say bad" role="alert">
              {put.error.message}
            </p>
          )}
          <button type="submit" className="btn ink wide" disabled={busy || isPending || !name.trim()}>
            {isPending ? 'Putting it there…' : 'Put on GitHub'}
          </button>
          {busy && <p className="say">Ready as soon as the agent finishes.</p>}
        </form>
      )}
      <hr />
      <button type="button" className="opt" disabled={zip.isPending} onClick={() => zip.mutate()}>
        <Ic.Download />
        <span>
          {zip.isPending ? 'Preparing…' : 'Download as .zip'}
          <small>Every file, to open on your computer</small>
        </span>
      </button>
      {zip.error && <p className="say bad">{zip.error.message}</p>}
    </div>
  )
}
