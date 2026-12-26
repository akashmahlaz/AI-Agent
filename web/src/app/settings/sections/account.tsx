// Account: the signed-in user's profile, preferences, sign-in methods and
// sessions. The profile shows the real user; saving keeps it on this page
// until the server has a profile endpoint.
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState, type FormEvent } from 'react'
import { connectGitHub } from '@/lib/github'
import { githubQuery } from '@/lib/queries'
import { Device, GitHub, Passkey } from '../icons'
import { AVATAR_GRADIENTS, SESSIONS, TIME_ZONES } from '../settings.data'
import s from '../settings.module.css'
import { cx, emailOk, Sec, useStore, wait } from '../store'
import { savePref } from '@/lib/prefs'

type Theme = 'light' | 'dark' | 'system'

const readTheme = (): Theme => {
  try {
    const t = localStorage.getItem('lc-theme')
    return t === 'dark' || t === 'system' ? t : 'light'
  } catch {
    return 'light'
  }
}

/** Light, dark or the system's choice, kept in localStorage "lc-theme". */
function useTheme() {
  const [theme, setTheme] = useState<Theme>(readTheme)
  // The sidebar's moon button changes the theme too; follow it.
  useEffect(() => {
    const mo = new MutationObserver(() => setTheme(readTheme()))
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    return () => mo.disconnect()
  }, [])
  useEffect(() => {
    if (theme !== 'system') return
    const mq = matchMedia('(prefers-color-scheme: dark)')
    const apply = () => document.documentElement.classList.toggle('dark', mq.matches)
    apply()
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [theme])
  const choose = (t: Theme) => {
    try {
      savePref('lc-theme', t)
    } catch {
      /* private mode: the choice lasts for this page only */
    }
    setTheme(t)
    document.documentElement.classList.toggle('dark', t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches))
  }
  return [theme, choose] as const
}

