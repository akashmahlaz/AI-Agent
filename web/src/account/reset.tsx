import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { ApiError, post, saveSession, type AuthResponse } from '@/lib/api'
import { AccountPage, AuBar } from './au-bar'
import { BackArrow, Check, Key } from './icons'
import { PasswordField } from './password-field'
import { reducedMotion } from './util'
import './forgot.css'
import './reset.css'

/**
 * Choose a new password: where the emailed reset link lands. No design
 * draws this screen; it is built in the reset page's own style (forgot.html):
 * the same box, glyph, heading, field and buttons. Saving uses the link up,
 * signs out every other device and signs in here.
 */
export function ResetPage({ token }: { token: string }) {
  const navigate = useNavigate()
  const [pw, setPw] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const pwRef = useRef<HTMLInputElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => pwRef.current?.focus(), [])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (pw.length < 12) {
      setErr(pw ? 'Use at least 12 characters.' : 'Choose a new password.')
      pwRef.current?.focus()
      return
    }
    setBusy(true)
    post<AuthResponse>('/auth/password-reset/confirm', { token, password: pw }).then(
      (auth) => {
        saveSession(auth)
        setBusy(false)
        setDone(true)
        timer.current = setTimeout(() => void navigate({ to: '/chat', replace: true }), reducedMotion() ? 300 : 1400)
      },
      (e: unknown) => {
        setBusy(false)
        setErr(e instanceof ApiError && e.message ? e.message : "We couldn't save it. Try again in a moment.")
      },
    )
  }

  return (
    <AccountPage
      bar={
        <AuBar>
          <span className="alt">
            Remembered it? <Link to="/login">Log in</Link>
          </span>
        </AuBar>
      }
    >
      <main className="pg-forgot pg-reset atmos">
        <div className="box glass">
          {!token ? (
            <section aria-labelledby="h1">
              <div className="glyph" aria-hidden="true">
                <Key />
              </div>
              <h1 className="au-h" id="h1">
                This link is incomplete.
              </h1>
              <p className="au-sub">Open the newest reset email again, or ask for a new link.</p>
              <div className="acts">
                <Link className="btn" to="/forgot">
                  Ask for a new link
                </Link>
              </div>
            </section>
          ) : done ? (
            <section className="sent" aria-labelledby="h2" tabIndex={-1}>
              <div className="glyph ok" aria-hidden="true">
                <Check size={18} stroke={2.4} />
              </div>
              <h1 className="au-h" id="h2">
                Password saved.
              </h1>
              <p className="au-sub">Every other device is signed out. Taking you back to your work…</p>
            </section>
          ) : (
            <section aria-labelledby="h1">
              <div className="glyph" aria-hidden="true">
                <Key />
              </div>
              <h1 className="au-h" id="h1">
                Choose a new password.
              </h1>
              <p className="au-sub">Use at least 12 characters. When you save it, every other device signs out.</p>
              <form noValidate onSubmit={submit}>
                <div className="field">
                  <label htmlFor="pw">New password</label>
                  <PasswordField
                    id="pw"
                    inputRef={pwRef}
                    value={pw}
                    autoComplete="new-password"
                    placeholder="At least 12 characters"
                    describedBy="pwErr"
                    invalid={!!err}
                    onChange={(v) => {
                      setPw(v)
                      if (err && v.length >= 12) setErr('')
                    }}
                  />
                  <span className={err ? 'err on' : 'err'} id="pwErr" role="alert">
                    {err}{' '}
                    {/expired|already used/i.test(err) && <Link to="/forgot">Ask for a new link</Link>}
                  </span>
                </div>
                <button className="btn submit" type="submit" disabled={busy}>
                  {busy ? (
                    <>
                      <span className="spin on-ink" />
                      Saving
                    </>
                  ) : (
                    'Save the new password'
                  )}
                </button>
              </form>
              <div className="back">
                <Link to="/login">
                  <BackArrow />
                  Back to log in
                </Link>
              </div>
            </section>
          )}
        </div>
      </main>
    </AccountPage>
  )
}
