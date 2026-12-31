import { Logo } from '@/components/logo'
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { ApiError, landing, login } from '@/lib/api'
import { NAME } from '@/lib/brand'
import { passkeyAutofill } from '@/lib/passkey'
import { AccountPage, AuBar } from './au-bar'
import { Check, Moon } from './icons'
import { clock, NIGHT, NIGHT_END, NIGHT_START, STARS, type NightEvent, type Part } from './login.data'
import { OAuthButtons, useAuthMethods } from './oauth-buttons'
import { PasswordField } from './password-field'
import { isEmail, reducedMotion, safeNext } from './util'
import './login.css'

const GITHUB_NOTES: Record<string, string> = {
  exists: 'That email already has an account here. Log in with your password, then connect GitHub from the chat.',
  error: "GitHub sign-in didn't finish. Please try again.",
}

const GOOGLE_NOTES: Record<string, string> = {
  exists: 'That email already has an account here. Log in with your password instead.',
  unverified: "Google hasn't verified that email address yet. Verify it with Google, or log in with your password.",
  error: "Google sign-in didn't finish. Please try again.",
}

interface Errors {
  email?: ReactNode
  pw?: ReactNode
}

export function LoginPage({ next, github, google }: { next?: string; github?: string; google?: string }) {
  const navigate = useNavigate()
  const methods = useAuthMethods()
  const terminal = !!next?.startsWith('/cli?')
  const social = !!methods && (methods.github || methods.google)
  const [email, setEmail] = useState('')
  const [pw, setPw] = useState('')
  const [errs, setErrs] = useState<Errors>({})
  const [busy, setBusy] = useState(false)
  // Once signed in (or off to GitHub), the night jumps to morning.
  const [entering, setEntering] = useState(false)
  const emailRef = useRef<HTMLInputElement>(null)
  const pwRef = useRef<HTMLInputElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const enter = async () => {
    const began = Date.now()
    const href = await landing(safeNext(next))
    timer.current = setTimeout(() => void navigate({ href, replace: true }), Math.max(0, (reducedMotion() ? 200 : 1000) - (Date.now() - began)))
  }
  // This device's passkeys show in the email field's suggestions; picking
  // one signs in with no password.
  useEffect(() => {
    const ac = new AbortController()
    passkeyAutofill(ac.signal)
      .then((auth) => {
        if (!auth || ac.signal.aborted) return
        setEntering(true)
        void enter()
      })
      .catch((err: unknown) => {
        if (!ac.signal.aborted) setErrs({ email: err instanceof Error && err.message ? err.message : 'That passkey didn’t work. Sign in with your password.' })
      })
    return () => ac.abort()
  }, [navigate, next]) // eslint-disable-line react-hooks/exhaustive-deps
  const note = (github ? GITHUB_NOTES[github] : undefined) ?? (google ? GOOGLE_NOTES[google] : undefined)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const v = email.trim()
    const nextErrs: Errors = {}
    if (!v) nextErrs.email = 'Enter the email you signed up with.'
    else if (!isEmail(v)) nextErrs.email = 'That email looks incomplete. Check the part after the @.'
    if (!pw) nextErrs.pw = 'Enter your password.'
    else if (pw.length < 12)
      nextErrs.pw = (
        <>
          That password is shorter than any we accept. Check it, or <Link to="/forgot">reset it</Link>.
        </>
      )
    setErrs(nextErrs)
    if (nextErrs.email) return emailRef.current?.focus()
    if (nextErrs.pw) return pwRef.current?.focus()

    setBusy(true)
    try {
      await login(v, pw)
    } catch (err) {
      setBusy(false)
      setErrs({
        pw:
          err instanceof ApiError && err.status === 401 ? (
            <>
              That email and password don't match. Check them, or <Link to="/forgot">reset your password</Link>.
            </>
          ) : err instanceof Error && err.message ? (
            err.message.charAt(0).toUpperCase() + err.message.slice(1)
          ) : (
            'Something went wrong. Try again.'
          ),
      })
      pwRef.current?.focus()
      return
    }
    setEntering(true)
    void enter()
  }

  return (
    <AccountPage
      bar={
        <AuBar>
          <span className="alt">
            New here? <Link to="/signup">Create an account</Link>
          </span>
        </AuBar>
      }
    >
      <main className="au-split pg-login">
        <section className="au-form" aria-labelledby="h">
          <div className="in">
            <h1 className="au-h" id="h">
              {terminal ? 'Log in for your terminal.' : 'Welcome back.'}
            </h1>
            <p className="au-sub">
              {terminal ? "Then love goes on by itself, with your plan's models." : "Your tasks kept working while you were away. Log in to see what's ready."}
            </p>
            {note && (
              <p className="au-note" role="alert">
                {note}
              </p>
            )}

            {social && <OAuthButtons methods={methods} onOpen={() => setEntering(true)} />}

            <form noValidate onSubmit={submit} className={social ? undefined : 'solo'}>
              <div className="field">
                <label htmlFor="email">Email</label>
                <input
                  ref={emailRef}
                  className="input"
                  id="email"
                  type="email"
                  autoComplete="username webauthn"
                  placeholder="you@company.com"
                  aria-describedby="emailErr"
                  aria-invalid={errs.email ? true : undefined}
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value)
                    if (errs.email && isEmail(e.target.value.trim())) setErrs((x) => ({ ...x, email: undefined }))
                  }}
                />
                <span className={errs.email ? 'err on' : 'err'} id="emailErr" role="alert">
                  {errs.email}
                </span>
              </div>
              <div className="field">
                <div className="row">
                  <label htmlFor="pw">Password</label>
                  <Link to="/forgot">Forgot password?</Link>
                </div>
                <PasswordField
                  id="pw"
                  inputRef={pwRef}
                  value={pw}
                  onChange={(v) => {
                    setPw(v)
                    if (errs.pw && v.length >= 12) setErrs((x) => ({ ...x, pw: undefined }))
                  }}
                  autoComplete="current-password"
                  describedBy="pwErr"
                  invalid={!!errs.pw}
                />
                <span className={errs.pw ? 'err on' : 'err'} id="pwErr" role="alert">
                  {errs.pw}
                </span>
              </div>
              <button className="btn submit" type="submit" disabled={busy}>
                {busy ? (
                  <>
                    <span className="spin on-ink" />
                    Logging in
                  </>
                ) : (
                  'Log in'
                )}
              </button>
            </form>
            <p className="small">
              New to {NAME}? <Link to="/signup">Create an account</Link>
            </p>
          </div>
        </section>

        <Overnight entering={entering} />
      </main>
    </AccountPage>
  )
}

