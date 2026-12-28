import '@/app/ui-kit/kit.css'
import './security.css'
// The admin console's "Security" page (design: org-security.html): a day
// under the session rules (the special moment), where people may sign in
// from, signed-in sessions and devices, two-step sign-in, the customer-managed
// encryption key and security alerts. Four preview states: Filled, Loading,
// Defaults and Key not answering. Filled shows the live workspace's settings
// from the server, the customer-managed key included; the other states keep
// the design's sample.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { useWorkspaceId, useWorkspaces } from '@/app/org/workspace'
import { getUser } from '@/lib/api'
import { PreviewBar, usePreview, DESIGN_TOOLS } from '@/app/ui-kit/preview'
import { useToast } from '@/app/ui-kit/toast'
import { reducedMotion } from '@/app/ui-kit/cx'
import { route } from '@/app/org/routes'
import { AdminTop, useAdminScroller } from '../shell'
import { Alerts } from './alerts'
import { Allowlist } from './allowlist'
import { DayUnderRules } from './day'
import { EncryptionKey } from './keys'
import { kmsQuery, LiveSecurity, securityQuery, sessionsQuery, toFeed, type Live } from './security.api'
import { seedFeed, type FeedItem } from './security.data'
import { Sessions } from './sessions'
import { TwoStep } from './two-step'

const STATES = [
  ['filled', 'Filled'],
  ['loading', 'Loading'],
  ['fresh', 'Defaults'],
  ['error', 'Key not answering'],
] as const
type Mode = (typeof STATES)[number][0]

const JUMP: [string, string][] = [
  ['sessions', 'Sign-in length'],
  ['allow', 'Where from'],
  ['devices', 'Sessions and devices'],
  ['twostep', 'Two-step sign-in'],
  ['keys', 'Encryption keys'],
  ['alerts', 'Alerts'],
]

