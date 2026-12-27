// /invite/$token: accept an invitation to a team workspace. Who invited you,
// to which group, and (on the right) exactly which repositories your agents
// will reach. Join with company sign-in or GitHub; plus the sign-in failed,
// expired and wrong-account cases. Opened from an invite link it is live:
// the server's invite, and joining accepts it for the signed-in address.
// With ?state= it previews the design's sample.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { API_URL, ApiError, api, apiFetch, clearSession, getUser, post } from '@/lib/api'
import { short } from '@/app/org/api'
import { NAME } from '@/lib/brand'
import { route } from '@/app/org/routes'
import { DESIGN_TOOLS, usePreview } from '@/app/ui-kit/preview'
import { reducedMotion } from '@/app/ui-kit/cx'
import { AuBar } from '../au-bar'
import './invite.css'
import { CREW_LIT, SAMPLE_VIEW, type InviteView } from './invite.data'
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

interface ServerInvite {
  email: string
  role: string
  sentAt: string
  expiresAt: string
  inviter: { name: string | null; role: string | null }
  workspace: { id: string; name: string; plan: string; members: number }
  groups: { name: string; colour: string; lead: string | null; repos: string[] }[]
  repos: { repo: string; usable: boolean; groups: string[] }[]
  sso: { slug: string; provider: string; requiredFrom: string | null; domainVerified: boolean } | null
}

const DATE = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric' })
const SHORT = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })
const firstOf = (s: string) => s.split(/[ @.]/)[0] ?? s
const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s)

/** The server's invite in the shape the screens draw; `failed` is what the
 * company sign-in reported when it sent the person back here. */
