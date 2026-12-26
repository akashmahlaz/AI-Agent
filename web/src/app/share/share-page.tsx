import '@/app/board/team-base'
import './share.css'
// A shared task (design: share.html): a read-only page for people in the
// workspace, with no sidebar. Its top bar says who shared it and when the
// link expires; the person who shared it manages the link from there.
// Preview states (the ⋯ menu): Viewing a shared link, You shared it, Shared
// without code, Loading, Link expired, Link turned off, Not in the
// workspace. A real link shows its task from the server (and its owner
// manages it for real); the ⋯ menu's states, and the design's own sample
// link, show the sample.
import { Link, useParams } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { getUser } from '@/lib/api'
import { fromServer, shareApi, shareQuery } from './live'
import { NAME } from '@/lib/brand'
import { route } from '@/app/org/routes'
import { usePreview } from '@/app/ui-kit/preview'
import { StateMenu, usePop, useRichToast } from '@/app/board/team-base'
import { LINK, VIEW, setShare } from './share.data'
import { ShareBody } from './body'
import { savePref } from '@/lib/prefs'

const STATES = [
  ['viewer', 'Viewing a shared link'],
  ['owner', 'You shared it (manage link)'],
  ['nodiff', 'Shared without code'],
  ['loading', 'Loading'],
  ['expired', 'Link expired'],
  ['revoked', 'Link turned off'],
  ['noaccess', 'Not in the workspace'],
] as const
type State = (typeof STATES)[number][0]
type GateKind = 'expired' | 'revoked' | 'noaccess'
const GATES: readonly string[] = ['expired', 'revoked', 'noaccess']

