import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { ApiError, signup } from '@/lib/api'
import { AccountPage, AuBar } from './au-bar'
import { Check, GitHubIcon, SendArrow } from './icons'
import { OAuthButtons, useAuthMethods } from './oauth-buttons'
import { PasswordField } from './password-field'
import { TEAM } from './team'
import { easyPassword, isEmail } from './util'
import './signup.css'

/** The first word of the email's local part, as a name: "akash.s@x.com" gives "Akash". */
function firstName(email: string) {
  const local = (email.split('@')[0] ?? '').split(/[.+_-]/)[0]?.replace(/[^a-z0-9]/gi, '').slice(0, 18) ?? ''
  return local ? local.charAt(0).toUpperCase() + local.slice(1).toLowerCase() : ''
}

/** Every 3 characters of the password brings one more agent in. */
const joinedFor = (length: number) => Math.min(4, Math.floor(length / 3))

function meterText(length: number) {
  const now = joinedFor(length)
  if (now === 4) return 'The whole team is in.'
  if (now === 0) return `${3 - length} more for the ${TEAM[0]!.name}.`
  const names = TEAM.slice(0, now).map((a) => a.name)
  return `${names.join(', ')} ${now > 1 ? 'are' : 'is'} in. ${Math.max(0, 12 - length)} more for the rest.`
}

/** Rows that just joined get a short highlight. */
function useFlash(now: number) {
  const [flash, setFlash] = useState<ReadonlySet<number>>(new Set())
  const prev = useRef(now)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  useEffect(() => {
    const from = prev.current
    prev.current = now
    if (now <= from) return
    const joined = Array.from({ length: now - from }, (_, k) => from + k)
    setFlash((f) => new Set([...f, ...joined]))
    timers.current.push(
      setTimeout(() => setFlash((f) => new Set([...f].filter((i) => !joined.includes(i)))), 900),
    )
  }, [now])
  useEffect(() => () => timers.current.forEach(clearTimeout), [])
  return flash
}

interface Errors {
  email?: ReactNode
  pw?: ReactNode
}

