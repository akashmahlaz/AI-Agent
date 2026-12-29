import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { AccountPage, AuBar } from './au-bar'
import { Key } from './icons'
import { api, getUser, post } from '@/lib/api'
import './forgot.css'

interface Workspaces {
  workspaces: { id: string; name: string }[]
  currentId: string
}

/**
 * `love login`. The terminal sent a challenge only it can answer; a yes makes
 * a code for it. The code goes back to the terminal on this computer, or
 * stands here to be pasted when the terminal is on another one.
 */
export function CliPage({ challenge, name, port, state }: { challenge?: string; name?: string; port?: string; state?: string }) {
  const q = useQuery({ queryKey: ['workspaces', 'cli'], queryFn: () => api<Workspaces>('/workspaces') })
  const [picked, setPicked] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [code, setCode] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const n = Number(port)
  // Only ever a port of this computer.
  const back = state && Number.isInteger(n) && n >= 1024 && n <= 65535 ? `http://127.0.0.1:${n}/callback` : null
  const workspace = picked ?? q.data?.currentId ?? null
  const computer = name?.trim() || 'your terminal'
  const goBack = (answer: Record<string, string>) => location.assign(`${back}?${new URLSearchParams({ ...answer, state: state ?? '' })}`)

  const allow = () => {
    if (!workspace || !challenge) return
    setBusy(true)
    setErr('')
    post<{ code: string }>('/me/cli', { workspaceId: workspace, name: computer, challenge }).then(
      (r) => (back ? goBack({ code: r.code }) : setCode(r.code)),
      (e: unknown) => {
        setBusy(false)
        setErr(e instanceof Error && e.message ? e.message : "That didn't work. Try again in a moment.")
      },
    )
  }

  return (
    <AccountPage bar={<AuBar plain>{getUser()?.email}</AuBar>}>
      <main className="pg-forgot atmos">
        <div className="box glass">
          <section aria-labelledby="h1">
            <div className="glyph" aria-hidden="true">
              <Key />
            </div>
            {!challenge ? (
              <>
                <h1 className="au-h" id="h1">
                  Start in your terminal.
                </h1>
                <p className="au-sub">
                  Run <code>love login</code> there, and it opens this page with what it needs.
                </p>
              </>
            ) : code ? (
              <>
                <h1 className="au-h" id="h1">
                  Paste this in your terminal.
                </h1>
                <p className="au-sub">It works once, for ten minutes. Don't give it to anyone.</p>
                <div className="field">
                  <label htmlFor="code">Code</label>
                  <input className="input" id="code" readOnly value={code} onFocus={(e) => e.target.select()} />
                </div>
                <button className="btn submit" type="button" onClick={() => void navigator.clipboard.writeText(code).then(() => setCopied(true))}>
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </>
            ) : (
              <>
                <h1 className="au-h" id="h1">
                  Let love in on {computer}?
                </h1>
                <p className="au-sub">
                  It can start tasks as you and read them. It can't open pull requests or change settings. Say yes only if you just ran <code>love login</code>. You can take it back in Settings.
                </p>
                {q.data && q.data.workspaces.length > 1 && (
                  <div className="field">
                    <label htmlFor="ws">Workspace</label>
                    <select className="input" id="ws" value={workspace ?? ''} onChange={(e) => setPicked(e.target.value)}>
                      {q.data.workspaces.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <span className={err || q.error ? 'err on' : 'err'} role="alert">
                  {err || (q.error ? "Your workspaces didn't load. Reload the page." : '')}
                </span>
                <button className="btn submit" type="button" disabled={busy || !workspace} onClick={allow}>
                  Allow
                </button>
                {back && (
                  <div className="back">
                    <a href={`${back}?${new URLSearchParams({ error: 'denied', state: state ?? '' })}`}>No, don't</a>
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      </main>
    </AccountPage>
  )
}
