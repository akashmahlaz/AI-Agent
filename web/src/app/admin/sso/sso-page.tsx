// /admin/sso: who can get into the workspace, and how. Four steps on one
// page: verify the domain, connect the identity provider, let it provision
// people with SCIM, then enforce it. "Set up" shows the live workspace's
// domains, SAML or OpenID Connect setup, provisioning and enforcement from
// the server; the other states keep the design's sample.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { useWorkspaceId, useWorkspaces } from '@/app/org/workspace'
import { LiveSso, connMeta, ssoQuery, toDomain, type Live, scimQuery } from './sso.api'
import { DESIGN_TOOLS, PreviewBar, usePreview } from '@/app/ui-kit/preview'
import { useToast } from '@/app/ui-kit/toast'
import { cx } from '@/app/ui-kit/cx'
import { AdminTop } from '../shell'
import './sso.css'
import { PROV, PROV_IDS, dayAfter, domainsFor, type Domain, type ProvId, type Proto } from './sso.data'
import { Domains } from './domains'
import { Connect, type Conn } from './connect'
import { Scim } from './scim'
import { Enforce } from './enforce'
import { Ok } from './icons'

const STATES = [
  ['filled', 'Set up'],
  ['fresh', 'Not set up'],
  ['error', 'Something failed'],
  ['loading', 'Loading'],
] as const
type View = (typeof STATES)[number][0]
type Ready = Exclude<View, 'loading'>

const OKTA_META = 'SAML 2.0 · connected Sep 4 by Akashdeep · certificate valid until Aug 14, 2027'