/**
 * The night replays: the clock runs from 11:42 PM to 8:12 AM, events land at
 * their time and the sky turns to sunrise. `entering` jumps to the end.
 */
function Overnight({ entering }: { entering: boolean }) {
  const [minute, setMinute] = useState(NIGHT_START)
  const [morning, setMorning] = useState(false)
  const [done, setDone] = useState(false)
  useEffect(() => {
    if (reducedMotion()) {
      setDone(true)
      return
    }
    const sky = setTimeout(() => setMorning(true), 300)
    const t0 = performance.now() + 300
    const dur = 5200
    let raf = 0
    const tick = (now: number) => {
      const k = Math.max(0, Math.min(1, (now - t0) / dur))
      setMinute(Math.round(NIGHT_START + (NIGHT_END - NIGHT_START) * (1 - Math.pow(1 - k, 1.6))))
      if (k < 1) raf = requestAnimationFrame(tick)
      else setDone(true)
    }
    raf = requestAnimationFrame(tick)
    return () => {
      clearTimeout(sky)
      cancelAnimationFrame(raf)
    }
  }, [])
  const end = done || entering
  const shown = end ? NIGHT_END : minute
  return (
    <section className={morning || end ? 'au-art morning' : 'au-art'} aria-label="What your team did overnight">
      <div className="day" aria-hidden="true" />
      <div className="sun" aria-hidden="true" />
      <div className="stars" aria-hidden="true">
        {STARS.map((s, i) => (
          <i key={i} style={{ left: `${s.left}%`, top: `${s.top}%`, opacity: s.opacity }} />
        ))}
      </div>
      <div className="night">
        <div className="cap">
          <span>While you were away</span>
          <span className="clock" aria-hidden="true">
            <i />
            <span>{clock(shown)}</span>
          </span>
        </div>
        <div className="card">
          <div className="ch">
            <span className="mark" aria-hidden="true" />
            <b>Overnight</b>
            <small>3 tasks ran in the cloud</small>
          </div>
          <ol className="tl">
            {NIGHT.map((ev) => (
              <li key={ev.at} className={shown >= ev.at ? 'on' : undefined}>
                <time>{ev.time}</time>
                <EventIcon icon={ev.icon} />
                <p>
                  <Parts parts={ev.text} />
                </p>
              </li>
            ))}
          </ol>
          <div className={end ? 'cf on' : 'cf'}>
            <span className="tag">2 ready for review</span>
            <span className="tag">1 needs you</span>
            <span className="go">{entering ? 'Opening your workspace…' : 'Log in to open'}</span>
          </div>
        </div>
        <p className="note">Every task keeps going when your laptop is closed.</p>
      </div>
    </section>
  )
}

const ICON_CLASS: Record<NightEvent['icon'], string> = { moon: 'ic', done: 'ic tg', work: 'ic', ask: 'ic tp' }

function EventIcon({ icon }: { icon: NightEvent['icon'] }) {
  return (
    <span className={ICON_CLASS[icon]}>
      {icon === 'moon' ? <Moon /> : icon === 'done' ? <Check size={12} stroke={2.2} /> : icon === 'ask' ? '?' : <Logo size={18} />}
    </span>
  )
}

function Parts({ parts }: { parts: Part[] }) {
  return (
    <>
      {parts.map((p, i) =>
        typeof p === 'string' ? (
          p
        ) : 'b' in p ? (
          <b key={i}>{p.b}</b>
        ) : 'add' in p ? (
          <span key={i} className="n a">
            {p.add}
          </span>
        ) : (
          <span key={i} className="n d">
            {p.del}
          </span>
        ),
      )}
    </>
  )
}
