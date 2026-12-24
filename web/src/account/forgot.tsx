import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from '@tanstack/react-router'
import { AccountPage, AuBar } from './au-bar'
import { BackArrow, Check, Key } from './icons'
import { useCountdown, useToast } from './toast'
import { isEmail, reducedMotion } from './util'
import './forgot.css'

/**
 * Reset your password. The server has no reset email yet, so this screen
 * sends nothing: it checks the email in the page and shows the designed
 * "check your inbox" state. Wire the request here when the server has it.
 */
export function ForgotPage() {
  const [email, setEmail] = useState(() => {
    try {
      return sessionStorage.getItem('lc-email') ?? ''
    } catch {
      return ''
    }
  })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [toast, showToast] = useToast()
  const emailRef = useRef<HTMLInputElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const v = email.trim()
    if (!isEmail(v)) {
      setErr(v ? 'That email looks incomplete. Check the part after the @.' : 'Enter your email.')
      emailRef.current?.focus()
      return
    }
    setBusy(true)
    timer.current = setTimeout(
      () => {
        setBusy(false)
        setSentTo(v)
      },
      reducedMotion() ? 0 : 700,
    )
  }

  const again = () => {
    setSentTo(null)
    // The ask section renders again on the next frame; then select the email.
    requestAnimationFrame(() => {
      emailRef.current?.select()
      emailRef.current?.focus()
    })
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
      <main className="pg-forgot atmos">
        <div className="box glass">
          {sentTo === null ? (
            <section aria-labelledby="h1">
              <div className="glyph" aria-hidden="true">
                <Key />
              </div>
              <h1 className="au-h" id="h1">
                Reset your password.
              </h1>
              <p className="au-sub">It happens. Enter the email you signed up with and we'll send a link to set a new one.</p>
              <form noValidate onSubmit={submit}>
                <div className="field">
                  <label htmlFor="email">Email</label>
                  <input
                    ref={emailRef}
                    className="input"
                    id="email"
                    type="email"
                    autoComplete="email"
                    placeholder="you@company.com"
                    aria-describedby="emailErr"
                    aria-invalid={err ? true : undefined}
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value)
                      if (err && isEmail(e.target.value.trim())) setErr('')
                    }}
                  />
                  <span className={err ? 'err on' : 'err'} id="emailErr" role="alert">
                    {err}
                  </span>
                </div>
                <button className="btn submit" type="submit" disabled={busy}>
                  {busy ? (
                    <>
                      <span className="spin on-ink" />
                      Sending
                    </>
                  ) : (
                    'Send reset link'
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
          ) : (
            <Sent to={sentTo} onAgain={again} onResend={() => showToast('A new link is on its way')} />
          )}
        </div>
      </main>
      {toast}
    </AccountPage>
  )
}

const RUNNING = ['Add UPI payments at checkout', 'Upgrade to React 19']

/** The calm "check your inbox" state, with the letter going into its envelope. */
function Sent({ to, onAgain, onResend }: { to: string; onAgain: () => void; onResend: () => void }) {
  const ref = useRef<HTMLElement>(null)
  const [left, restart] = useCountdown(30)
  const [run, setRun] = useState(0)
  const stage = useEnvelope(run)
  useEffect(() => ref.current?.focus(), [])
  return (
    <section ref={ref} className="sent" aria-labelledby="h2" tabIndex={-1}>
      <div className={['env', stage >= 1 && 'in', stage >= 2 && 'shut', stage >= 3 && 'done'].filter(Boolean).join(' ')} aria-hidden="true">
        <div className="bk" />
        <div className="lt">
          <i />
          <i />
          <i />
          <i />
        </div>
        <div className="fr" />
        <div className="fl" />
        <span className="ok">
          <Check size={14} stroke={2.4} />
        </span>
      </div>
      <h1 className="au-h" id="h2">
        Check your inbox.
      </h1>
      <p className="au-sub">
        If there's an account for <b>{to}</b>, a reset link is on its way. It works once, for the next 30 minutes.
      </p>
      <div className="calm">
        <p>Nothing stops while you reset. Your team keeps working.</p>
        <ul>
          {RUNNING.map((t, i) => (
            <li key={t}>
              <span className="spin" style={i ? { animationDelay: '-.4s' } : undefined} aria-hidden="true" />
              {t}
              <small>running</small>
            </li>
          ))}
        </ul>
      </div>
      <div className="acts">
        <Link className="btn" to="/login">
          Back to log in
        </Link>
        <button
          className="btn ghost"
          type="button"
          disabled={left > 0}
          onClick={() => {
            setRun((r) => r + 1)
            restart()
            onResend()
          }}
        >
          {left > 0 ? `Resend in 0:${String(left).padStart(2, '0')}` : 'Resend the link'}
        </button>
      </div>
      <p className="tiny">
        Nothing after a few minutes? Check spam, or{' '}
        <button type="button" onClick={onAgain}>
          use a different email
        </button>
        .
      </p>
    </section>
  )
}

/** 0 open, 1 letter in, 2 flap shut, 3 done (tick and bob). Replays when `run` changes. */
function useEnvelope(run: number) {
  const [stage, setStage] = useState(0)
  useEffect(() => {
    if (reducedMotion()) {
      setStage(3)
      return
    }
    setStage(0)
    const ts = [setTimeout(() => setStage(1), 250), setTimeout(() => setStage(2), 1050), setTimeout(() => setStage(3), 1500)]
    return () => ts.forEach(clearTimeout)
  }, [run])
  return stage
}
