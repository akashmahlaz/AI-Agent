import { Link } from '@tanstack/react-router'
import { useRef, useState } from 'react'
import { PLATFORMS, type Platform } from './download.data'
import { DeviceIcon } from './icons'

const valid = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)

/** The waitlist form. It validates in the page and shows its success state; nothing is sent anywhere yet. */
export function Waitlist() {
  const [email, setEmail] = useState('')
  const [emailErr, setEmailErr] = useState('')
  const [plats, setPlats] = useState<Platform[]>(['Mac'])
  const [platErr, setPlatErr] = useState('')
  const [how, setHow] = useState('')
  const [early, setEarly] = useState(false)
  const [done, setDone] = useState<{ email: string; plats: Platform[]; early: boolean } | null>(null)
  const emailRef = useRef<HTMLInputElement>(null)
  const firstPlat = useRef<HTMLInputElement>(null)
  const doneRef = useRef<HTMLDivElement>(null)

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const v = email.trim()
    const emailOk = valid(v)
    setEmailErr(emailOk ? '' : v ? 'That email doesn’t look right. Check for a typo.' : 'Enter your email so we can tell you when the apps are ready.')
    setPlatErr(plats.length ? '' : 'Choose at least one app.')
    if (!emailOk || !plats.length) {
      ;(emailOk ? firstPlat : emailRef).current?.focus()
      return
    }
    setDone({ email: v, plats: PLATFORMS.filter((p) => plats.includes(p)), early })
    requestAnimationFrame(() => doneRef.current?.focus())
  }

  const again = () => {
    setDone(null)
    requestAnimationFrame(() => emailRef.current?.focus())
  }

  return (
    <div className="reveal">
      <form className="panel" noValidate onSubmit={submit} style={done ? { display: 'none' } : undefined}>
        <div className="field">
          <label htmlFor="email">Work or personal email</label>
          <input
            ref={emailRef}
            className="input"
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            aria-describedby="emailErr"
            aria-invalid={emailErr ? true : undefined}
            required
            value={email}
            onChange={(e) => {
              setEmail(e.target.value)
              if (emailErr && valid(e.target.value.trim())) setEmailErr('')
            }}
          />
          <span className="err" id="emailErr" role="alert">
            {emailErr}
          </span>
        </div>
        <fieldset aria-describedby="platErr">
          <legend>Which apps do you want?</legend>
          <div className="plats">
            {PLATFORMS.map((p, i) => (
              <label key={p} className="plat">
                <input
                  ref={i === 0 ? firstPlat : undefined}
                  type="checkbox"
                  name="plat"
                  value={p}
                  checked={plats.includes(p)}
                  onChange={(e) => setPlats((cur) => (e.target.checked ? [...cur, p] : cur.filter((x) => x !== p)))}
                />
                <span>
                  <DeviceIcon p={p} size={22} />
                  {p}
                </span>
              </label>
            ))}
          </div>
          <span className="err" id="platErr" role="alert">
            {platErr}
          </span>
        </fieldset>
        <div className="field">
          <label htmlFor="how">
            How do you work? <span style={{ color: 'var(--faint)', fontWeight: 400 }}>Optional</span>
          </label>
          <select className="input" id="how" name="how" value={how} onChange={(e) => setHow(e.target.value)}>
            <option value="">Choose one</option>
            <option>On my own</option>
            <option>In a small team</option>
            <option>In a larger engineering organization</option>
          </select>
        </div>
        <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 14, color: '#3a3b44' }}>
          <input type="checkbox" name="early" style={{ marginTop: 4, accentColor: '#0b0b10' }} checked={early} onChange={(e) => setEarly(e.target.checked)} />
          I'd like to try early versions and share feedback.
        </label>
        <button className="btn" type="submit">
          Join the waitlist
        </button>
        <p className="fine">
          We'll use your email only to tell you about the apps. Read the <Link to="/privacy">privacy policy</Link>.
        </p>
      </form>
      <div className={done ? 'panel done show' : 'panel done'} tabIndex={-1} ref={doneRef}>
        <div className="ok">
          <svg width="26" height="26" viewBox="0 0 16 16" fill="none" stroke="#178a4c" strokeWidth="2" aria-hidden="true">
            <path d="M3.5 8.5l3 3 6-7" />
          </svg>
        </div>
        <h3 className="h3">You're on the list</h3>
        <p>{done ? `We'll email ${done.email} the day ${done.plats.length > 1 ? 'these apps are' : 'this app is'} ready.` : "We'll email you the day the apps are ready."}</p>
        <div className="chips">
          {done?.plats.map((p) => (
            <span key={p} className="tag">
              {p}
            </span>
          ))}
          {done?.early && <span className="tag">Early versions</span>}
        </div>
        <div style={{ marginTop: 24, display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
          <Link className="btn" to="/chat">
            Open in the browser
          </Link>
          <button className="btn ghost" type="button" onClick={again}>
            Change my answers
          </button>
        </div>
      </div>
    </div>
  )
}
