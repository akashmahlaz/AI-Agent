// API keys: the workspace's keys, revoking with a confirm, and creating a
// key that is shown once. Sample data; the key is made in the browser and
// never sent anywhere.
import { useEffect, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { Plus } from '../icons'
import { SCOPES, type Scope } from '../settings.data'
import s from '../settings.module.css'
import { cx, Sec, useStore, wait } from '../store'

const B62 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
const randKey = () => 'lc_live_' + Array.from(crypto.getRandomValues(new Uint8Array(36)), (b) => B62[b % 62]).join('')

export function Keys() {
  const store = useStore()
  const { keys, setKeys } = store
  const [creating, setCreating] = useState(false)

  const revoke = async (n: string) => {
    setKeys((ks) => ks.map((k) => (k.n === n ? { ...k, confirm: false, gone: true } : k)))
    await wait(700)
    setKeys((ks) => ks.filter((k) => k.n !== n))
    store.toast(`${n} revoked`)
  }
  const setConfirm = (n: string, on: boolean) => setKeys((ks) => ks.map((k) => (k.n === n ? { ...k, confirm: on } : k)))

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
                <tr key={k.n} className={k.gone ? s.revoking : undefined}>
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
                        <button type="button" className={cx(s.btn, s.sm, s.redfill)} onClick={() => void revoke(k.n)}>
                          Revoke
                        </button>
                        <button type="button" className={cx(s.btn, s.sm)} onClick={() => setConfirm(k.n, false)}>
                          Keep
                        </button>
                      </span>
                    ) : (
                      <button type="button" className={cx(s.btn, s.sm, s.red)} onClick={() => setConfirm(k.n, true)}>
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
            {`curl https://api.example.dev/v1/tasks \\
  -H "Authorization: Bearer $LC_API_KEY" \\
  -d repo=${store.workspace}/kirana-app -d branch=main \\
  -d prompt="Fix the flaky login test"`}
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

  const create = () => {
    if (!name.trim()) return setBad(true)
    const k = randKey()
    setKey(k)
    store.setKeys((ks) => [{ n: name.trim(), s: scope, p: 'lc_live_…' + k.slice(-4), c: 'Today', u: 'Never' }, ...ks])
  }

  return (
    <dialog ref={ref} className={s.dialog} onClose={onClose}>
      <form
        method="dialog"
        onSubmit={(e) => {
          if (!key && ((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value === 'ok') {
            e.preventDefault()
            create()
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
                <select className={s.sel} id="kExp" defaultValue="In 90 days">
                  <option>In 30 days</option>
                  <option>In 90 days</option>
                  <option>In one year</option>
                  <option>Never</option>
                </select>
              </div>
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
              <button className={cx(s.btn, s.pri)} value="ok">
                Create key
              </button>
            </>
          )}
        </div>
      </form>
    </dialog>
  )
}
