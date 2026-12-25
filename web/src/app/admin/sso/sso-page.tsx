// /admin/sso: who can get into the workspace, and how. Four steps on one
// page: verify the domain, connect the identity provider, let it provision
// people with SCIM, then enforce it. Sample data; nothing is sent anywhere.
import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { PreviewBar, usePreview } from '@/app/ui-kit/preview'
import { useToast } from '@/app/ui-kit/toast'
import { cx } from '@/app/ui-kit/cx'
import { AdminTop } from '../shell'
import './sso.css'
import { PROV, dayAfter, domainsFor, type Domain, type Proto } from './sso.data'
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
  const [doms, setDoms] = useState<Domain[]>(() => domainsFor('filled'))
  const [conn, setConn] = useState<Conn | null>({ prov: 'okta', meta: OKTA_META })
  const [proto, setProto] = useState<Proto>('saml')
  const [failNext, setFailNext] = useState(false)
  const [scim, setScim] = useState(true)
  const [grace, setGrace] = useState(12)
  const [enforced, setEnforced] = useState(false)
  /** Bumped by each state, so every section starts over. */
  const [resetN, setResetN] = useState(0)
  const [ready, setReady] = useState<Ready>('filled')

  // The first time "Set up" opens, the design shows the skeleton for a moment,
  // then scrolls to the section in the address (#scim…).
  useEffect(() => {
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
  }, [state])

  useEffect(() => {
    if (view === 'loading') return
    const fresh = view === 'fresh'
    setDoms(domainsFor(view))
    setConn(fresh ? null : { prov: 'okta', meta: OKTA_META })
    setProto('saml')
    setFailNext(view === 'error')
    setScim(!fresh)
    setGrace(fresh ? 0 : 12)
    setEnforced(false)
    setReady(view)
    setResetN((n) => n + 1)
  }, [view])

  const loading = view === 'loading'
  const sso = !!conn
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
          sso ? (failNext ? 'Certificate changed in Okta' : PROV[conn.prov].n + ' · ' + (proto === 'saml' ? 'SAML' : 'OIDC')) : 'Not connected',
        ],
        ['scim', 'Provision with SCIM', sso && scim ? 'done' : '', sso ? (scim ? 'Synced 4 minutes ago' : 'Off') : 'Needs sign-in first'],
        [
          'enforce',
          'Enforce',
          enforced ? 'done' : sso && grace ? 'sched' : '',
          enforced ? 'Okta only' : sso ? (grace ? 'Scheduled for ' + dayAfter(grace) : 'Not scheduled') : 'Needs sign-in first',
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
          <p>Who can get into Kirana Labs, and how. Prove you own your domain, connect your identity provider, let it add and remove people for you, then make it the only way in.</p>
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

      <PreviewBar states={STATES} value={state} onChange={setState} />
      {toastNode}
    </div>
  )
}