export function Account() {
  const store = useStore()
  const initial = { name: store.me, user: store.workspace, mail: store.email, grad: 0 }
  const [saved, setSaved] = useState(initial)
  const [form, setForm] = useState(initial)
  const [bad, setBad] = useState({ name: false, mail: false })
  const [mailNote, setMailNote] = useState('Verified. Task updates and invoices go here.')
  const dirty = form.name !== saved.name || form.user !== saved.user || form.mail !== saved.mail || form.grad !== saved.grad
  const [theme, setTheme] = useTheme()
  const [passkeys, setPasskeys] = useState('MacBook Pro · added Oct 12')
  const [adding, setAdding] = useState(false)
  const [sessions, setSessions] = useState(SESSIONS)
  const { data: gh } = useQuery(githubQuery)

  const save = (e: FormEvent) => {
    e.preventDefault()
    const n = form.name.trim()
    const m = form.mail.trim()
    const next = { name: !n, mail: !emailOk(m) }
    setBad(next)
    if (next.name || next.mail) return
    setMailNote(m !== saved.mail ? `We sent a confirmation link to ${m}. The old address stays active until you confirm.` : 'Verified. Task updates and invoices go here.')
    const s2 = { name: n, user: form.user.trim(), mail: m, grad: form.grad }
    setSaved(s2)
    setForm(s2)
    store.toast('Profile saved')
  }
  const reset = () => {
    setForm(saved)
    setBad({ name: false, mail: false })
  }
  const addPasskey = async () => {
    setAdding(true)
    await wait(1600)
    setPasskeys('MacBook Pro · added Oct 12 · This device · added today')
    setAdding(false)
    store.toast('Passkey added')
  }

  return (
    <Sec id="account" desc="How you appear to your team and on the pull requests the agents open for you.">
      <form className={s.card} noValidate onSubmit={save} onReset={reset}>
        <div className={s.profile}>
          <span className={cx(s.av, s.lg)} style={{ background: AVATAR_GRADIENTS[form.grad] }}>
            {(form.name.trim()[0] ?? '?').toUpperCase()}
          </span>
          <div className={s.meta}>
            <b>{form.name.trim() || 'Your name'}</b>
            <small>Owner of the {store.workspace} workspace</small>
          </div>
          <div className={s.swatches} role="group" aria-label="Avatar colour">
            {AVATAR_GRADIENTS.map((g, i) => (
              <button key={g} type="button" style={{ background: g }} aria-label={`Colour ${i + 1}`} aria-pressed={form.grad === i} onClick={() => setForm({ ...form, grad: i })} />
            ))}
          </div>
        </div>
        <div className={s.form2}>
          <div className={s.fld}>
            <label htmlFor="fName">Display name</label>
            <input className={cx(s.inp, bad.name && s.bad)} id="fName" autoComplete="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            {bad.name && <span className={s.err}>Add a display name.</span>}
          </div>
          <div className={s.fld}>
            <label htmlFor="fUser">Username</label>
            <input className={cx(s.inp, 'mono')} id="fUser" autoComplete="username" value={form.user} onChange={(e) => setForm({ ...form, user: e.target.value })} />
            <span className={s.hint}>
              Used in branch names like <span className="mono">lc/{form.user || 'you'}/…</span>
            </span>
          </div>
          <div className={cx(s.fld, s.full)}>
            <label htmlFor="fMail">Email</label>
            <input className={cx(s.inp, bad.mail && s.bad)} id="fMail" type="email" autoComplete="email" value={form.mail} onChange={(e) => setForm({ ...form, mail: e.target.value })} />
            {bad.mail && <span className={s.err}>Enter a valid email address.</span>}
            <span className={s.hint}>{mailNote}</span>
          </div>
        </div>
        <div className={s.cfoot}>
          <small>{dirty ? 'Unsaved changes' : 'All changes saved'}</small>
          <button className={s.btn} type="reset" disabled={!dirty}>
            Discard
          </button>
          <button className={cx(s.btn, s.pri)} type="submit" disabled={!dirty}>
            Save profile
          </button>
        </div>
      </form>

      <div className={s.blk}>
        <h2>Preferences</h2>
        <div className={s.card}>
          <div className={s.row}>
            <div className={s.rl}>
              <b>Theme</b>
              <small>The whole app, including diffs.</small>
            </div>
            <div className={s.rc}>
              <div className={s.seg} role="group" aria-label="Theme">
                {(['light', 'dark', 'system'] as const).map((t) => (
                  <button key={t} type="button" aria-pressed={theme === t} onClick={() => setTheme(t)}>
                    {t[0]!.toUpperCase() + t.slice(1)}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className={s.row}>
            <div className={s.rl}>
              <b>Default effort</b>
              <small>Used for new tasks. You can change it per task in the composer.</small>
            </div>
            <div className={s.rc}>
              <select className={s.sel} style={{ width: 150 }} aria-label="Default effort" defaultValue="Deep">
                <option>Auto</option>
                <option>Fast</option>
                <option>Deep</option>
              </select>
            </div>
          </div>
          <div className={s.row}>
            <div className={s.rl}>
              <b>Time zone</b>
              <small>Times in tasks, quiet hours and invoices.</small>
            </div>
            <div className={s.rc}>
              <select className={s.sel} style={{ width: 220 }} aria-label="Time zone">
                {TIME_ZONES.map((z) => (
                  <option key={z}>{z}</option>
                ))}
              </select>
            </div>
          </div>
          <div className={s.row}>
            <div className={s.rl}>
              <b>Send with Enter</b>
              <small>Shift + Enter adds a new line. Turn off to send with ⌘ + Enter.</small>
            </div>
            <div className={s.rc}>
              <input type="checkbox" className={s.sw} defaultChecked aria-label="Send with Enter" />
            </div>
          </div>
        </div>
      </div>

      <div className={s.blk}>
        <h2>Signing in</h2>
        <div className={s.card}>
          <div className={s.row}>
            <span className={s.dev}>
              <GitHub s={16} />
            </span>
            <div className={s.rl}>
              <b>GitHub</b>
              <small>
                {gh?.connected ? (
                  <>
                    Signed in as <span className="mono">@{gh.login ?? store.workspace}</span>
                  </>
                ) : (
                  'Not connected yet'
                )}
              </small>
            </div>
            <div className={s.rc}>
              {gh?.connected ? (
                <span className={cx(s.tag, s.ok)}>
                  <i />
                  Connected
                </span>
              ) : gh?.app !== false ? (
                <button type="button" className={cx(s.btn, s.sm)} onClick={() => void connectGitHub().catch((e: unknown) => store.toast(e instanceof Error ? e.message : 'Could not start the GitHub connect'))}>
                  Connect GitHub
                </button>
              ) : null}
            </div>
          </div>
          <div className={s.row}>
            <span className={s.dev}>
              <Passkey />
            </span>
            <div className={s.rl}>
              <b>Passkeys</b>
              <small>{passkeys}</small>
            </div>
            <div className={s.rc}>
              <button type="button" className={cx(s.btn, s.sm)} disabled={adding} onClick={() => void addPasskey()}>
                {adding ? (
                  <>
                    <span className={s.spin} />
                    Waiting for your device…
                  </>
                ) : (
                  'Add a passkey'
                )}
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className={s.blk}>
        <h2>
          Where you're signed in<span className={s.sp} />
          <button
            type="button"
            className={cx(s.btn, s.sm)}
            disabled={sessions.length < 2}
            onClick={() => {
              setSessions((x) => x.slice(0, 1))
              store.toast('Signed out everywhere else')
            }}
          >
            Sign out everywhere else
          </button>
        </h2>
        <div className={s.card}>
          {sessions.map((x, i) => (
            <div key={x.name} className={s.row}>
              <span className={s.dev}>
                <Device kind={x.device} />
              </span>
              <div className={s.rl}>
                <b>{x.name}</b>
                <small>{x.where}</small>
              </div>
              <div className={s.rc}>
                {x.current ? (
                  <span className={cx(s.tag, s.ok)}>
                    <i />
                    Current
                  </span>
                ) : (
                  <button
                    type="button"
                    className={cx(s.btn, s.sm)}
                    onClick={() => {
                      setSessions((all) => all.filter((_, j) => j !== i))
                      store.toast(`Signed out of ${x.name}`)
                    }}
                  >
                    Sign out
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </Sec>
  )
}