export function SsoPage() {
  const [state, setState] = usePreview(STATES)
  const [view, setView] = useState<View>(state === 'filled' ? 'loading' : state)
  const loaded = useRef(false)
  const [toastNode, toast] = useToast()

  // What each state starts from (the design's setState).
  const [doms, setDoms] = useState<Domain[]>(() => (DESIGN_TOOLS ? domainsFor('filled') : []))
  const [conn, setConn] = useState<Conn | null>(DESIGN_TOOLS ? { prov: 'okta', meta: OKTA_META } : null)
  const [proto, setProto] = useState<Proto>('saml')
  const [failNext, setFailNext] = useState(false)
  const [scim, setScim] = useState(true)
  const [grace, setGrace] = useState(12)
  const [enforced, setEnforced] = useState(false)
  /** Bumped by each state, so every section starts over. */
  const [resetN, setResetN] = useState(0)
  const [ready, setReady] = useState<Ready>('filled')
  const qc = useQueryClient()
  const wsId = useWorkspaceId()
  const isLive = state === 'filled' && !!wsId
  const ws = wsId ?? ''
  const wsName = useWorkspaces().current?.name ?? ''
  const q = useQuery({ ...ssoQuery(ws), enabled: isLive })
  const live = useMemo<Live | null>(
    () => (isLive && q.data ? { ws, name: wsName, data: q.data, refresh: () => void qc.invalidateQueries({ queryKey: ['workspace', ws, 'sso'] }) } : null),
    [isLive, ws, wsName, q.data, qc],
  )
  // Live: the steps start from the server's state once it's loaded.
  const liveOnce = useRef(false)
  useEffect(() => {
    if (!isLive) return
    if (!live) return setView('loading')
    if (liveOnce.current) {
      setDoms(live.data.domains.map(toDomain))
      return
    }
    liveOnce.current = true
    const c = live.data.connection
    const prov: ProvId = PROV_IDS.includes(c?.provider as ProvId) ? (c!.provider as ProvId) : 'other'
    setView('filled')
    // After the state effect below has drawn Filled.
    setTimeout(() => {
      setDoms(live.data.domains.map(toDomain))
      setConn(c && c.enabled ? { prov, meta: connMeta(c) } : null)
      setProto(c?.protocol === 'oidc' ? 'oidc' : 'saml')
      setFailNext(false)
      setScim(false)
      setGrace(0)
      setResetN((n) => n + 1)
      // Back from a test sign-in at the provider.
      const t = new URLSearchParams(location.search).get('test')
      if (t) {
        const email = c?.testClaims?.[c.mapping?.email ?? 'email'] ?? c?.testClaims?.NameID
        toast(t === 'ok' && !c?.testError ? `Test sign-in worked: ${String(email ?? 'the claims')} came back.` : `Test sign-in failed: ${c?.testError ?? 'the provider refused it'}`)
        history.replaceState(null, '', location.pathname + location.hash)
      }
    }, 0)
  }, [isLive, live, toast])

  // The first time "Set up" opens, the design shows the skeleton for a moment,
  // then scrolls to the section in the address (#scim…).
  useEffect(() => {
    // Outside development the page waits for the live workspace; it never draws the sample.
    if (isLive || !DESIGN_TOOLS) {
      loaded.current = true
      return
    }
    if (state === 'filled' && !loaded.current) {
      setView('loading')
      const t = setTimeout(() => {
        loaded.current = true
        setView('filled')
        const id = location.hash.slice(1)
        if (id) setTimeout(() => document.getElementById(id)?.scrollIntoView({ block: 'start' }), 50)
      }, 600)
      return () => clearTimeout(t)
    }
    loaded.current = true
    setView(state)
  }, [state, isLive])

  useEffect(() => {
    if (view === 'loading') return
    const fresh = view === 'fresh'
    // Live, the effect above fills these from the server right after.
    setDoms(isLive ? [] : domainsFor(view))
    setConn(fresh || isLive ? null : { prov: 'okta', meta: OKTA_META })
    setProto('saml')
    setFailNext(view === 'error')
    setScim(!fresh)
    setGrace(fresh ? 0 : 12)
    setEnforced(false)
    setReady(view)
    setResetN((n) => n + 1)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view])

  const loading = view === 'loading'
  const sso = !!conn
  // The SCIM tile: when the provider last sent anything.
  const scimQ = useQuery({ ...scimQuery(ws), enabled: isLive })
  const lastScim = scimQ.data?.log.find((l) => l.request)?.at
  const scimLine = lastScim ? `Synced ${new Date(lastScim).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : 'On · nothing synced yet'
  const verified = doms.filter((d) => d.ok)
  const errD = doms.some((d) => d.err)

  const jump = (e: MouseEvent<HTMLAnchorElement>, id: string) => {
    e.preventDefault()
    document.getElementById(id)?.scrollIntoView({ block: 'start' })
    history.replaceState(history.state, '', location.search + '#' + id)
  }

  type StepState = '' | 'done' | 'sched' | 'err'
  const steps: [string, string, StepState, ReactNode][] = loading
    ? [
        ['domains', 'Verify your domain', '', null],
        ['connect', 'Connect sign-in', '', null],
        ['scim', 'Provision with SCIM', '', null],
        ['enforce', 'Enforce', '', null],
      ]
    : [
        [
          'domains',
          'Verify your domain',
          errD ? 'err' : verified.length ? 'done' : '',
          verified.length ? verified.map((d) => d.n).join(', ') + (doms.length > verified.length ? ' · 1 waiting' : '') : errD ? 'Record has the wrong value' : 'Add a TXT record',
        ],
        [
          'connect',
          'Connect sign-in',
          sso ? (failNext ? 'err' : 'done') : '',
          sso ? (failNext ? `Certificate changed in ${PROV[conn.prov].n}` : PROV[conn.prov].n + ' · ' + (proto === 'saml' ? 'SAML' : 'OIDC')) : 'Not connected',
        ],
        ['scim', 'Provision with SCIM', sso && scim ? 'done' : '', sso ? (scim ? (live ? scimLine : 'Synced 4 minutes ago') : 'Off') : 'Needs sign-in first'],
        [
          'enforce',
          'Enforce',
          enforced ? 'done' : sso && grace ? 'sched' : '',
          enforced ? `${conn ? PROV[conn.prov].n : 'Company sign-in'} only` : sso ? (grace ? 'Scheduled for ' + (live ? new Date(Date.now() + grace * 86_400_000).toLocaleDateString('en-US', { month: 'long', day: 'numeric' }) : dayAfter(grace)) : 'Not scheduled') : 'Needs sign-in first',
        ],
      ]

  return (
    <div className="wrap pg-sso">
      <AdminTop>
        <Link className="btn" to="/docs">
          Setup guide
        </Link>
      </AdminTop>
      <div className="phead">
        <div className="tx">
          <h1>Single sign-on</h1>
          <p>Who can get into {live ? wsName || 'this workspace' : 'Kirana Labs'}, and how. Prove you own your domain, connect your identity provider, let it add and remove people for you, then make it the only way in.</p>
        </div>
      </div>

      <nav className="path" aria-label="Setup steps">
        {steps.map(([id, label, st, sub], i) => (
          <a key={id} className={cx('pstep', st)} href={'#' + id} onClick={(e) => jump(e, id)}>
            <span className="n">{st === 'done' ? <Ok /> : st === 'err' ? '!' : i + 1}</span>
            <span>
              <b>{label}</b>
              <small>{loading ? <span className="sk" style={{ display: 'inline-block', height: 10, width: 90 }} /> : sub}</small>
            </span>
          </a>
        ))}
      </nav>

      <LiveSso.Provider value={live}>
      <Domains key={'d' + resetN} doms={doms} setDoms={setDoms} loading={loading} toast={toast} />
      <Connect
        key={'c' + resetN}
        conn={conn}
        setConn={setConn}
        proto={proto}
        setProto={setProto}
        failNext={failNext}
        setFailNext={setFailNext}
        loading={loading}
        wizard0={ready !== 'filled'}
        toast={toast}
      />
      <Scim key={'s' + resetN} sso={sso} on={scim} setOn={setScim} loading={loading} failed={ready === 'error'} toast={toast} />
      <Enforce
        key={'e' + resetN}
        grace={grace}
        setGrace={setGrace}
        enforced={enforced}
        setEnforced={setEnforced}
        ready={sso && verified.length > 0}
        domOk={verified.length > 0}
        loading={loading}
        toast={toast}
      />

      </LiveSso.Provider>
      <PreviewBar states={STATES} value={state} onChange={setState} />
      {toastNode}
    </div>
  )
}
