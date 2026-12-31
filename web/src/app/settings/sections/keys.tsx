// API keys: your keys in this workspace (personal API tokens), revoking with
// a confirm, and creating a key the server makes and shows once.
import { useEffect, useRef, useState } from 'react'
import { api } from '@/lib/api'
import { Link } from '@tanstack/react-router'
import { Plus } from '../icons'
import { SCOPES, type Scope } from '../settings.data'
import s from '../settings.module.css'
import { cx, SCOPE_GRANTS, Sec, useStore, wait } from '../store'

const B62 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
const DAYS: Record<string, number> = { 'In 30 days': 30, 'In 90 days': 90, 'In one year': 365 }

export function Keys() {
  const store = useStore()
  const { keys } = store
  const [creating, setCreating] = useState(false)

  const revoke = async (id: string, n: string) => {
    store.markKey(id, { gone: true })
    try {
      await Promise.all([api(`/me/tokens/${id}`, { method: 'DELETE' }), wait(700)])
      store.toast(`${n} revoked`)
    } catch (e) {
      store.markKey(id, {})
      store.toast(e instanceof Error ? e.message : 'Could not revoke the key')
    }
    await store.refetchKeys()
  }
  const setConfirm = (id: string, on: boolean) => store.markKey(id, { confirm: on })

  return (
    <Sec id="keys" desc="Start tasks from CI, scripts or chat tools. A key acts as the workspace, so give each one the smallest scope it needs.">
      <div className={s.blk}>
        <h2>
          Keys<span className={s.sp} />
          <button type="button" className={cx(s.btn, s.pri, s.sm)} onClick={() => setCreating(true)}>
            <Plus />
            Create key
          </button>
        </h2>
        <div className={s.card}>
          <table className={s.tbl}>
            <thead>
              <tr>
                <th>Name</th>
                <th>Scope</th>
                <th className={s['hide-s']}>Created</th>
                <th className={s['hide-s']}>Last used</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {keys.length === 0 && (
                <tr>
                  <td colSpan={5} className={s.empty}>
                    No keys yet. Create one for CI or a script.
                  </td>
                </tr>
              )}
              {keys.map((k) => (
                <tr key={k.id} className={k.gone ? s.revoking : undefined}>
                  <td>
                    <b style={{ fontWeight: 500 }}>{k.n}</b>
                    <div className={s.keyline}>{k.p}</div>
                  </td>
                  <td>
                    <span className={cx(s.tag, k.s === 'Full access' && s.warn)}>{k.s}</span>
                  </td>
                  <td className={s['hide-s']} style={{ color: 'var(--faint)' }}>
                    {k.c}
                  </td>
                  <td className={s['hide-s']} style={{ color: 'var(--faint)' }}>
                    {k.u}
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    {k.confirm ? (
                      <span className={s.confirm}>
                        Scripts using it stop working.
                        <button type="button" className={cx(s.btn, s.sm, s.redfill)} onClick={() => void revoke(k.id, k.n)}>
                          Revoke
                        </button>
                        <button type="button" className={cx(s.btn, s.sm)} onClick={() => setConfirm(k.id, false)}>
                          Keep
                        </button>
                      </span>
                    ) : (
                      <button type="button" className={cx(s.btn, s.sm, s.red)} onClick={() => setConfirm(k.id, true)}>
                        Revoke
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className={s.blk}>
        <h2>Start a task with a key</h2>
        <div className={s.card}>
          <pre className="mono" style={{ margin: 0, padding: '16px 18px', fontSize: 12.5, lineHeight: 1.7, color: 'var(--soft)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
            {`curl -X POST ${location.origin}/v1/tasks \\
  -H "Authorization: Bearer $LC_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"repo": "owner/name", "branch": "main", "prompt": "Fix the flaky login test"}'`}
          </pre>
        </div>
        <p className={s.note}>
          The task runs exactly like one you start by hand, and it waits for a person to open the pull request. See the{' '}
          <Link to="/docs" style={{ textDecoration: 'underline' }}>
            API docs
          </Link>
          .
        </p>
      </div>
      {creating && <CreateKey onClose={() => setCreating(false)} />}
    </Sec>
  )
}

/** Name and scope, then the new key decodes itself into place, shown once. */
function CreateKey({ onClose }: { onClose: () => void }) {
  const store = useStore()
  const ref = useRef<HTMLDialogElement>(null)
  const [name, setName] = useState('')
  const [scope, setScope] = useState<Scope>('Start tasks')
  const [bad, setBad] = useState(false)
  const [key, setKey] = useState<string | null>(null)
  const [shown, setShown] = useState('')
  const [copied, setCopied] = useState<string | null>(null)
  const [expires, setExpires] = useState('In 90 days')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => ref.current?.showModal(), [])

  useEffect(() => {
    if (!key) return
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return setShown(key)
    let k = 0
    const t = setInterval(() => {
      k += 2
      if (k >= key.length) {
        setShown(key)
        clearInterval(t)
        return
      }
      setShown(key.slice(0, k) + Array.from({ length: key.length - k }, () => B62[(Math.random() * 62) | 0]).join(''))
    }, 16)
    return () => clearInterval(t)
  }, [key])

  // The server makes the key and keeps only its hash; this is the one time it's seen.
  const create = async () => {
    if (!name.trim()) return setBad(true)
    if (busy) return
    setBusy(true)
    setErr('')
    try {
      const r = await api<{ token: string }>('/me/tokens', {
        method: 'POST',
        body: JSON.stringify({ workspaceId: store.wsId, name: name.trim(), scopes: SCOPE_GRANTS[scope], expiresInDays: DAYS[expires] ?? 90 }),
      })
      setKey(r.token)
      void store.refetchKeys()
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not create the key')
    } finally {
      setBusy(false)
    }
  }

  return (
    <dialog ref={ref} className={s.dialog} onClose={onClose}>
      <form
        method="dialog"
        onSubmit={(e) => {
          if (!key && ((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value === 'ok') {
            e.preventDefault()
            void create()
          }
        }}
      >
        <div className={s.dh}>
          <h3>{key ? 'Copy your new key' : 'Create an API key'}</h3>
          <p>{key ? `${name.trim()} · ${scope}` : 'The key is shown once. Store it in your CI secrets or a password manager.'}</p>
        </div>
        <div className={s.db}>
          {key ? (
            <>
              <div className={s.reveal}>
                <code>{shown}</code>
                <button
                  type="button"
                  className={cx(s.btn, s.sm)}
                  onClick={() =>
                    (navigator.clipboard ? navigator.clipboard.writeText(key) : Promise.reject()).then(
                      () => setCopied('Copied'),
                      () => setCopied('Select and copy'),
                    )
                  }
                >
                  {copied ?? 'Copy'}
                </button>
              </div>
              <div className={s.warnbox}>
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" style={{ marginTop: 1 }} aria-hidden>
                  <path d="M8 2l6.5 11.5h-13z" />
                  <path d="M8 6.5v3M8 11.6v.1" />
                </svg>
                This is the only time the full key is shown. If you lose it, revoke it and create a new one.
              </div>
            </>
          ) : (
            <>
              <div className={s.fld}>
                <label htmlFor="kName">Name</label>
                <input
                  className={cx(s.inp, bad && s.bad)}
                  id="kName"
                  placeholder="For example: GitHub Actions"
                  autoComplete="off"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value)
                    setBad(false)
                  }}
                />
                {bad && <span className={s.err}>Give the key a name you'll recognise later.</span>}
              </div>
              <div className={s.radios} role="radiogroup" aria-label="Scope">
                {SCOPES.map(([v, d]) => (
                  <label key={v} className={s.radio}>
                    <input type="radio" name="sc" checked={scope === v} onChange={() => setScope(v)} />
                    <span>
                      <b>{v}</b>
                      <small>{d}</small>
                    </span>
                  </label>
                ))}
              </div>
              <div className={s.fld}>
                <label htmlFor="kExp">Expires</label>
                <select className={s.sel} id="kExp" value={expires} onChange={(e) => setExpires(e.target.value)}>
                  <option>In 30 days</option>
                  <option>In 90 days</option>
                  <option>In one year</option>
                </select>
              </div>
              {err && <span className={s.err}>{err}</span>}
            </>
          )}
        </div>
        <div className={s.df}>
          {key ? (
            <button className={cx(s.btn, s.pri)} value="done">
              I've stored it
            </button>
          ) : (
            <>
              <button className={s.btn} value="cancel">
                Cancel
              </button>
              <button className={cx(s.btn, s.pri)} value="ok" disabled={busy}>
                Create key
              </button>
            </>
          )}
        </div>
      </form>
    </dialog>
  )
}
