// Account: the signed-in user's profile (PATCH /auth/me), preferences
// (PUT /preferences), sign-in methods and sessions (/auth/sessions).
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState, type FormEvent } from 'react'
import { api, ApiError, getUser, saveSession, getToken } from '@/lib/api'
import { connectGitHub } from '@/lib/github'
import { githubQuery } from '@/lib/queries'
import { Device, GitHub, Passkey } from '../icons'
import { AVATAR_GRADIENTS, SESSIONS, TIME_ZONES, type SignedIn } from '../settings.data'
import s from '../settings.module.css'
import { cx, emailOk, Sec, useStore } from '../store'
import { savePref } from '@/lib/prefs'
import { addPasskey as makePasskey, type Passkey as PasskeyRow } from '@/lib/passkey'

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

/** The five avatar colours, by the names the server keeps (PATCH /auth/me avatarColor). */
const AVATAR_NAMES = ['sunrise', 'rose', 'violet', 'sky', 'mint'] as const

type Me = { display_name?: string | null; email?: string; username?: string | null; avatarColor?: string | null; joinedAt?: string; email_verified?: boolean }
type Prefs = { defaultEffort: 'auto' | 'fast' | 'deep'; timeZone: string | null; sendWithEnter: boolean }
type Session = { id: string; device: string; ip: string | null; lastSeenAt: string; current: boolean }

const ROLE_TITLE = { owner: 'Owner', admin: 'Admin', member: 'Member', viewer: 'Viewer' } as const
const EFFORT_LABEL = { auto: 'Auto', fast: 'Fast', deep: 'Deep' } as const
/** The composer's level for each effort (it shows them as Fast, Auto and Deep too). */
const EFFORT_LEVEL = { auto: 'auto', fast: 'none', deep: 'high' } as const
const zoneOf = (label: string) => label.split(' ')[0]!
const browserZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone
  } catch {
    return 'UTC'
  }
}

/** "Chrome on Mac" from the server, as the design's rows. */
function sessionRow(x: Session): SignedIn & { id: string } {
  const d = x.device.toLowerCase()
  const device = /iphone|ipad|android|mobile/.test(d) ? 'phone' : /windows/.test(d) ? 'win' : 'mac'
  const mins = (Date.now() - Date.parse(x.lastSeenAt)) / 60000
  const seen = mins < 2 ? 'active now' : mins < 60 ? `${Math.round(mins)} minutes ago` : mins < 1440 ? `${Math.round(mins / 60)} hours ago` : `${Math.round(mins / 1440)} days ago`
  const [browser, , os] = x.device.split(' ')
  return { id: x.id, device, name: os ? `${os} · ${browser}` : x.device, where: [x.ip, x.current ? 'this device' : seen].filter(Boolean).join(' · '), current: x.current }
}