export function SecurityPage() {
  const [state, setState] = usePreview(STATES)
  const [mode, setMode] = useState<Mode>('loading')
  const [feed, setFeed] = useState<FeedItem[]>(() => (DESIGN_TOOLS ? seedFeed('filled') : []))
  const [toastNode, toast] = useToast()
  const scroller = useAdminScroller()
  const loaded = useRef(false)
  const qc = useQueryClient()
  const wsId = useWorkspaceId()
  const wsName = useWorkspaces().current?.name ?? (DESIGN_TOOLS ? 'Kirana Labs' : '')
  const isLive = state === 'filled' && !!wsId
  const ws = wsId ?? ''
  const sQ = useQuery({ ...securityQuery(ws), enabled: isLive })
  const nQ = useQuery({
    ...sessionsQuery(ws),
    enabled: isLive,
    refetchInterval: isLive ? 60_000 : false,
  })
  const live = useMemo<Live | null>(
    () =>
      isLive && sQ.data && nQ.data
        ? {
            ws,
            data: sQ.data,
            sessions: nQ.data,
            me: getUser()?.id ?? null,
            refresh: () => {
              void qc.invalidateQueries({
                queryKey: ['workspace', ws, 'security'],
              })
              void qc.invalidateQueries({
                queryKey: ['workspace', ws, 'sessions'],
              })
            },
          }
        : null,
    [isLive, ws, sQ.data, nQ.data, qc],
  )
  useEffect(() => {
    if (!isLive) return
    if (live) {
      setMode('filled')
      setFeed(toFeed(live.data))
    } else setMode('loading')
  }, [isLive, live])

  // Draw a state, as the design's setState does. The first Filled view
  // shows the loading skeleton for a moment, as the design does.
  useEffect(() => {
    // Outside development the page waits for the live workspace; it never draws the sample.
    if (isLive || !DESIGN_TOOLS) return
    const draw = (m: Mode) => {
      setMode(m)
      setFeed(seedFeed(m))
    }
    if (state === 'filled' && !loaded.current) {
      loaded.current = true
      draw('loading')
      const t = setTimeout(() => draw('filled'), 600)
      return () => clearTimeout(t)
    }
    loaded.current = true
    draw(state)
  }, [state, isLive])

  const jump = (e: MouseEvent<HTMLAnchorElement>, id: string) => {
    e.preventDefault()
    scroller?.querySelector('#' + id)?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth' })
  }

  const loading = mode === 'loading'
  const fresh = mode === 'fresh'
  const error = mode === 'error'
  // The live workspace's own key, when it stopped answering.
  const kq = useQuery({ ...kmsQuery(ws), enabled: isLive })
  const keyDown = isLive && kq.data?.status === 'failing'
  const downAt = kq.data?.lastTest?.failedAt ? new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(new Date(kq.data.lastTest.failedAt)) : ''
  return (
    <div className="wrap pg-security">
      <AdminTop>
        <Link className="btn" to={route('/admin/audit')}>
          Security events
        </Link>
      </AdminTop>
      <div className="phead">
        <div className="tx">
          <h1>Security</h1>
          <p>
            The front door to {wsName}: where people may sign in from, how long they stay signed in, on which devices, whose key locks your data, and who hears about it when
            something looks wrong.
          </p>
        </div>
      </div>
      <nav className="jump" aria-label="On this page">
        {JUMP.map(([id, l]) => (
          <a key={id} href={'#' + id} onClick={(e) => jump(e, id)}>
            {l}
          </a>
        ))}
      </nav>
      {error || keyDown ? (
        <div className="errbox" style={{ marginBottom: 22, alignItems: 'flex-start' }}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" style={{ marginTop: 2 }} aria-hidden>
            <path d="M8 2l6.5 11.5h-13z" />
            <path d="M8 6.5v3M8 11.6v.1" />
          </svg>
          <span className="sp">
            <b style={{ fontWeight: 500 }}>Your encryption key stopped answering at {keyDown ? downAt : '09:12'}.</b>
            <br />
            {keyDown ? (
              <span style={{ color: 'var(--ink)', opacity: 0.8 }}>
                AWS KMS refuses our requests, so we can't unlock {wsName}'s secrets. New model calls are paused until it answers. Running sandboxes are unaffected.
              </span>
            ) : (
              <span style={{ color: 'var(--ink)', opacity: 0.8 }}>
                AWS KMS refuses our requests, so we can't unlock your workspace's data. New tasks are paused and transcripts won't open. Running sandboxes are unaffected. PagerDuty paged
                the security on-call.
              </span>
            )}
          </span>
          <a className="btn sm" href="#keys" onClick={(e) => jump(e, 'keys')}>
            See the key
          </a>
        </div>
      ) : fresh ? (
        <div
          className="warnbox"
          style={{
            marginBottom: 22,
            background: 'var(--bluebg)',
            color: 'var(--blue)',
          }}
        >
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" style={{ marginTop: 1, flex: 'none' }} aria-hidden>
            <circle cx="8" cy="8" r="6" />
            <path d="M8 7v4M8 5v.1" />
          </svg>
          <span>These are the defaults every new workspace starts with. Nothing here is unsafe; it's just open. Start with two-step sign-in and the address list.</span>
        </div>
      ) : null}

      {/* Each section starts over when the preview state changes, as the design redraws them. */}
      <LiveSecurity.Provider value={live}>
        <DayUnderRules key={'d' + mode + (live ? 'L' : '')} loading={loading} fresh={fresh} toast={toast} />
        <Allowlist key={'a' + mode + (live ? 'L' : '')} loading={loading} fresh={fresh} toast={toast} />
        <Sessions
          key={'s' + mode + (live ? 'L' : '')}
          loading={loading}
          fresh={fresh}
          toast={toast}
          onSignedOutAll={(n) => setFeed((f) => [['r', 'Sign out everywhere', `Used by ${live ? 'you' : 'Akashdeep'}. ${n ?? (live ? 0 : 63)} sessions ended.`, 'Now'], ...f])}
        />
        <TwoStep key={'t' + mode + (live ? 'L' : '')} loading={loading} fresh={fresh} toast={toast} />
        <EncryptionKey key={'k' + mode + (live ? 'L' : '')} loading={loading} fresh={fresh || !!live} error={error} toast={toast} ws={live ? ws : undefined} />
        <Alerts key={'l' + mode + (live ? 'L' : '')} loading={loading} fresh={fresh} feed={feed} toast={toast} />
      </LiveSecurity.Provider>

      <PreviewBar states={STATES} value={state} onChange={setState} />
      {toastNode}
    </div>
  )
}
