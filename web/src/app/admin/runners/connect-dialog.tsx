// "Connect a runner pool": three steps. 1 where the runners live, the pool's
// name and region; 2 the install command with a one-time join token (sealed
// once you continue); 3 listening for the first runner to check in.
// Also opened from a pool's "Install command", straight at step 2.
// Sample only: the token is made up in the page and nothing is sent.
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { cx, reducedMotion } from '@/app/ui-kit/cx'
import { NAME } from '@/lib/brand'
import { CloudMark } from './pools'
import { CLOUD, CLOUDS, REGION_OPTS, TOOLS, installCommand, newToken, type Cloud, type Pool } from './runners.data'

const CHECK = (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <path d="M3.5 8.5l3 3 6-7" />
  </svg>
)
const COPY_ICON = (
  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
    <rect x="5" y="5" width="8.5" height="8.5" rx="2" />
    <path d="M3 10.5V3.5a1 1 0 011-1h6.5" />
  </svg>
)

export interface Connected {
  name: string
  cloud: Cloud
  region: string
  existing: boolean
}

interface Flow {
  step: 1 | 2 | 3
  name: string
  region: string
  existing: boolean
  sealed: boolean
  ok: boolean
}

/** `request` opens the dialog: a counter bumped by the page, with the pool for "Install command". */
export function ConnectDialog({
  request,
  taken,
  onConnected,
  toast,
  live,
}: {
  request: { n: number; pool?: Pool }
  taken: string[]
  onConnected: (c: Connected) => void
  toast: (msg: string) => void
  /** The live workspace: the pool and its one-time join token come from the server, and the wait ends when a runner registers. */
  live?: { create: (name: string, cloud: Cloud, region: string) => Promise<string>; token: (pool: string) => Promise<string>; checkedIn: (pool: string) => Promise<boolean> }
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [cloud, setCloud] = useState<Cloud>('aws')
  const [tool, setTool] = useState(0)
  const [token, setToken] = useState('')
  const [flow, setFlow] = useState<Flow>({ step: 1, name: '', region: '', existing: false, sealed: false, ok: false })
  const [nameIn, setNameIn] = useState('')
  const [regionIn, setRegionIn] = useState(REGION_OPTS.aws[0]!)
  const [bad, setBad] = useState(false)
  const [copied, setCopied] = useState<'cmd' | 'tok' | null>(null)
  const poll = useRef<ReturnType<typeof setTimeout>>(undefined)
  const copyT = useRef<ReturnType<typeof setTimeout>>(undefined)
  const live2 = useRef({ flow, cloud, onConnected, srv: live })
  live2.current = { flow, cloud, onConnected, srv: live }
  useEffect(() => () => (clearTimeout(poll.current), clearTimeout(copyT.current)), [])

  // Open on each new request.
  useEffect(() => {
    if (!request.n) return
    clearTimeout(poll.current)
    const p = request.pool
    setTool(0)
    setBad(false)
    if (p) {
      setCloud(p.c)
      if (live) {
        setToken('')
        live.token(p.id).then(setToken, (e: unknown) => toast(e instanceof Error ? e.message : 'No join token right now. Try again.'))
      } else setToken(newToken())
      setFlow({ step: 2, name: p.id, region: p.where, existing: true, sealed: false, ok: false })
    } else {
      setCloud('aws')
      setNameIn('')
      setRegionIn(REGION_OPTS.aws[0]!)
      setFlow({ step: 1, name: '', region: '', existing: false, sealed: false, ok: false })
    }
    if (!ref.current?.open) ref.current?.showModal()
  }, [request])

  const copy = (what: 'cmd' | 'tok', text: string) => {
    try {
      void navigator.clipboard.writeText(text)
    } catch {
      /* the page still shows Copied, as the design does */
    }
    setCopied(what)
    clearTimeout(copyT.current)
    copyT.current = setTimeout(() => setCopied(null), 1400)
  }

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (flow.step === 1) {
      // Read the fields themselves, so a value typed just before the click counts.
      const els = e.currentTarget.elements
      const n = ((els.namedItem('cName') as HTMLInputElement | null)?.value ?? nameIn).trim()
      const reg = (els.namedItem('cReg') as HTMLSelectElement | null)?.value ?? regionIn
      if (!/^[a-z0-9-]{3,30}$/.test(n) || taken.includes(n)) return setBad(true)
      if (live) {
        live.create(n, cloud, reg).then(
          (t) => {
            setToken(t)
            setFlow({ ...flow, step: 2, name: n, region: reg })
          },
          (err: unknown) => toast(err instanceof Error ? err.message : 'The pool wasn’t made. Try again.'),
        )
        return
      }
      setToken(newToken())
      setFlow({ ...flow, step: 2, name: n, region: reg })
      return
    }
    if (flow.step === 2) {
      if (!flow.sealed) return setFlow({ ...flow, sealed: true })
      setFlow({ ...flow, step: 3 })
      if (live) {
        // Listen for the first runner to register with the token.
        const listen = () =>
          live2.current.srv?.checkedIn(flow.name).then(
            (ok) => {
              if (!ok) return void (poll.current = setTimeout(listen, 5000))
              const f = { ...live2.current.flow, ok: true }
              setFlow(f)
              if (!ref.current?.open) live2.current.onConnected({ name: f.name, cloud: live2.current.cloud, region: f.region, existing: f.existing })
            },
            () => void (poll.current = setTimeout(listen, 10000)),
          )
        poll.current = setTimeout(listen, 5000)
        return
      }
      poll.current = setTimeout(
        () => {
          const f = { ...live2.current.flow, ok: true }
          setFlow(f)
          // Closed while listening: the pool appears as soon as the runner checks in.
          if (!ref.current?.open) live2.current.onConnected({ name: f.name, cloud: live2.current.cloud, region: f.region, existing: f.existing })
        },
        reducedMotion() ? 50 : 3200,
      )
      return
    }
    if (flow.ok) {
      ref.current?.close()
      onConnected({ name: flow.name, cloud, region: flow.region, existing: flow.existing })
    }
  }

  const tools = TOOLS[cloud]
  const toolName = tools[tool]!
  const sealedTok = '••••••••••••' + token.slice(-4)
  const parts = installCommand(toolName, cloud, flow.name, flow.region || REGION_OPTS[cloud][0]!, token)
  const plain = parts.map((p) => (typeof p === 'string' ? p : 'k' in p ? p.k : flow.sealed ? sealedTok : p.t)).join('')
  const title = flow.step === 1 ? 'Connect a runner pool' : flow.step === 2 ? (flow.existing ? 'Add runners to ' : 'Install ') + flow.name : flow.ok ? 'Runner checked in' : 'Waiting for the first runner'

  return (
    <dialog
      ref={ref}
      className="wide"
      aria-labelledby="dcH"
      onClose={() => {
        if (live2.current.flow.step === 3 && !live2.current.flow.ok) toast(`Still listening. ${live2.current.flow.name} appears when a runner checks in.`)
      }}
    >
      <form method="dialog" onSubmit={submit} noValidate>
        <div className="dh">
          <div className="steps3">
            {['1 Where', '2 Install', '3 First runner'].map((s, i) => (
              <span key={s} className={cx(i === flow.step - 1 && 'on')}>
                {s}
              </span>
            ))}
          </div>
          <h3 id="dcH" style={{ marginTop: 10 }}>
            {title}
          </h3>
          <p>Runners run in your account. You pay your cloud for them; {NAME} doesn't charge extra for hours on company runners.</p>
        </div>
        <div className="db">
          {flow.step === 1 && (
            <>
              <div className="fld">
                <span className="lb">Where the runners live</span>
                <div className="where" role="radiogroup" aria-label="Where">
                  {CLOUDS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className="wh"
                      role="radio"
                      aria-checked={c === cloud}
                      onClick={() => {
                        setCloud(c)
                        setTool(0)
                        setRegionIn(REGION_OPTS[c][0]!)
                      }}
                    >
                      <CloudMark c={c} sm />
                      {CLOUD[c]}
                    </button>
                  ))}
                </div>
              </div>
              <div className="f2">
                <div className="fld">
                  <label htmlFor="cName">Pool name</label>
                  <input
                    className={cx('inp mono', bad && 'bad')}
                    id="cName"
                    name="cName"
                    placeholder="e.g. hyd-prod"
                    autoComplete="off"
                    value={nameIn}
                    onChange={(e) => setNameIn(e.target.value)}
                  />
                  <span className="hint">Lowercase letters, numbers and dashes.</span>
                  {bad && <span className="err">Use 3 to 30 lowercase letters, numbers and dashes, not already taken.</span>}
                </div>
                <div className="fld">
                  <label htmlFor="cReg">{cloud === 'own' ? 'Location' : 'Region'}</label>
                  <select className="sel" id="cReg" name="cReg" value={regionIn} onChange={(e) => setRegionIn(e.target.value)}>
                    {REGION_OPTS[cloud].map((o) => (
                      <option key={o}>{o}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="warnbox" style={{ background: 'var(--bluebg)', color: 'var(--blue)' }}>
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" style={{ marginTop: 1 }} aria-hidden>
                  <circle cx="8" cy="8" r="6" />
                  <path d="M8 7v4M8 5v.1" />
                </svg>
                <span>Each runner needs 4 CPUs and 16 GB of memory per two tasks, and outbound HTTPS only.</span>
              </div>
            </>
          )}
          {flow.step === 2 && (
            <>
              <p style={{ color: 'var(--soft)', fontSize: 13.5 }}>
                Run this {cloud === 'own' ? 'on each server' : `from a machine signed in to your ${CLOUD[cloud]} account`}. The join token lets runners join{' '}
                <b className="mono" style={{ fontWeight: 500 }}>
                  {flow.name}
                </b>{' '}
                and nothing else.
              </p>
              <div className="code">
                <div className="ctb" role="tablist">
                  {tools.map((t, i) => (
                    <button key={t} type="button" className={cx('btn sm', i !== tool && 'ghost')} role="tab" aria-selected={i === tool} onClick={() => setTool(i)}>
                      {t}
                    </button>
                  ))}
                  <span className="sp" />
                  <button type="button" className="btn sm ghost" onClick={() => copy('cmd', plain)}>
                    {copied === 'cmd' ? (
                      'Copied'
                    ) : (
                      <>
                        {COPY_ICON}
                        Copy
                      </>
                    )}
                  </button>
                </div>
                <pre>
                  {parts.map((p, i) =>
                    typeof p === 'string' ? (
                      p
                    ) : 'k' in p ? (
                      <span key={i} className="k">
                        {p.k}
                      </span>
                    ) : flow.sealed ? (
                      sealedTok
                    ) : (
                      <span key={i} className="t">
                        {p.t}
                      </span>
                    ),
                  )}
                </pre>
              </div>
              <div className="tok">
                {flow.sealed && (
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
                    <rect x="3" y="7" width="10" height="7" rx="2" />
                    <path d="M5.5 7V5a2.5 2.5 0 015 0v2" />
                  </svg>
                )}
                <code>{flow.sealed ? '••••••••••••••••' + token.slice(-4) : token}</code>
                <span className={cx('tag', !flow.sealed && 'warn')}>{flow.sealed ? 'Sealed' : 'Shown once'}</span>
                {!flow.sealed && (
                  <button type="button" className="btn sm" onClick={() => copy('tok', token)}>
                    {copied === 'tok' ? 'Copied' : 'Copy token'}
                  </button>
                )}
              </div>
              <small className="muted" style={{ fontSize: 12.5 }}>
                {flow.sealed
                  ? 'The token is sealed. If you lose it, open Install command again for a new one; the old one stops working.'
                  : 'Copy it now. When you continue it is sealed for good. It expires in 24 hours if no runner uses it.'}
              </small>
            </>
          )}
          {flow.step === 3 && (
            <>
              <div className="listen">
                <span className={cx('pulse', flow.ok && 'ok')}>
                  {flow.ok ? (
                    CHECK
                  ) : (
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
                      <rect x="2" y="2.5" width="12" height="4.5" rx="1.4" />
                      <rect x="2" y="9" width="12" height="4.5" rx="1.4" />
                    </svg>
                  )}
                </span>
                <span>
                  {flow.ok ? (
                    <>
                      <b>{flow.name}-01 checked in.</b>
                      <small>from 10.40.12.7 · version 2.14.0 · 8 CPUs · 32 GB · 4 task slots</small>
                    </>
                  ) : (
                    <>
                      <b>Listening for runners in {flow.name}…</b>
                      <small>Most runners check in within two minutes of the command finishing.</small>
                    </>
                  )}
                </span>
              </div>
              {flow.ok && (
                <div className="okbox">
                  {CHECK}
                  <span>It reached GitHub, your model providers and our control host. It answered a test sandbox with no network, as it should. Choose which repositories use it below.</span>
                </div>
              )}
            </>
          )}
        </div>
        <div className="df">
          <span className="lft">{flow.step === 3 && !flow.ok ? 'You can close this. The pool appears as soon as a runner checks in.' : ''}</span>
          {/* As the design draws it: no Cancel while listening (Escape still closes). */}
          {flow.step !== 3 && (
            <button type="button" className="btn" onClick={() => ref.current?.close('cancel')}>
              Cancel
            </button>
          )}
          <button type="submit" className="btn pri" value="go" disabled={flow.step === 3 && !flow.ok}>
            {flow.step === 1 ? 'Next' : flow.step === 2 ? (flow.sealed ? 'Listen for runners' : 'I’ve copied it') : flow.ok ? 'Done' : 'Waiting…'}
          </button>
        </div>
      </form>
    </dialog>
  )
}