export function Account() {
  const store = useStore()
  const qc = useQueryClient()
  const meQ = useQuery({ queryKey: ['me'], queryFn: () => api<Me>('/auth/me') })
  const me = meQ.data
  const initial = { name: store.me, user: store.workspace, mail: store.email, grad: 0 }
  const [saved, setSaved] = useState(initial)
  const [form, setForm] = useState(initial)
  // The profile as the server has it, once it answers.
  const [loaded, setLoaded] = useState(false)
  if (me && !loaded) {
    const real = { name: me.display_name || store.me, user: me.username || store.workspace, mail: me.email ?? store.email, grad: Math.max(0, AVATAR_NAMES.indexOf((me.avatarColor ?? 'sunrise') as (typeof AVATAR_NAMES)[number])) }
    setLoaded(true)
    setSaved(real)
    setForm(real)
  }
  const [bad, setBad] = useState({ name: false, mail: false })
  const [userErr, setUserErr] = useState('')
  const [saving, setSaving] = useState(false)
  const [mailNote, setMailNote] = useState('Verified. Task updates and invoices go here.')
  const dirty = form.name !== saved.name || form.user !== saved.user || form.mail !== saved.mail || form.grad !== saved.grad
  const [theme, setTheme] = useTheme()
  const { data: gh } = useQuery(githubQuery)
  const prefsQ = useQuery({ queryKey: ['preferences'], queryFn: () => api<Prefs>('/preferences') })
  const prefs = prefsQ.data
  const sessionsQ = useQuery({ queryKey: ['auth-sessions'], queryFn: () => api<{ sessions: Session[] }>('/auth/sessions') })
  const sessions = sessionsQ.data ? sessionsQ.data.sessions.map(sessionRow) : import.meta.env.DEV ? SESSIONS.map((x, i) => ({ ...x, id: String(i) })) : []

  const setPref = async (patch: Partial<Prefs>, label: string) => {
    qc.setQueryData(['preferences'], (old: Prefs | undefined) => (old ? { ...old, ...patch } : old))
    try {
      const next = await api<Prefs>('/preferences', { method: 'PUT', body: JSON.stringify(patch) })
      qc.setQueryData(['preferences'], next)
      // The composer reads these in this browser.
      if (patch.defaultEffort) savePref('lc-effort', EFFORT_LEVEL[patch.defaultEffort])
      if (patch.sendWithEnter !== undefined) savePref('lc-send-enter', patch.sendWithEnter ? '1' : '0')
      store.toast(label)
    } catch (e) {
      void qc.invalidateQueries({ queryKey: ['preferences'] })
      store.toast(e instanceof Error ? e.message : 'Could not save that')
    }
  }

  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (saving) return
    const n = form.name.trim()
    const m = form.mail.trim()
    const next = { name: !n, mail: !emailOk(m) }
    setBad(next)
    setUserErr('')
    if (next.name || next.mail) return
    const u = form.user.trim().toLowerCase()
    const body: Record<string, string> = {}
    if (n !== saved.name) body.displayName = n
    if (u !== saved.user) body.username = u
    if (form.grad !== saved.grad) body.avatarColor = AVATAR_NAMES[form.grad]!
    if (m !== saved.mail) body.email = m
    setSaving(true)
    try {
      const r = await api<{ pendingEmail?: string | null }>('/auth/me', { method: 'PATCH', body: JSON.stringify(body) })
      setMailNote(r.pendingEmail ? `We sent a confirmation link to ${r.pendingEmail}. The old address stays active until you confirm.` : 'Verified. Task updates and invoices go here.')
      // The email changes only once confirmed; the rest is saved now.
      const s2 = { name: n, user: u, mail: r.pendingEmail ? saved.mail : m, grad: form.grad }
      setSaved(s2)
      setForm(s2)
      const tok = getToken()
      const user = getUser()
      if (tok && user) saveSession({ access_token: tok, expires_at: Number(localStorage.getItem('operon_access_token_expires_at') ?? 0), user: { ...user, name: n, display_name: n } })
      void qc.invalidateQueries({ queryKey: ['me'] })
      store.toast('Profile saved')
    } catch (err) {
      const field = err instanceof ApiError ? err.detail?.field : undefined
      const msg = err instanceof Error ? err.message : 'Could not save the profile'
      if (field === 'name') setBad((b) => ({ ...b, name: true }))
      else if (field === 'email') setBad((b) => ({ ...b, mail: true }))
      else if (field === 'username') setUserErr(msg)
      store.toast(msg)
    } finally {
      setSaving(false)
    }
  }
  const reset = () => {
    setForm(saved)
    setBad({ name: false, mail: false })
    setUserErr('')
  }
  // Passkeys on the account (GET /auth/passkeys); adding one asks this
  // device to make it, then the server keeps its public key.
  const passkeysQ = useQuery({ queryKey: ['passkeys'], queryFn: () => api<{ passkeys: PasskeyRow[] }>('/auth/passkeys') })
  const added = (iso: string) => {
    const d = new Date(iso)
    return d.toDateString() === new Date().toDateString() ? 'added today' : `added ${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`
  }
  const passkeys = passkeysQ.data?.passkeys.length ? passkeysQ.data.passkeys.map((k) => `${k.name} · ${added(k.createdAt)}`).join(' · ') : 'None yet'
  const [adding, setAdding] = useState(false)
  const addPasskey = async () => {
    setAdding(true)
    try {
      await makePasskey()
      await qc.invalidateQueries({ queryKey: ['passkeys'] })
      store.toast('Passkey added')
    } catch (e) {
      const cancelled = e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'AbortError')
      store.toast(cancelled ? 'No passkey was added' : e instanceof DOMException && e.name === 'InvalidStateError' ? 'This device already has a passkey here' : e instanceof Error ? e.message : 'Could not add the passkey')
    } finally {
      setAdding(false)
    }
  }
  const signOut = async (x: SignedIn & { id: string }) => {
    try {
      await api(`/auth/sessions/${x.id}`, { method: 'DELETE' })
      store.toast(`Signed out of ${x.name}`)
    } catch (e) {
      store.toast(e instanceof Error ? e.message : 'Could not sign that session out')
    }
    void qc.invalidateQueries({ queryKey: ['auth-sessions'] })
  }
  const signOutOthers = async () => {
    try {
      await api('/auth/sessions/revoke-all', { method: 'POST', body: JSON.stringify({ keepCurrent: true }) })
      store.toast('Signed out everywhere else')
    } catch (e) {
      store.toast(e instanceof Error ? e.message : 'Could not sign the other sessions out')
    }
    void qc.invalidateQueries({ queryKey: ['auth-sessions'] })
  }
  const joined = me?.joinedAt ? new Date(me.joinedAt).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : null
  const zones = prefs?.timeZone && !TIME_ZONES.some((z) => zoneOf(z) === prefs.timeZone) ? [prefs.timeZone, ...TIME_ZONES] : TIME_ZONES.some((z) => zoneOf(z) === browserZone()) ? TIME_ZONES : [browserZone(), ...TIME_ZONES]

  return (
    <Sec id="account" desc="How you appear to your team and on the pull requests the agents open for you.">
      <form className={s.card} noValidate onSubmit={save} onReset={reset}>
        <div className={s.profile}>
          <span className={cx(s.av, s.lg)} style={{ background: AVATAR_GRADIENTS[form.grad] }}>
            {(form.name.trim()[0] ?? '?').toUpperCase()}
          </span>
          <div className={s.meta}>
            <b>{form.name.trim() || 'Your name'}</b>
            <small>
              {store.current ? ROLE_TITLE[store.current.role] : 'Owner'} of the {store.current?.name ?? store.workspace} workspace{joined ? ` · joined ${joined}` : ''}
            </small>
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
            <input className={cx(s.inp, 'mono', userErr && s.bad)} id="fUser" autoComplete="username" value={form.user} onChange={(e) => setForm({ ...form, user: e.target.value })} />
            {userErr && <span className={s.err}>{userErr}</span>}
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
          <button className={cx(s.btn, s.pri)} type="submit" disabled={!dirty || saving}>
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
              <select
                className={s.sel}
                style={{ width: 150 }}
                aria-label="Default effort"
                value={EFFORT_LABEL[prefs?.defaultEffort ?? 'auto']}
                onChange={(e) => void setPref({ defaultEffort: e.target.value.toLowerCase() as Prefs['defaultEffort'] }, `New tasks use ${e.target.value}`)}
              >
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
              <select
                className={s.sel}
                style={{ width: 220 }}
                aria-label="Time zone"
                value={prefs?.timeZone ?? browserZone()}
                onChange={(e) => void setPref({ timeZone: e.target.value }, 'Time zone saved')}
              >
                {zones.map((z) => (
                  <option key={z} value={zoneOf(z)}>
                    {z}
                  </option>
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
              <input
                type="checkbox"
                className={s.sw}
                checked={prefs?.sendWithEnter ?? true}
                onChange={(e) => void setPref({ sendWithEnter: e.target.checked }, e.target.checked ? 'Enter sends' : '⌘ + Enter sends')}
                aria-label="Send with Enter"
              />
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
            onClick={() => void signOutOthers()}
          >
            Sign out everywhere else
          </button>
        </h2>
        <div className={s.card}>
          {sessions.map((x) => (
            <div key={x.id} className={s.row}>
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
                    onClick={() => void signOut(x)}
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