export function SignupPage() {
  const navigate = useNavigate()
  const methods = useAuthMethods()
  const social = !!methods && (methods.github || methods.google)
  const [email, setEmail] = useState('')
  const [pw, setPw] = useState('')
  const [errs, setErrs] = useState<Errors>({})
  const [busy, setBusy] = useState(false)
  const emailRef = useRef<HTMLInputElement>(null)
  const pwRef = useRef<HTMLInputElement>(null)

  const now = joinedFor(pw.length)
  const ready = now === 4
  const flash = useFlash(now)
  const name = firstName(email)

  const onEmail = (v: string) => {
    setEmail(v)
    if (errs.email && isEmail(v.trim())) setErrs((e) => ({ ...e, email: undefined }))
  }
  const onPw = (v: string) => {
    setPw(v)
    if (errs.pw && v.length >= 12) setErrs((e) => ({ ...e, pw: undefined }))
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const v = email.trim()
    const next: Errors = {}
    if (!v) next.email = 'Enter your email.'
    else if (!isEmail(v)) next.email = 'That email looks incomplete. Check the part after the @.'
    const local = v.split('@')[0] ?? ''
    if (pw.length < 12) next.pw = `Use at least 12 characters. You have ${pw.length}.`
    else if (easyPassword(pw)) next.pw = 'That one is easy to guess. A short sentence works well.'
    else if (v && local.length > 3 && pw.toLowerCase().includes(local.toLowerCase())) next.pw = 'Leave your email out of your password.'
    setErrs(next)
    if (next.email) return emailRef.current?.focus()
    if (next.pw) return pwRef.current?.focus()

    setBusy(true)
    try {
      sessionStorage.setItem('lc-email', v)
    } catch {
      /* storage off: the reset screen just starts empty */
    }
    try {
      await signup(firstName(v), v, pw)
      // The server mailed a 6-digit code; it's entered on the next screen.
      await navigate({ to: '/verify', replace: true })
    } catch (err) {
      setBusy(false)
      if (err instanceof ApiError && err.status === 409) {
        setErrs({
          email: (
            <>
              There's already an account for that email. <Link to="/login">Log in</Link> instead.
            </>
          ),
        })
        emailRef.current?.focus()
      } else {
        const msg = err instanceof Error && err.message ? err.message : 'Something went wrong. Try again.'
        setErrs({ pw: msg.charAt(0).toUpperCase() + msg.slice(1) })
      }
    }
  }

  return (
    <AccountPage
      bar={
        <AuBar>
          <span className="alt">
            Have an account? <Link to="/login">Log in</Link>
          </span>
        </AuBar>
      }
    >
      <main className="au-split pg-signup">
        <section className="au-form" aria-labelledby="h">
          <div className="in">
            <h1 className="au-h" id="h">
              Meet your team.
            </h1>
            <p className="au-sub">
              Create your account and four agents are ready for the first task: one plans it, one writes it, one breaks it, one reads every line.
            </p>

            {social && <OAuthButtons methods={methods} />}

            <form noValidate onSubmit={submit} className={social ? undefined : 'solo'}>
              <div className="field">
                <label htmlFor="email">Work email</label>
                <input
                  ref={emailRef}
                  className="input"
                  id="email"
                  type="email"
                  autoComplete="email"
                  placeholder="you@company.com"
                  aria-describedby="emailErr"
                  aria-invalid={errs.email ? true : undefined}
                  value={email}
                  onChange={(e) => onEmail(e.target.value)}
                />
                <span className={errs.email ? 'err on' : 'err'} id="emailErr" role="alert">
                  {errs.email}
                </span>
              </div>
              <div className="field">
                <label htmlFor="pw">Password</label>
                <PasswordField
                  id="pw"
                  inputRef={pwRef}
                  value={pw}
                  onChange={onPw}
                  autoComplete="new-password"
                  placeholder="At least 12 characters"
                  describedBy="mtxt pwErr"
                  invalid={!!errs.pw}
                />
                <div className="meter" aria-hidden="true">
                  {TEAM.map((a, i) => (
                    <i key={a.name} className={i < now ? 'on' : undefined} />
                  ))}
                </div>
                <div className="mtxt" id="mtxt" aria-live="polite">
                  <span>{pw.length === 0 ? 'Every 3 characters brings in one more agent.' : meterText(pw.length)}</span>
                  <span>{Math.min(pw.length, 99)} / 12</span>
                </div>
                <span className={errs.pw ? 'err on' : 'err'} id="pwErr" role="alert">
                  {errs.pw}
                </span>
              </div>
              <button className="btn submit" type="submit" disabled={busy}>
                {busy ? (
                  <>
                    <span className="spin on-ink" />
                    Creating your account
                  </>
                ) : (
                  'Create account'
                )}
              </button>
            </form>
            <p className="small">
              By creating an account you agree to the <Link to="/terms">Terms</Link> and the <Link to="/privacy">Privacy Policy</Link>.
            </p>
          </div>
        </section>

        <section className="au-art" aria-label="Your workspace, getting ready">
          <div className="ws">
            <div className={ready ? 'cap done' : 'cap'}>
              <span className="spin" aria-hidden="true" />
              <span>{ready ? 'Your team is ready' : 'Getting your workspace ready'}</span>
            </div>
            <div className={ready ? 'win ready' : 'win'}>
              <div className="wt">
                <span className="mark" aria-hidden="true" />
                <b>{name ? `${name}'s workspace` : 'Your workspace'}</b>
                <span className="tag">Private</span>
              </div>
              <ul className="crew">
                {TEAM.map((a, i) => {
                  const on = i < now
                  return (
                    <li key={a.name} className={[on && 'in', flash.has(i) && 'flash'].filter(Boolean).join(' ') || undefined}>
                      <span className="av">{a.letter}</span>
                      <span>
                        <b>{a.name}</b>
                        <small>{a.role}</small>
                      </span>
                      <span className="st">
                        <i />
                        <span>{on ? 'ready' : 'waiting'}</span>
                      </span>
                    </li>
                  )
                })}
              </ul>
              <div className="cmp">
                <p className={busy ? 'live' : undefined}>{busy ? `Setting up the workspace for ${email.trim()}.` : "Your first task goes here, once you're in."}</p>
                <div className="chips">
                  <span className="chip dash">
                    <GitHubIcon size={13} />
                    Repository
                  </span>
                  <span className="chip opt">Auto</span>
                  <span className="snd" aria-hidden="true">
                    <SendArrow />
                  </span>
                </div>
              </div>
            </div>
            <div className="promise">
              {PROMISES.map((p) => (
                <div key={p}>
                  <Check />
                  {p}
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>
    </AccountPage>
  )
}

const PROMISES = [
  'Every task runs in its own private cloud workspace.',
  'Nothing reaches your repository until you open the pull request.',
  'Work keeps going when your laptop is closed.',
]
