import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { firstPage, peekNext, terminalWaits } from '@/lib/next'
import { AccountPage, AuBar } from './au-bar'
import { CodeBoxes } from './code-boxes'
import { useCountdown, useToast } from './toast'
import { reducedMotion } from './util'
import { api, ApiError, getToken, post, signOut } from '@/lib/api'
import './verify.css'

/**
 * Check your email. Sign-up mails a 6-digit code (10 minutes, five tries);
 * the server checks it here and marks the email verified, then setup
 * begins. Only the new account reaches this screen: signed out goes to log
 * in, already verified goes on to setup.
 */
export function VerifyPage() {
  const navigate = useNavigate()
  const [who, setWho] = useState(() => {
    try {
      return sessionStorage.getItem('lc-email') ?? ''
    } catch {
      return ''
    }
  })
  useEffect(() => {
    if (!getToken()) {
      void navigate({ to: '/login', replace: true })
      return
    }
    api<{ email: string; email_verified?: boolean }>('/auth/me').then(
      (me) => {
        if (me.email_verified) void navigate({ href: firstPage(), replace: true })
        else setWho(me.email)
      },
      () => {},
    )
  }, [navigate])
  const [msg, setMsg] = useState<{ text: string; bad?: boolean }>({ text: '' })
  const [state, setState] = useState<'bad' | 'ok' | undefined>()
  const [reset, setReset] = useState(0)
  const busy = useRef(false)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  useEffect(() => () => timers.current.forEach(clearTimeout), [])
  const later = (fn: () => void, ms: number) => timers.current.push(setTimeout(fn, ms))
  const [left, restart] = useCountdown(30)
  const [toast, showToast] = useToast(2800)

  const onMessage = useCallback((text: string, bad?: boolean) => setMsg({ text, bad }), [])

  const verify = (code: string) => {
    if (busy.current) return
    busy.current = true
    setMsg({ text: 'Checking…' })
    const reduce = reducedMotion()
    const started = Date.now()
    const after = (fn: () => void) => later(fn, reduce ? 0 : Math.max(0, 450 - (Date.now() - started)))
    post<{ verified: boolean }>('/auth/verify-email', { code }).then(
      () =>
        after(() => {
          setState('ok')
          setMsg({ text: terminalWaits() ? 'Going back to your terminal…' : 'Setting up your workspace…' })
          later(() => void navigate({ href: firstPage() }), reduce ? 400 : 1700)
        }),
      (e: unknown) =>
        after(() => {
          busy.current = false
          setState('bad')
          // Wrong, expired or too many tries: the server's words.
          setMsg({ text: e instanceof ApiError && e.message ? e.message : "We couldn't check the code. Try again.", bad: true })
          later(() => {
            setState(undefined)
            setReset((r) => r + 1)
          }, 700)
        }),
    )
  }

  const resend = () => {
    post('/auth/verify-email/resend', {}).then(
      () => {
        showToast('A new code is on its way' + (who ? ' to ' + who : ''))
        setMsg({ text: '' })
        setReset((r) => r + 1)
        restart()
      },
      (e: unknown) => setMsg({ text: e instanceof ApiError && e.message ? e.message : "We couldn't send a new code. Try again.", bad: true }),
    )
  }

  return (
    <AccountPage
      bar={
        <AuBar plain>
          <span className="alt">
            Wrong email? <button type="button" onClick={() => void signOut(terminalWaits() ? '/login?next=' + encodeURIComponent(peekNext()!) : '/signup')}>Change it</button>
          </span>
        </AuBar>
      }
    >
      <main className="pg-verify">
        <div className="mail" aria-hidden="true">
          <span className="ic" />
          <div>
            <b>
              <span>{NAME}</span>
              <small>now</small>
            </b>
            <p>
              Your code is <span className="dots">••• •••</span>
            </p>
          </div>
        </div>
        <h1 className="au-h">Check your email.</h1>
        <p className="au-sub">
          We sent a 6-digit code to <b>{who || 'your inbox'}</b>. It expires in 10 minutes.
        </p>

        <CodeBoxes state={state} reset={reset} onComplete={verify} onMessage={onMessage} />
        <p className={msg.bad ? 'msg bad' : 'msg'} role="status" aria-live="polite">
          {msg.text}
        </p>

        <div className="row">
          <span>
            Didn't get it?{' '}
            <button type="button" disabled={left > 0} onClick={resend}>
              {left > 0 ? `Resend code in 0:${String(left).padStart(2, '0')}` : 'Resend code'}
            </button>
          </span>
          <button type="button" onClick={() => void navigate({ href: firstPage() })}>Do this later</button>
        </div>
        <p className="tip">
          Tip: paste the whole code with <kbd>⌘V</kbd> or <kbd>Ctrl V</kbd>
        </p>
      </main>
      {toast}
    </AccountPage>
  )
}