const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`
/** "expires in 6 days", or that a link never ends (-1). */
const expires = (n: number) => (n < 0 ? 'doesn’t expire' : `expires in ${days(n)}`)

const CopyIc = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
    <rect x="5" y="5" width="8.5" height="8.5" rx="2" />
    <path d="M11 5V3.5A1.5 1.5 0 009.5 2h-6A1.5 1.5 0 002 3.5v6A1.5 1.5 0 003.5 11H5" />
  </svg>
)
const OffIc = ({ s = 14 }: { s?: number }) => (
  <svg width={s} height={s} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
    <circle cx="8" cy="8" r="5.5" />
    <path d="M4.2 11.8l7.6-7.6" />
  </svg>
)
const LockIc = ({ s }: { s: number }) => (
  <svg width={s} height={s} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
    <rect x="3" y="7" width="10" height="7" rx="2" />
    <path d="M5.5 7V5a2.5 2.5 0 015 0v2" />
  </svg>
)

function toggleTheme() {
  const d = document.documentElement.classList.toggle('dark')
  try {
    savePref('lc-theme', d ? 'dark' : 'light')
  } catch {
    /* private mode */
  }
}

export function SharePage() {
  const [state, setState] = usePreview(STATES)
  // Bumped on every pick from the ⋯ menu, so picking the state already
  // shown starts it over (as the design does).
  const [pick, setPick] = useState(0)
  const [expDays, setExpDays] = useState<number>(LINK.days)
  const [showDiff, setShowDiff] = useState(true)
  const [loaded, setLoaded] = useState(true)
  // "Turn off this link" from the manage menu shows the turned-off page.
  const [revoked, setRevoked] = useState(false)
  const [toastNode, toast] = useRichToast()

  // A real link: its task from the server, unless a preview state was
  // picked. A link the server doesn't know (the design's sample) shows the sample.
  const { id } = useParams({ strict: false }) as { id?: string }
  const qc = useQueryClient()
  // Previews are a design tool: outside development every link is real.
  const previewing = import.meta.env.DEV && (pick > 0 || (typeof location !== 'undefined' && new URLSearchParams(location.search).has('state')))
  const sq = useQuery({ ...shareQuery(id ?? ''), enabled: !!id && !previewing })
  const live = !previewing && !!id && !sq.data?.missing
  // Outside development a link the server doesn't know reads as turned off, never as the sample.
  const unknown = !import.meta.env.DEV && !!sq.data?.missing
  const shown = useMemo(() => {
    if (!live || !sq.data?.data) return null
    const v = fromServer(sq.data.data)
    setShare(v)
    return { v, mine: sq.data.data.mine, code: sq.data.data.link.includeCode }
  }, [live, sq.data])
  const liveGate = live ? sq.data?.gate : undefined
  if (liveGate) {
    LINK.workspace = liveGate.workspace || LINK.workspace
    if (liveGate.by) LINK.by = liveGate.by
    if (liveGate.title) LINK.title = liveGate.title
  }
  useEffect(() => {
    if (!shown) return
    setExpDays(shown.v.link.days)
    setShowDiff(shown.code)
  }, [shown])
  // The sample comes back when a real link closes.
  useEffect(() => (live ? () => setShare() : undefined), [live])
  const sid = id ?? ''
  /** Saves a change to the link; a refusal says why. */
  const save = (p: Promise<unknown>, ok: string) =>
    p.then(
      () => {
        toast(ok)
        void qc.invalidateQueries({ queryKey: ['share', sid] })
      },
      (e: unknown) => toast(e instanceof Error ? e.message : 'Couldn’t change the link'),
    )

  useEffect(() => {
    if (live) return
    setShowDiff(state !== 'nodiff')
    setRevoked(false)
    if (state !== 'loading') return setLoaded(true)
    setLoaded(false)
    const t = setTimeout(() => setLoaded(true), 1400)
    return () => clearTimeout(t)
  }, [state, pick, live])

  const gate: GateKind | null = revoked || unknown ? 'revoked' : live ? (liveGate?.kind ?? null) : GATES.includes(state) ? (state as GateKind) : null
  const owner = (live ? !!shown?.mine : state === 'owner') && !gate
  const ready = live ? !!shown || !!liveGate : unknown || loaded

  const copyLink = () => {
    toast(`Link copied. It opens for people in ${LINK.workspace} until it expires.`)
    try {
      void navigator.clipboard?.writeText(location.origin + location.pathname).catch(() => {})
    } catch {
      /* no clipboard */
    }
  }

  return (
    <div className="kit tbase pg-share">
      <div className={'shell' + (owner ? ' owner' : '')}>
        <header className="stop">
          <Link className="brand" to="/">
            <span className="mark" />
            <span>{NAME}</span>
          </Link>
          <span className="slash">/</span>
          <span className="wsname">
            <span className="wsm k" style={{ width: 20, height: 20, fontSize: 10, borderRadius: 6 }}>{LINK.workspace.slice(0, 1).toUpperCase()}</span>
            {LINK.workspace}
          </span>
          <span className="sp" />
          <div className="swho">
            {!gate &&
              (owner ? (
                <span>
                  You shared this on {LINK.on} · <b>{expires(expDays)}</b>
                </span>
              ) : (
                <>
                  <span className="av xs">{VIEW.initial}</span>
                  <span>
                    Shared by <b>{LINK.by}</b> · {LINK.on} · {expires(expDays)}
                  </span>
                </>
              ))}
          </div>
          <ManageLink
            expDays={expDays}
            onExpires={(n) => {
              if (live) {
                setExpDays(n === 0 ? -1 : n)
                return void save(shareApi.update(sid, { expires_in_days: n }), n === 0 ? 'The link no longer expires' : `The link now expires in ${days(n)}`)
              }
              setExpDays(n)
              toast(`The link now expires in ${days(n)}`)
            }}
            showDiff={showDiff}
            onShowDiff={(v) => {
              setShowDiff(v)
              const said = v ? 'The diff and test log are back on the page' : 'Viewers now see the summary without code'
              if (live) return void save(shareApi.update(sid, { include_code: v }), said)
              toast(said)
            }}
            onCopy={copyLink}
            onRevoke={() => {
              const said = 'Link turned off. Anyone who opens it now sees that it was turned off.'
              if (live)
                return void shareApi.revoke(sid).then(
                  () => {
                    setRevoked(true)
                    toast(said)
                  },
                  (e: unknown) => toast(e instanceof Error ? e.message : 'Couldn’t turn the link off'),
                )
              setRevoked(true)
              toast(said)
            }}
          />
          {!owner && !gate && (
            <button type="button" className="btn sm" onClick={copyLink}>
              <CopyIc />
              <span className="cl">Copy link</span>
            </button>
          )}
          {(!gate || gate === 'expired') && (
            <Link className="btn sm pri" to={route(VIEW.task)}>
              <span>Open in {NAME}</span>
            </Link>
          )}
          <button type="button" className="iconbtn themebtn" aria-label="Switch light or dark" onClick={toggleTheme}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <path d="M13.5 9.5A5.5 5.5 0 016.5 2.5a5.5 5.5 0 107 7z" />
            </svg>
          </button>
          <StateMenu
            states={STATES}
            onPick={(k: State) => {
              setState(k)
              setPick((n) => n + 1)
            }}
          />
        </header>
        <div className="sscroll">
          <main className="page">
            {gate ? (
              <Gate kind={gate} key={gate + pick} live={live} sso={liveGate?.sso} onAsk={live ? () => shareApi.requestNew(sid) : undefined} />
            ) : !ready ? (
              <>
                <div className="skel" style={{ height: 28, width: 260, borderRadius: 999 }} />
                <div className="skel" style={{ height: 52, width: '80%' }} />
                <div className="skel" style={{ height: 20, width: '60%' }} />
                <div className="skel skr" style={{ height: 260 }} />
                <div className="skel skr" style={{ height: 140 }} />
              </>
            ) : (
              <ShareBody owner={owner} showDiff={showDiff} autoplay={live ? true : state !== 'nodiff'} run={pick} />
            )}
          </main>
        </div>
      </div>
      {toastNode}
    </div>
  )
}

/** The owner's "Manage link" menu: who can open it, when it expires, what it shows. */
function ManageLink(p: {
  expDays: number
  onExpires: (n: number) => void
  showDiff: boolean
  onShowDiff: (v: boolean) => void
  onCopy: () => void
  onRevoke: () => void
}) {
  const [open, setOpen, ref] = usePop()
  return (
    <div className="mg" style={{ position: 'relative' }} ref={ref}>
      <button type="button" className="btn sm" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        Manage link
      </button>
      <div className={'pop r mpop' + (open ? ' open' : '')} role="dialog" aria-label="Manage the shared link">
        <div className="lab">Who can open it</div>
        <div className="mrow">
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <circle cx="5.5" cy="6" r="2.2" />
            <circle cx="11" cy="6.5" r="1.8" />
            <path d="M1.8 13c.5-2.2 2-3.2 3.7-3.2S8.7 10.8 9.2 13M9.6 9.8c1.9-.4 3.9.4 4.6 3.2" />
          </svg>
          <span>People in {LINK.workspace} who are signed in</span>
        </div>
        <div className="lab">Expires</div>
        <div className="mrow">
          <select className="sel" aria-label="Link expires" value={p.expDays} onChange={(e) => p.onExpires(+e.target.value)}>
            {LINK.expiries.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </div>
        <div className="lab">Shows</div>
        <label className="mrow chk">
          <input type="checkbox" checked={p.showDiff} onChange={(e) => p.onShowDiff(e.target.checked)} /> The diff and test log
        </label>
        <label className="mrow chk">
          <input type="checkbox" checked disabled readOnly /> The summary and pull request
        </label>
        <hr />
        <button
          type="button"
          className="opt"
          onClick={() => {
            setOpen(false)
            p.onCopy()
          }}
        >
          <CopyIc />
          Copy link
        </button>
        <button
          type="button"
          className="opt"
          style={{ color: 'var(--del)' }}
          onClick={() => {
            setOpen(false)
            p.onRevoke()
          }}
        >
          <OffIc />
          Turn off this link
        </button>
      </div>
    </div>
  )
}

/** The pages for a link that no longer opens, or a person outside the workspace. */
function Gate({ kind, onAsk, live, sso }: { kind: GateKind; onAsk?: () => Promise<unknown>; live?: boolean; sso?: boolean }) {
  const [asked, setAsked] = useState(false)
  const ask = () => {
    if (!onAsk) return setAsked(true)
    onAsk().then(
      () => setAsked(true),
      () => setAsked(false),
    )
  }
  const outsider = live ? (getUser()?.email ?? 'this account') : LINK.outsider
  const G: Record<GateKind, { ic: ReactNode; h: string; p: string; acts: ReactNode }> = {
    expired: {
      ic: (
        <svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
          <circle cx="8" cy="8" r="6" />
          <path d="M8 4.5V8l2.5 1.5" />
        </svg>
      ),
      h: 'This link has expired',
      p: `${LINK.by} shared “${LINK.title}” for 7 days, and that time is up. Ask them for a new link, or open the task if you work on ${LINK.repo}.`,
      acts: (
        <>
          <button type="button" className="btn" disabled={asked} onClick={ask}>
            {asked ? `Asked. ${LINK.by} will see it in their inbox` : `Ask ${LINK.by} for a new link`}
          </button>
          <Link className="btn pri" to={route('/chat')}>
            Open in {NAME}
          </Link>
        </>
      ),
    },
    revoked: {
      ic: <OffIc s={20} />,
      h: 'This link was turned off',
      p: 'Whoever shared it turned it off, so the page is no longer available. Nothing about the task changed.',
      acts: (
        <Link className="btn" to={route('/board')}>
          Go to the board
        </Link>
      ),
    },
    noaccess: {
      ic: <LockIc s={20} />,
      h: `This page is for ${LINK.workspace}`,
      p: `You’re signed in as ${outsider}, which isn’t part of ${LINK.workspace}. Shared tasks only open for people in the workspace.`,
      acts: (
        <>
          <Link className="btn" to={route('/login')}>
            Sign in with another account
          </Link>
          <button type="button" className="btn pri" disabled={asked} onClick={() => setAsked(true)}>
            {asked ? 'Request sent to the admins' : `Ask to join ${LINK.workspace}`}
          </button>
        </>
      ),
    },
  }
  const g = G[kind]
  return (
    <div className="gate">
      <span className="ic">{g.ic}</span>
      <h2>{g.h}</h2>
      <p>{g.p}</p>
      <div className="acts">{g.acts}</div>
      {kind === 'noaccess' && (!live || sso) && (
        <div className="card" style={{ marginTop: 14 }}>
          <span className="wsm k" style={{ width: 28, height: 28, borderRadius: 8 }}>{LINK.workspace.slice(0, 1).toUpperCase()}</span>
          <span>{LINK.workspace} uses single sign-on. An admin approves new members.</span>
        </div>
      )}
    </div>
  )
}
