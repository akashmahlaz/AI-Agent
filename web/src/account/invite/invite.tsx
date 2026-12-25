// /invite/$token: accept an invitation to a team workspace. Who invited you,
// to which group, and (on the right) exactly which repositories your agents
// will reach. Join with company sign-in or GitHub; plus the sign-in failed,
// expired and wrong-account cases. Sample data: nothing is sent anywhere.
import { Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { NAME } from '@/lib/brand'
import { route } from '@/app/org/routes'
import { usePreview } from '@/app/ui-kit/preview'
import { reducedMotion } from '@/app/ui-kit/cx'
import { AuBar } from '../au-bar'
import './invite.css'
import { CREW_LIT, EXPIRED, INVITE, PERSONAL_EMAIL } from './invite.data'
import { AccessMap, type MapState } from './access-map'
import { GitHubIcon, Info, Okta, Warn, Yes } from './icons'

const STATES = [
  ['valid', 'Invite'],
  ['joined', 'Joined'],
  ['error', 'Sign-in failed'],
  ['expired', 'Expired'],
  ['wrong', 'Wrong account'],
] as const
type State = (typeof STATES)[number][0]
type Via = 'okta' | 'github'

export function InvitePage() {
  const [state, setState] = usePreview(STATES)
  /** Joined for real (not picked in the preview): the workspace opens by itself. */
  const [real, setReal] = useState(false)
  /** Bumped to start a screen over in the same state (Okta failing again). */
  const [rev, setRev] = useState(0)
  const go = (k: State, isReal = false) => {
    setReal(isReal)
    if (k === state) setRev((r) => r + 1)
    else setState(k)
  }
  return (
    <div className="site au pg-invite">
      <Screen key={`${state}-${rev}`} state={state} real={real} go={go} />
      <div className="pv" role="group" aria-label="Preview a state of this page">
        <span>Preview</span>
        <div className="seg">
          {STATES.map(([k, l]) => (
            <button key={k} type="button" aria-pressed={k === state} onClick={() => go(k)}>
              {l}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, reducedMotion() ? 50 : ms))

function Screen({ state, real, go }: { state: State; real: boolean; go: (k: State, real?: boolean) => void }) {
  const navigate = useNavigate()
  const [opening, setOpening] = useState<Via | null>(null)
  const [map, setMap] = useState<MapState>(state === 'joined' ? 'in' : 'reach')
  const [lit, setLit] = useState(0)
  const [secs, setSecs] = useState(5)
  const [stayed, setStayed] = useState(false)
  const [request, setRequest] = useState<'idle' | 'sending' | 'sent'>('idle')
  const [askedIt, setAskedIt] = useState(false)
  const [switching, setSwitching] = useState(false)
  const alive = useRef(true)
  const openRef = useRef<HTMLAnchorElement>(null)
  useEffect(() => () => void (alive.current = false), [])

  // Joined: focus "Open Kirana Labs"; after a real join, open it in 5 seconds.
  useEffect(() => {
    if (state !== 'joined') return
    const raf = requestAnimationFrame(() => openRef.current?.focus())
    return () => cancelAnimationFrame(raf)
  }, [state])
  useEffect(() => {
    if (state !== 'joined' || !real || stayed) return
    const t = setInterval(() => setSecs((n) => n - 1), 1000)
    return () => clearInterval(t)
  }, [state, real, stayed])
  useEffect(() => {
    if (secs <= 0 && !stayed) void navigate({ to: '/chat' })
  }, [secs, stayed, navigate])

  const join = async (via: Via) => {
    setOpening(via)
    await wait(900)
    if (!alive.current) return
    if (via === 'okta' && state === 'error') return go('error')
    setMap('joining')
    // The expired screen has no agents to light up.
    for (let i = 1; i <= 4 && state !== 'expired'; i++) {
      await wait(260)
      if (!alive.current) return
      setLit(i)
    }
    await wait(400)
    if (alive.current) go('joined', true)
  }
  const askNew = () => {
    setRequest('sending')
    setTimeout(() => alive.current && setRequest('sent'), 900)
  }
  const switchAccount = () => {
    setSwitching(true)
    setTimeout(() => alive.current && go('valid'), 1000)
  }

  /** A sign-in button: the icon swaps for a spinner while it opens. */
  const goBtn = (via: Via, label: ReactNode, ghost = false) => (
    <button className={ghost ? 'btn ghost' : 'btn'} type="button" disabled={!!opening} onClick={() => void join(via)}>
      {opening === via ? <span className={ghost ? 'spin dk' : 'spin'} /> : via === 'okta' ? <Okta /> : <GitHubIcon />}
      <span>{opening === via ? (via === 'okta' ? 'Opening Okta\u2026' : 'Opening GitHub\u2026') : label}</span>
    </button>
  )

  const from = (
    <div className="from">
      <span className="av b" aria-hidden="true">
        MI
      </span>
      <span>
        <b>{INVITE.from} invited you</b>
        <small>
          {INVITE.fromRole} at Kirana Labs · {INVITE.when}
        </small>
      </span>
    </div>
  )
  const lights: CSSProperties[] = CREW_LIT.slice(0, lit)
  const accessArt = <AccessMap state={map} lit={lights} />

  let top: ReactNode
  let left: ReactNode
  let art: ReactNode = accessArt

  if (state === 'valid') {
    top = (
      <>
        Invite for <b>{INVITE.email}</b>
      </>
    )
    left = (
      <>
        {from}
        <h1 className="au-h" id="h">
          Join Kirana Labs.
        </h1>
        <p className="au-sub">
          {INVITE.fromFirst} added you to <b>Payments</b>. Your agents will work on <b>billing-api</b> and <b>kirana-app</b>, in private sandboxes, and you decide what ships.
        </p>
        <div className="invd">
          <span>Email</span>
          <span className="mono">{INVITE.email}</span>
          <span>Role</span>
          <span>{INVITE.role}</span>
          <span>Group</span>
          <span className="gt">
            <i />
            {INVITE.group.n} · led by {INVITE.group.lead}
          </span>
          <span>Expires</span>
          <span>{INVITE.expires}</span>
        </div>
        <div className="oauth">
          {goBtn('okta', 'Continue with Okta')}
          {goBtn('github', 'Continue with GitHub', true)}
          <p className="note">
            <Info />
            <span>Kirana Labs signs in through Okta. GitHub works until January 6, then Okta is required.</span>
          </p>
        </div>
        <p className="small">
          By joining you agree to the <Link to="/terms">Terms</Link> and the <Link to="/privacy">Privacy Policy</Link>. Admins at Kirana Labs can see the tasks you run in their workspace.
        </p>
      </>
    )
  } else if (state === 'joined') {
    top = (
      <>
        Signed in as <b>{INVITE.email}</b>
      </>
    )
    left = (
      <>
        <h1 className="au-h" id="h">
          You{'\u2019'}re in, {INVITE.first}.
        </h1>
        <p className="au-sub">
          Welcome to Kirana Labs. Payments has <b>4 tasks running</b> right now; {INVITE.fromFirst}
          {'\u2019'}s note is waiting in your inbox.
        </p>
        <div className="alert g">
          <Yes />
          <span>
            <b>Joined Payments</b> · your seat is set up and your agents can open billing-api and kirana-app.
          </span>
        </div>
        <div className="oauth">
          <Link className="btn" to="/chat" ref={openRef}>
            Open Kirana Labs
          </Link>
          <Link className="btn ghost" to={route('/board')}>
            See the Payments board
          </Link>
        </div>
        <p className="small">
          {!real ? (
            'Your agents are ready when you are.'
          ) : stayed ? (
            'Stay as long as you like.'
          ) : (
            <>
              Taking you to the workspace in <span>{Math.max(secs, 0)}</span> seconds.{' '}
              <button type="button" style={{ textDecoration: 'underline', textUnderlineOffset: 3, color: 'var(--soft)' }} onClick={() => setStayed(true)}>
                Stay here
              </button>
            </>
          )}
        </p>
      </>
    )
  } else if (state === 'error') {
    top = (
      <>
        Invite for <b>{INVITE.email}</b>
      </>
    )
    left = (
      <>
        {from}
        <h1 className="au-h" id="h">
          Okta didn{'\u2019'}t let you in.
        </h1>
        <p className="au-sub">
          Your invite is fine. Okta says your account isn{'\u2019'}t assigned to <span>{NAME}</span> yet, so it stopped the sign-in before it reached us.
        </p>
        <div className="alert r">
          <Warn />
          <span>
            <b>User is not assigned to this application.</b> Your IT team can fix this in Okta in a minute. We let {INVITE.fromFirst} know too.
          </span>
        </div>
        <div className="oauth">
          {goBtn('okta', 'Try Okta again')}
          <button className="btn ghost" type="button" disabled={askedIt} onClick={() => setAskedIt(true)}>
            {askedIt ? 'Draft opened in your email' : 'Email IT for access'}
          </button>
          {goBtn('github', 'Use GitHub for now', true)}
        </div>
        <p className="small">
          Error reference <span className="mono">sso-403-7f2a</span> · Dec 25, 10:42
        </p>
      </>
    )
  } else if (state === 'expired') {
    top = (
      <>
        Invite for <b>{EXPIRED.email}</b>
      </>
    )
    left = (
      <>
        <div className="from">
          <span className="av" aria-hidden="true">
            A
          </span>
          <span>
            <b>{EXPIRED.from} invited you</b>
            <small>Owner of Kirana Labs · {EXPIRED.when}</small>
          </span>
        </div>
        <h1 className="au-h" id="h">
          This invite has expired.
        </h1>
        <p className="au-sub">
          Invites last seven days, so nobody can use an old link from a forwarded email. This one ended on <b>{EXPIRED.ended}</b>.
        </p>
        {request === 'sent' && (
          <div className="alert g">
            <Yes />
            <span>
              <b>Request sent.</b> {EXPIRED.from} gets an email with a one-click button. Your new invite will come to {EXPIRED.email}.
            </span>
          </div>
        )}
        <div className="oauth">
          {request !== 'sent' && (
            <button className="btn" type="button" disabled={request === 'sending'} onClick={askNew}>
              {request === 'sending' ? (
                <>
                  <span className="spin" />
                  Sending
                </>
              ) : (
                `Ask ${EXPIRED.from} for a new invite`
              )}
            </button>
          )}
          {goBtn('okta', 'Sign in with Okta instead', true)}
          <p className="note">
            <Info />
            <span>kirana.example is a verified domain, so signing in with Okta takes you straight to Kirana Labs if your IT team has given you access.</span>
          </p>
        </div>
        <p className="small">
          Not from Kirana Labs? <Link to="/signup">Create your own workspace</Link>
        </p>
      </>
    )
    art = <ExpiredArt />
  } else {
    top = (
      <>
        Signed in as <b>{PERSONAL_EMAIL}</b>
      </>
    )
    left = (
      <>
        {from}
        <h1 className="au-h" id="h">
          This invite is for another account.
        </h1>
        <p className="au-sub">
          You{'\u2019'}re signed in as <b className="mono">{PERSONAL_EMAIL}</b>, but {INVITE.fromFirst} invited <b className="mono">{INVITE.email}</b>. Work stays separate, so join with the address that was invited.
        </p>
        <div className="oauth">
          <button className="btn" type="button" disabled={switching} onClick={switchAccount}>
            {switching ? (
              <>
                <span className="spin" />
                Signing out
              </>
            ) : (
              'Sign out and continue as neha.k@'
            )}
          </button>
          <Link className="btn ghost" to="/chat">
            Keep using my personal account
          </Link>
        </div>
        <p className="small">Need both? You can be in Kirana Labs and your personal workspace at once, and switch from the sidebar.</p>
      </>
    )
    art = <WrongArt />
  }

  return (
    <>
      <AuBar>
        <span className="alt">{top}</span>
      </AuBar>
      <main>
        <section className="au-form" aria-labelledby="h">
          <div className="in">{left}</div>
        </section>
        <section className="au-art" aria-label="What you are joining">
          {art}
        </section>
      </main>
    </>
  )
}

function ExpiredArt() {
  return (
    <div className="stage" style={{ textAlign: 'center' }}>
      <div className="hour" aria-hidden="true">
        <svg viewBox="0 0 220 220">
          <circle cx="110" cy="110" r="96" fill="none" stroke="#0b0b100f" strokeWidth="10" />
          <circle cx="110" cy="110" r="96" fill="none" stroke="url(#invite-gr)" strokeWidth="10" strokeLinecap="round" strokeDasharray="603" strokeDashoffset="0" transform="rotate(-90 110 110)" opacity=".35" />
          <defs>
            <linearGradient id="invite-gr">
              <stop offset="0" style={{ stopColor: '#ff8a5c' }} />
              <stop offset="1" style={{ stopColor: '#7a8cff' }} />
            </linearGradient>
          </defs>
        </svg>
        <div>
          <b>7 of 7</b>
          <small>days used</small>
        </div>
      </div>
      <p style={{ fontSize: 15, color: '#3a3b44', maxWidth: '34ch', margin: '0 auto' }}>Expired links can{'\u2019'}t be reopened. A fresh invite takes the owner one click, and it reaches only your address.</p>
    </div>
  )
}

function WrongArt() {
  return (
    <div className="accts">
      <div className="acct dim">
        <span className="av" aria-hidden="true">
          N
        </span>
        <span>
          <b>Personal</b>
          <small>{PERSONAL_EMAIL}</small>
        </span>
        <span className="tag">Signed in now</span>
      </div>
      <div className="vs">invite is for</div>
      <div className="acct">
        <span className="av b" aria-hidden="true">
          K
        </span>
        <span>
          <b>Kirana Labs · Payments</b>
          <small>{INVITE.email}</small>
        </span>
        <span className="tag" style={{ background: '#e9f8ef', color: '#137a40' }}>
          Invited
        </span>
      </div>
      <div className="promise" style={{ marginTop: 10 }}>
        <div>
          <Yes />
          Nothing from your personal workspace moves into Kirana Labs.
        </div>
        <div>
          <Yes />
          Your personal repositories stay invisible to its admins.
        </div>
      </div>
    </div>
  )
}