function toView(i: ServerInvite, failed: InviteView['ssoError'] = null): InviteView {
  const days = Math.round((Date.now() - Date.parse(i.sentAt)) / 86_400_000)
  const from = i.inviter.name ?? 'Someone'
  const g = i.groups[0]
  const group = i.groups.map((x) => x.name).join(' and ') || i.workspace.name
  const me = getUser()
  return {
    invite: {
      email: i.email,
      first: cap(firstOf(me?.name || me?.display_name || i.email)),
      from,
      fromFirst: firstOf(from),
      fromRole: i.inviter.role ?? 'Admin',
      when: days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`,
      role: cap(i.role),
      group: { n: group, lead: g?.lead ?? from, c: g?.colour ?? '#ff8a5c' },
      expires: DATE.format(new Date(i.expiresAt)),
      workspace: i.workspace.name,
      repos: [...new Set(i.groups.flatMap((x) => x.repos))].map(short),
    },
    expired: { email: i.email, from, fromRole: i.inviter.role ?? 'Admin', when: SHORT.format(new Date(i.sentAt)), ended: DATE.format(new Date(i.expiresAt)), workspace: i.workspace.name },
    personalEmail: me?.email ?? '',
    access: {
      workspace: i.workspace.name,
      tag: `${cap(i.workspace.plan)} · ${i.workspace.members} ${i.workspace.members === 1 ? 'member' : 'members'}`,
      group,
      repos: i.repos.map((r) => ({ n: short(r.repo), on: r.usable, d: r.usable ? r.repo : r.groups.join(' and ') || 'no group yet' })),
    },
    sso: i.sso
      ? { slug: i.sso.slug, name: i.sso.provider, requiredFrom: i.sso.requiredFrom ? DATE.format(new Date(i.sso.requiredFrom)) : null, domainVerified: i.sso.domainVerified, domain: i.email.split('@')[1] ?? '', githubOpen: !i.sso.requiredFrom || Date.parse(i.sso.requiredFrom) > Date.now() }
      : null,
    ssoError: failed,
  }
}

/** A link that finds no invite: nothing to name but the way forward. */
const BROKEN: InviteView = {
  invite: { email: '', first: '', from: 'Your team', fromFirst: '', fromRole: 'An admin', when: '', role: '', group: { n: '', lead: '', c: '#ff8a5c' }, expires: '', workspace: 'the workspace', repos: [] },
  access: { workspace: 'the workspace', tag: '', group: '', repos: [] },
  expired: { email: '', from: 'Your team', fromRole: 'An admin', when: '', ended: '', workspace: 'the workspace' },
  personalEmail: '',
  sso: null,
  ssoError: null,
}

export function InvitePage() {
  const [state, setState] = usePreview(STATES)
  const { token } = useParams({ strict: false }) as { token?: string }
  // Opened from a link (no ?state): the real invite.
  // Outside development the Preview switcher is gone and every link is live.
  const search = useSearch({ strict: false }) as Record<string, unknown>
  const asked = search.state
  // Back from company sign-in: ?sso=ok (signed in, join now) or
  // ?sso=failed with the reason, a reference and the time.
  const ssoBack = typeof search.sso === 'string' ? search.sso : null
  const failed: InviteView['ssoError'] =
    ssoBack === 'failed'
      ? {
          why: String(search.why ?? 'The sign-in stopped before it reached us.'),
          ref: String(search.ref ?? ''),
          at: search.at ? new Date(String(search.at)).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : '',
        }
      : null
  const live = (!DESIGN_TOOLS || asked === undefined) && !!token
  const q = useQuery({
    queryKey: ['invite', token],
    queryFn: () => api<ServerInvite>(`/invites/${token}`),
    enabled: live,
    retry: false,
  })
  const qc = useQueryClient()
  const [liveState, setLiveState] = useState<State | null>(null)
  /** Joined for real (not picked in the preview): the workspace opens by itself. */
  const [real, setReal] = useState(false)
  /** Bumped to start a screen over in the same state (Okta failing again). */
  const [rev, setRev] = useState(0)
  const err = q.error instanceof ApiError ? q.error : null
  const view: InviteView | null = !live
    ? SAMPLE_VIEW
    : q.data
      ? toView(q.data, failed)
      : err?.detail?.email
        ? toView(err.detail as unknown as ServerInvite, failed)
        : err
          ? BROKEN
          : null
  const signedIn = getUser()
  // What the link is: good, used up or ended, or for another address.
  const derived: State | null = !live
    ? null
    : q.data
      ? signedIn?.email && signedIn.email.toLowerCase() !== q.data.email.toLowerCase()
        ? 'wrong'
        : failed
          ? 'error'
          : 'valid'
      : err
        ? 'expired'
        : null
  const shown = live ? (liveState ?? derived) : state
  const go = (k: State, isReal = false) => {
    setReal(isReal)
    if (k === shown) setRev((r) => r + 1)
    else if (live) setLiveState(k)
    else setState(k)
  }
  const ops: LiveOps | undefined = live && token
    ? {
        signedIn: !!signedIn,
        accept: () =>
          post<{ workspaceId: string }>(`/invites/${token}/accept`, {}).then((r) => {
            // The joined workspace is now the current one: the sidebar and tasks follow.
            void qc.invalidateQueries({ queryKey: ['workspaces'] })
            void qc.invalidateQueries({ queryKey: ['conversations'] })
            return r
          }),
        requestNew: () => post(`/invites/${token}/request-new`, {}),
        signIn: () => `/login?next=${encodeURIComponent('/invite/' + token)}`,
        ssoStart: q.data?.sso ? () => `${API_URL}/sso/${encodeURIComponent(q.data!.sso!.slug)}/oidc/start?invite=${encodeURIComponent(token)}` : undefined,
        autoJoin: ssoBack === 'ok' && !!signedIn,
        signOut: async () => {
          await apiFetch('/auth/logout', { method: 'POST' }).catch(() => {})
          clearSession()
        },
        broken: err?.status === 404,
      }
    : undefined
  return (
    <div className="site au pg-invite">
      {shown && view ? (
        <Screen key={`${shown}-${rev}`} state={shown} real={real} go={go} v={view} ops={ops} />
      ) : (
        <AuBar>
          <span className="alt" />
        </AuBar>
      )}
      {DESIGN_TOOLS && <div className="pv" role="group" aria-label="Preview a state of this page">
        <span>Preview</span>
        <div className="seg">
          {STATES.map(([k, l]) => (
            <button key={k} type="button" aria-pressed={k === state} onClick={() => go(k)}>
              {l}
            </button>
          ))}
        </div>
      </div>}
    </div>
  )
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, reducedMotion() ? 50 : ms))

/** What the live page does with the server. */
interface LiveOps {
  signedIn: boolean
  accept: () => Promise<unknown>
  requestNew: () => Promise<unknown>
  /** Where to sign in and come back to this invite. */
  signIn: () => string
  /** The company sign-in that comes back to this invite, when it's on. */
  ssoStart?: () => string
  /** Back from company sign-in, signed in: join straight away. */
  autoJoin: boolean
  signOut: () => Promise<void>
  /** The link doesn't find an invite at all (revoked or mistyped). */
  broken: boolean
}

function Screen({ state, real, go, v, ops }: { state: State; real: boolean; go: (k: State, real?: boolean) => void; v: InviteView; ops?: LiveOps }) {
  const INVITE = v.invite
  const EXPIRED = v.expired
  const PERSONAL_EMAIL = v.personalEmail
  const navigate = useNavigate()
  const idp = v.sso?.name ?? 'Okta'
  // GitHub works until company sign-in is required.
  const gitHubAllowed = !v.sso || v.sso.githubOpen
  const [opening, setOpening] = useState<Via | null>(null)
  const [map, setMap] = useState<MapState>(state === 'joined' ? 'in' : 'reach')
  const [lit, setLit] = useState(0)
  const [secs, setSecs] = useState(5)
  const [stayed, setStayed] = useState(false)
  const [request, setRequest] = useState<'idle' | 'sending' | 'sent'>('idle')
  const [askedIt, setAskedIt] = useState(false)
  /** A draft to the person's IT team, in their own mail app. */
  const emailIt = () => {
    if (ops) {
      const subject = `Access to ${NAME} through ${v.sso?.name ?? 'company sign-in'}`
      const body = `Hi,\n\nI was invited to ${INVITE.workspace} on ${NAME} as ${INVITE.email}, but ${v.sso?.name ?? 'company sign-in'} stopped the sign-in: ${v.ssoError?.why ?? 'no reason given'}${v.ssoError?.ref ? ` (reference ${v.ssoError.ref})` : ''}.\n\nCould you give my account access to ${NAME}?\n\nThanks`
      window.location.href = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
    }
    setAskedIt(true)
  }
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

  const join = async (via: Via, back = false) => {
    setOpening(via)
    // Live company sign-in: off to the provider, which sends the person
    // back here to join.
    if (ops && via === 'okta' && !back && ops.ssoStart) return void (window.location.href = ops.ssoStart())
    if (ops) {
      // Live: sign in first, then accept for the signed-in address.
      if (!ops.signedIn) return void navigate({ to: ops.signIn() as never })
      try {
        await ops.accept()
      } catch (e) {
        if (!alive.current) return
        if (e instanceof ApiError && e.code === 'wrong_account') return go('wrong')
        if (e instanceof ApiError && e.status === 410) return go('expired')
        setOpening(null)
        return
      }
    } else await wait(900)
    if (!alive.current) return
    if (!ops && via === 'okta' && state === 'error') return go('error')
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
  // Back from company sign-in, signed in: joining finishes by itself.
  const autoJoined = useRef(false)
  useEffect(() => {
    if (!ops?.autoJoin || state !== 'valid' || autoJoined.current) return
    autoJoined.current = true
    void join('okta', true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ops?.autoJoin, state])
  const askNew = () => {
    setRequest('sending')
    if (ops) {
      ops.requestNew().then(
        () => alive.current && setRequest('sent'),
        () => alive.current && setRequest('idle'),
      )
      return
    }
    setTimeout(() => alive.current && setRequest('sent'), 900)
  }
  const switchAccount = () => {
    setSwitching(true)
    if (ops) {
      void ops.signOut().then(() => alive.current && (window.location.href = ops.signIn()))
      return
    }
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
        {INVITE.from
          .split(' ')
          .map((w) => w[0])
          .join('')
          .slice(0, 2)
          .toUpperCase()}
      </span>
      <span>
        <b>{INVITE.from} invited you</b>
        <small>
          {INVITE.fromRole} at {INVITE.workspace} · {INVITE.when}
        </small>
      </span>
    </div>
  )
  const lights: CSSProperties[] = CREW_LIT.slice(0, lit)
  const accessArt = <AccessMap state={map} lit={lights} view={v.access} />
  const repoLine = INVITE.repos.map((r, i) => (
    <span key={r}>
      {i > 0 && (i === INVITE.repos.length - 1 ? ' and ' : ', ')}
      <b>{r}</b>
    </span>
  ))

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
          Join {INVITE.workspace}.
        </h1>
        <p className="au-sub">
          {INVITE.fromFirst} added you to <b>{INVITE.group.n}</b>. Your agents will work on {repoLine}, in private sandboxes, and you decide what ships.
        </p>
        <div className="invd">
          <span>Email</span>
          <span className="mono">{INVITE.email}</span>
          <span>Role</span>
          <span>{INVITE.role}</span>
          <span>Group</span>
          <span className="gt">
            <i style={{ background: INVITE.group.c }} />
            {INVITE.group.n} · led by {INVITE.group.lead}
          </span>
          <span>Expires</span>
          <span>{INVITE.expires}</span>
        </div>
        <div className="oauth">
          {v.sso && goBtn('okta', `Continue with ${v.sso.name}`)}
          {gitHubAllowed && goBtn('github', 'Continue with GitHub', !!v.sso)}
          {v.sso && (
            <p className="note">
              <Info />
              <span>
                {INVITE.workspace} signs in through {v.sso.name}.{v.sso.requiredFrom ? ` GitHub works until ${v.sso.requiredFrom}, then ${v.sso.name} is required.` : ''}
              </span>
            </p>
          )}
        </div>
        <p className="small">
          By joining you agree to the <Link to="/terms">Terms</Link> and the <Link to="/privacy">Privacy Policy</Link>. Admins at {INVITE.workspace} can see the tasks you run in their workspace.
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
          {ops ? (
            <>
              Welcome to {INVITE.workspace}. Your agents are ready in <b>{INVITE.group.n}</b>.
            </>
          ) : (
            <>
              Welcome to Kirana Labs. Payments has <b>4 tasks running</b> right now; {INVITE.fromFirst}
              {'\u2019'}s note is waiting in your inbox.
            </>
          )}
        </p>
        <div className="alert g">
          <Yes />
          <span>
            <b>Joined {INVITE.group.n}</b> · your seat is set up and your agents can open {INVITE.repos.join(' and ') || 'its repositories'}.
          </span>
        </div>
        <div className="oauth">
          <Link className="btn" to="/chat" ref={openRef}>
            Open {INVITE.workspace}
          </Link>
          <Link className="btn ghost" to={route('/board')}>
            See the {INVITE.group.n} board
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
          {idp} didn{'\u2019'}t let you in.
        </h1>
        <p className="au-sub">
          {ops ? (
            <>Your invite is fine. {idp} stopped the sign-in before it reached us.</>
          ) : (
            <>
              Your invite is fine. Okta says your account isn{'\u2019'}t assigned to <span>{NAME}</span> yet, so it stopped the sign-in before it reached us.
            </>
          )}
        </p>
        <div className="alert r">
          <Warn />
          <span>
            <b>{v.ssoError?.why ?? 'The sign-in stopped before it reached us.'}</b> Your IT team can fix this in {idp} in a minute.{ops ? '' : ` We let ${INVITE.fromFirst} know too.`}
          </span>
        </div>
        <div className="oauth">
          {goBtn('okta', `Try ${idp} again`)}
          <button className="btn ghost" type="button" disabled={askedIt} onClick={emailIt}>
            {askedIt ? 'Draft opened in your email' : 'Email IT for access'}
          </button>
          {gitHubAllowed && goBtn('github', 'Use GitHub for now', true)}
        </div>
        {v.ssoError?.ref && (
          <p className="small">
            Error reference <span className="mono">{v.ssoError.ref}</span>
            {v.ssoError.at ? ` · ${v.ssoError.at}` : ''}
          </p>
        )}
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
            <small>
              {EXPIRED.fromRole} of {EXPIRED.workspace} · {EXPIRED.when}
            </small>
          </span>
        </div>
        <h1 className="au-h" id="h">
          {ops?.broken ? 'This invite link doesn\u2019t work.' : 'This invite has expired.'}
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
          {!ops && goBtn('okta', 'Sign in with Okta instead', true)}
          {!ops && (
            <p className="note">
              <Info />
              <span>kirana.example is a verified domain, so signing in with Okta takes you straight to Kirana Labs if your IT team has given you access.</span>
            </p>
          )}
        </div>
        <p className="small">
          Not from {EXPIRED.workspace}? <Link to="/signup">Create your own workspace</Link>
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
              `Sign out and continue as ${INVITE.email.split('@')[0]}@`
            )}
          </button>
          <Link className="btn ghost" to="/chat">
            Keep using my personal account
          </Link>
        </div>
        <p className="small">Need both? You can be in {INVITE.workspace} and your personal workspace at once, and switch from the sidebar.</p>
      </>
    )
    art = <WrongArt v={v} />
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

function WrongArt({ v }: { v: InviteView }) {
  const INVITE = v.invite
  const PERSONAL_EMAIL = v.personalEmail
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
          <b>
            {INVITE.workspace} · {INVITE.group.n}
          </b>
          <small>{INVITE.email}</small>
        </span>
        <span className="tag" style={{ background: '#e9f8ef', color: '#137a40' }}>
          Invited
        </span>
      </div>
      <div className="promise" style={{ marginTop: 10 }}>
        <div>
          <Yes />
          Nothing from your personal workspace moves into {INVITE.workspace}.
        </div>
        <div>
          <Yes />
          Your personal repositories stay invisible to its admins.
        </div>
      </div>
    </div>
  )
}
