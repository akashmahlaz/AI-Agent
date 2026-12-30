// Step 2: the connected identity provider, and the five-step setup that
// connects one: pick the provider, make the app there, paste back what it
// gives, map the details, then test the whole round trip with your own
// account (the design's special moment).
import { useEffect, useRef, useState } from 'react'
import { NAME } from '@/lib/brand'
import { getUser } from '@/lib/api'
import { G } from '@/app/org/data'
import { Seg } from '@/app/ui-kit/controls'
import { cx } from '@/app/ui-kit/cx'
import { CLIENT_ID, PROV, PROV_IDS, spValues, type ProvId, type Proto } from './sso.data'
import { CopyField, useTimers } from './parts'
import { errText } from '@/app/org/api'
import { connMeta, ssoApi, useLiveSso } from './sso.api'
import { Arrow, Ok, Person, ProvLogo, Rich, Tick, Warn } from './icons'

/** The provider in use, once connected. */
export interface Conn {
  prov: ProvId
  meta: string
}

interface Fields {
  meta: string
  cid: string
  sec: string
  iss: string
}
const fieldsFor = (prov: ProvId, configured: boolean): Fields =>
  configured ? { meta: PROV[prov].meta, cid: CLIENT_ID, sec: 'xxxxxxxxxxxxxxxx', iss: PROV[prov].issuer } : { meta: '', cid: '', sec: '', iss: '' }
const isFilled = (proto: Proto, f: Fields) => (proto === 'saml' ? /^https:\/\/\S+\.\S+/.test(f.meta) : !!(f.cid.trim() && f.sec.trim() && /^https:\/\/\S+/.test(f.iss)))

export function Connect({
  conn,
  setConn,
  proto,
  setProto,
  failNext,
  setFailNext,
  loading,
  wizard0,
  toast,
}: {
  conn: Conn | null
  setConn: (c: Conn) => void
  proto: Proto
  setProto: (p: Proto) => void
  failNext: boolean
  setFailNext: (v: boolean) => void
  loading: boolean
  /** Whether the setup starts open. */
  wizard0: boolean
  toast: (msg: string) => void
}) {
  const live = useLiveSso()
  const si = live?.data.signIns
  const lc = live?.data.connection
  const [prov, setProv] = useState<ProvId>(() => (lc && PROV_IDS.includes(lc.provider as ProvId) ? (lc.provider as ProvId) : 'okta'))
  const [configured, setConfigured] = useState(!!conn)
  // Live: the saved setup (the secret is never sent back; empty keeps it).
  const [fields, setFields] = useState<Fields>(() => (live ? { meta: lc?.metadataUrl ?? '', cid: lc?.clientId ?? '', sec: '', iss: lc?.protocol === 'oidc' ? lc.issuer : '' } : fieldsFor('okta', !!conn)))
  const [metaRead, setMetaRead] = useState(false)
  /** A metadata file someone picked, in place of an address. */
  const [file, setFile] = useState<{ name: string; text: string } | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const [bad, setBad] = useState<keyof Fields | null>(null)
  const [wizard, setWizard] = useState(wizard0)
  /** Bumped whenever the setup redraws, which resets the round trip. */
  const [tripKey, setTripKey] = useState(0)
  /** Bumped by "Test sign-in" on the connected card, which runs the test. */
  const [runNow, setRunNow] = useState(0)
  const refs = { meta: useRef<HTMLInputElement>(null), cid: useRef<HTMLInputElement>(null), sec: useRef<HTMLInputElement>(null), iss: useRef<HTMLInputElement>(null) }
  const w5 = useRef<HTMLDivElement>(null)
  const wizRef = useRef<HTMLDivElement>(null)

  const p = PROV[prov]
  const pn = prov === 'other' ? 'your provider' : p.n
  const hopName = prov === 'other' ? 'Your provider' : p.n.replace('Microsoft ', '')
  const savedSaml = proto === 'saml' && lc?.protocol === 'saml' && fields.meta === (lc.metadataUrl ?? '')
  const filled = isFilled(proto, fields) || (proto === 'saml' && !!file) || savedSaml || (!!lc?.secretSet && proto === 'oidc' && !!fields.cid.trim() && /^https:\/\/\S+/.test(fields.iss))
  const user = getUser()

  /** The design's drawWizard after a provider or protocol change: start the setup over. */
  const redraw = (nextProv: ProvId) => {
    setConfigured(false)
    setFields(fieldsFor(nextProv, false))
    setMetaRead(false)
    setFile(null)
    setBad(null)
    setTripKey((k) => k + 1)
  }
  const pickProv = (k: ProvId) => {
    setProv(k)
    redraw(k)
  }
  const pickProto = (k: Proto) => {
    setProto(k)
    redraw(prov)
  }
  const edit = (k: keyof Fields, v: string) => {
    setConfigured(false)
    setFields((f) => ({ ...f, [k]: v }))
  }

  const turnOn = () => {
    if (live) {
      ssoApi.enable(live.ws, true).then(
        () => {
          live.refresh()
          setConfigured(true)
          setConn({ prov, meta: lc ? connMeta(lc) : '' })
          setWizard(false)
          toast(p.n + ' sign-in is on. Password and GitHub still work until you enforce it.')
        },
        (e) => toast(errText(e)),
      )
      return
    }
    setConfigured(true)
    setConn({ prov, meta: (proto === 'saml' ? 'SAML 2.0' : 'OpenID Connect') + ' · connected just now by ' + (user?.name || 'you') })
    setWizard(false)
    toast(p.n + ' sign-in is on. Password and GitHub still work until you enforce it.')
  }
  const toggleEdit = () => {
    const open = !wizard
    setWizard(open)
    if (open) setTimeout(() => wizRef.current?.scrollIntoView({ block: 'nearest' }), 0)
  }
  const testFromCard = () => {
    setWizard(true)
    setTimeout(() => w5.current?.scrollIntoView({ block: 'center' }), 0)
    setTimeout(() => setRunNow((n) => n + 1), 400)
  }
  /** Run pressed with step 3 empty: mark the first missing field. */
  const needFill = () => {
    const f: keyof Fields = proto === 'saml' ? 'meta' : fields.cid.trim() ? (fields.sec.trim() ? 'iss' : 'sec') : 'cid'
    setBad(f)
    refs[f].current?.focus()
  }

  const steps = [true, true, filled, filled, false]
  const num = (i: number) => (steps[i] ? <Ok /> : i + 1)
  const inp = (k: keyof Fields) => cx('inp mono', bad === k && 'bad')

  return (
    <section className="sec" id="connect" aria-labelledby="hCon">
      <div className="shead">
        <div className="tx">
          <h2 id="hCon">
            <span className="k">2</span>Single sign-on
          </h2>
          <p>People sign in with the account your company already manages. When someone leaves, turning them off in your identity provider turns them off here.</p>
        </div>
      </div>
      <div className={cx('card', (loading || !conn) && 'hidden')}>
        <div className="conn">
          <span className="plogo">
            <ProvLogo id={conn?.prov ?? 'okta'} />
          </span>
          <span>
            <b>
              <span>{PROV[conn?.prov ?? 'okta'].n}</span>
              <span className="tag ok">
                <i />
                Connected
              </span>
            </b>
            <small>{conn?.meta}</small>
          </span>
          <span className="rc">
            <button type="button" className="btn" onClick={testFromCard}>
              Test sign-in
            </button>
            <button type="button" className="btn ghost" onClick={toggleEdit}>
              {wizard ? 'Close setup' : 'Edit setup'}
            </button>
          </span>
        </div>
        {/* Live: this week's company sign-ins, from the audit log; the session length from Security. */}
        <div className="cstats">
          <div>
            <small>Signed in this week</small>
            <b>{si ? `${si.people ?? 0} ${si.people === 1 ? 'person' : 'people'}` : '44 people'}</b>
          </div>
          <div>
            <small>Last sign-in</small>
            <b>{si ? (si.last ? agoShort(si.last) : 'Not yet') : '3 min ago'}</b>
          </div>
          <div>
            <small>Failed this week</small>
            <b>{si ? (si.failed ? `${si.failed}${si.why ? ` · ${si.why.length > 28 ? si.why.slice(0, 27) + '\u2026' : si.why}` : ''}` : 'None') : '2 · wrong group'}</b>
          </div>
          <div>
            <small>Session length</small>
            <b>{si ? (si.maxHours ? (si.maxHours >= 24 ? `${Math.round(si.maxHours / 24)} days` : `${si.maxHours} hours`) : 'No limit') : '12 hours'}</b>
          </div>
        </div>
      </div>
      <div className={cx('card', (loading || !wizard) && 'hidden')} ref={wizRef}>
        <div className={cx('ws', steps[0] && 'done')}>
          <span className="wn">{num(0)}</span>
          <div>
            <h4>Choose your identity provider</h4>
            <p>We tailor every step below to it.</p>
            <div className="provs" role="radiogroup" aria-label="Identity provider">
              {PROV_IDS.map((k) => (
                <button key={k} type="button" className="prov" role="radio" aria-checked={k === prov} onClick={() => pickProv(k)}>
                  <span className="plogo">
                    <ProvLogo id={k} />
                  </span>
                  {PROV[k].n}
                </button>
              ))}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 12, flexWrap: 'wrap' }}>
              <span className="muted" style={{ fontSize: 13 }}>
                Protocol
              </span>
              <Seg
                options={[
                  ['saml', 'SAML 2.0'],
                  ['oidc', 'OpenID Connect'],
                ]}
                value={proto}
                onChange={pickProto}
              />
              <span className="muted" style={{ fontSize: 12.5 }}>
                {proto === 'saml' ? 'SAML is what most IT teams expect.' : 'OpenID Connect is simpler if your team prefers it.'}
              </span>
            </div>
          </div>
        </div>
        <div className={cx('ws', steps[1] && 'done')}>
          <span className="wn">{num(1)}</span>
          <div>
            <h4>{prov === 'other' ? 'Create the app in your provider' : 'Create the app in ' + p.n}</h4>
            <p>{p.app}</p>
            <ol>
              {p.steps[proto].map((s) => (
                <li key={s}>
                  <Rich text={s} />
                </li>
              ))}
            </ol>
            <div className="kv">
              {(live
                ? ((proto === 'oidc'
                    ? [['Sign-in redirect URI', live.data.redirectUri], ['Sign-out redirect URI', live.data.signOutUri]]
                    : [['Single sign-on URL', live.data.samlAcs], ['Audience (Entity ID)', live.data.samlEntityId], ['Our metadata', live.data.samlEntityId + '/saml/metadata']]) as [string, string][])
                : spValues(proto)
              ).map(([k, v]) => (
                <Kv key={k} k={k} v={v} />
              ))}
            </div>
          </div>
        </div>
        <div className={cx('ws', steps[2] && 'done')}>
          <span className="wn">{num(2)}</span>
          <div>
            <h4>Paste what {pn} gives you back</h4>
            <p>
              {proto === 'saml'
                ? 'The metadata URL carries the sign-in address and the signing certificate. We re-read it daily, so certificate changes don\u2019t break sign-in.'
                : 'Keep the client secret somewhere safe. We store it encrypted and never show it again.'}
            </p>
            <form noValidate className="fgrid" onSubmit={(e) => e.preventDefault()}>
              {proto === 'saml' ? (
                <div className="fld" style={{ gridColumn: '1/-1' }}>
                  <label htmlFor="fMeta">Metadata URL</label>
                  <input ref={refs.meta} className={inp('meta')} id="fMeta" placeholder={'https://\u2026/metadata'} autoComplete="off" value={fields.meta} onChange={(e) => { setFile(null); edit('meta', e.target.value) }} />
                  {live && (
                    <input
                      ref={fileRef}
                      type="file"
                      hidden
                      accept=".xml,application/xml,text/xml"
                      aria-label="Metadata file"
                      onChange={(e) => {
                        const f = e.target.files?.[0]
                        e.target.value = ''
                        if (!f) return
                        if (f.size > 1024 * 1024) return toast('That file is too large to be one provider’s metadata.')
                        f.text().then((text) => {
                          setConfigured(false)
                          setBad(null)
                          setFields((x) => ({ ...x, meta: '' }))
                          setFile({ name: f.name, text })
                        })
                      }}
                    />
                  )}
                  <span className="hint">
                    {file ? (
                      file.name + ' is ready. Run the test to use it.'
                    ) : savedSaml && lc?.certificateUntil ? (
                      'Saved. The signing certificate is valid until ' + new Date(lc.certificateUntil).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
                    ) : metaRead ? (
                      'Read kirana-idp-metadata.xml · certificate valid until Aug 14, 2027'
                    ) : (
                      <>
                        Or{' '}
                        <button
                          type="button"
                          style={{ textDecoration: 'underline', textUnderlineOffset: 3, color: 'var(--soft)' }}
                          onClick={() => {
                            if (live) return fileRef.current?.click()
                            setFields((f) => ({ ...f, meta: p.meta || 'https://idp.kirana.example/metadata.xml' }))
                            setMetaRead(true)
                          }}
                        >
                          upload the metadata file
                        </button>
                        .
                      </>
                    )}
                  </span>
                </div>
              ) : (
                <>
                  <div className="fld">
                    <label htmlFor="fCid">Client ID</label>
                    <input ref={refs.cid} className={inp('cid')} id="fCid" placeholder={'0oa8x2\u2026'} autoComplete="off" value={fields.cid} onChange={(e) => edit('cid', e.target.value)} />
                  </div>
                  <div className="fld">
                    <label htmlFor="fSec">Client secret</label>
                    <input ref={refs.sec} className={inp('sec')} id="fSec" type="password" placeholder="Paste the secret" autoComplete="off" value={fields.sec} onChange={(e) => edit('sec', e.target.value)} />
                  </div>
                  <div className="fld" style={{ gridColumn: '1/-1' }}>
                    <label htmlFor="fIss">Issuer URL</label>
                    <input ref={refs.iss} className={inp('iss')} id="fIss" placeholder={'https://\u2026'} autoComplete="off" value={fields.iss} onChange={(e) => edit('iss', e.target.value)} />
                    <span className="hint">
                      We find the rest from <code>/.well-known/openid-configuration</code>.
                    </span>
                  </div>
                </>
              )}
            </form>
          </div>
        </div>
        <div className={cx('ws', steps[3] && 'done')}>
          <span className="wn">{num(3)}</span>
          <div>
            <h4>Map the details we read</h4>
            <p>We only read these three. Groups decide which repositories each person's agents can open.</p>
            <div className="map">
              <span className="hd">From {pn}</span>
              <span />
              <span className="hd">In {NAME}</span>
              {(
                [
                  [proto === 'saml' ? 'NameID' : 'email', 'Email (who they are)'],
                  [proto === 'saml' ? 'firstName lastName' : 'name', 'Display name'],
                  ['groups', 'Groups \u2192 repositories'],
                ] as const
              ).map(([a, b]) => (
                <MapRow key={b} a={a} b={b} />
              ))}
            </div>
          </div>
        </div>
        <div className="ws" ref={w5}>
          <span className="wn">{num(4)}</span>
          <div>
            <h4>Test it with your own account</h4>
            <p>We send you through the whole sign-in and show exactly what came back. Nobody else is affected until you turn it on.</p>
            <Trip
              key={tripKey}
              prov={prov}
              hopName={hopName}
              proto={proto}
              filled={filled}
              failNext={failNext}
              runNow={runNow}
              canTurnOn={!(conn && configured)}
              onNeedFill={needFill}
              onStart={() => setBad(null)}
              onReread={() => setFailNext(false)}
              onTurnOn={turnOn}
              live={
                live
                  ? async () => {
                      if (proto === 'saml') await ssoApi.save(live.ws, { protocol: 'saml', provider: prov, metadataUrl: fields.meta.trim() || undefined, metadata: file?.text })
                      else await ssoApi.save(live.ws, { protocol: 'oidc', provider: prov, issuer: fields.iss.trim(), clientId: fields.cid.trim(), clientSecret: fields.sec.trim() || undefined })
                      return (await ssoApi.test(live.ws)).url
                    }
                  : undefined
              }
              liveTested={!!lc?.testedAt && !lc.testError}
            />
          </div>
        </div>
      </div>
    </section>
  )
}

function Kv({ k, v }: { k: string; v: string }) {
  return (
    <>
      <span>{k}</span>
      <CopyField value={v} />
    </>
  )
}

function MapRow({ a, b }: { a: string; b: string }) {
  return (
    <>
      <span className="a">{a}</span>
      <Arrow />
      <span className="b">{b}</span>
    </>
  )
}

type Hop = '' | 'on' | 'ok' | 'bad'
type Wire = '' | 'go' | 'back'
type Out = { kind: 'idle' } | { kind: 'text'; text: string } | { kind: 'need' } | { kind: 'fail' } | { kind: 'claims' }

/** The round trip: you → the provider → us and back, then what came back. */
function Trip({
  prov,
  hopName,
  proto,
  filled,
  failNext,
  runNow,
  canTurnOn,
  onNeedFill,
  onStart,
  onReread,
  onTurnOn,
  live,
  liveTested,
}: {
  prov: ProvId
  hopName: string
  proto: Proto
  filled: boolean
  failNext: boolean
  runNow: number
  canTurnOn: boolean
  onNeedFill: () => void
  onStart: () => void
  onReread: () => void
  onTurnOn: () => void
  /** Live: saves the setup and gives back the provider's sign-in page for a real test. */
  live?: () => Promise<string>
  /** Live: the last real test brought claims back. */
  liveTested?: boolean
}) {
  const liveTrip = useLiveSso()
  const [hops, setHops] = useState<{ you: Hop; idp: Hop; us: Hop }>({ you: '', idp: '', us: '' })
  const [wires, setWires] = useState<{ a: Wire; b: Wire }>({ a: '', b: '' })
  const [out, setOut] = useState<Out>({ kind: 'idle' })
  const [running, setRunning] = useState(false)
  const [label, setLabel] = useState<'run' | 'again' | 'reread'>('run')
  const [showOn, setShowOn] = useState(false)
  // Live: back from a real test that worked, it can be turned on.
  useEffect(() => {
    if (live && liveTested) {
      setHops({ you: 'ok', idp: 'ok', us: 'ok' })
      setOut({ kind: 'text', text: 'The last test sign-in worked. ' + (canTurnOn ? 'You can turn it on.' : 'It’s on.') })
      setLabel('again')
      if (canTurnOn) setShowOn(true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const { wait, clear } = useTimers()
  const user = getUser()
  const pn = hopName

  const reset = () => {
    clear()
    setHops({ you: '', idp: '', us: '' })
    setWires({ a: '', b: '' })
    setOut({ kind: 'idle' })
    setRunning(false)
    setLabel('run')
    setShowOn(false)
  }

  const run = async (fail: boolean) => {
    if (!filled) {
      reset()
      onNeedFill()
      setOut({ kind: 'need' })
      return
    }
    onStart()
    reset()
    setRunning(true)
    setHops({ you: 'on', idp: '', us: '' })
    setOut({ kind: 'text', text: 'Sending you to ' + pn + '\u2026' })
    setWires({ a: 'go', b: '' })
    if (live) {
      // A real round trip: off to the provider, back to this page with the result.
      try {
        const url = await live()
        await wait(600)
        location.assign(url)
      } catch (e) {
        setHops({ you: '', idp: '', us: 'bad' })
        setOut({ kind: 'text', text: e instanceof Error ? errText(e) || e.message : 'Something went wrong.' })
        setRunning(false)
        setLabel('again')
      }
      return
    }
    await wait(1000)
    setHops({ you: '', idp: 'on', us: '' })
    setOut({ kind: 'text', text: pn + ' checks your password and second factor\u2026' })
    await wait(1100)
    setHops({ you: '', idp: 'ok', us: '' })
    setOut({ kind: 'text', text: pn + ' signs the answer and sends you back\u2026' })
    setWires({ a: 'go', b: 'go' })
    await wait(1000)
    if (fail) {
      setHops({ you: '', idp: 'ok', us: 'bad' })
      setOut({ kind: 'fail' })
      setRunning(false)
      setLabel('reread')
      return
    }
    setHops({ you: 'ok', idp: 'ok', us: 'ok' })
    setWires({ a: 'back', b: 'go' })
    await wait(700)
    setOut({ kind: 'claims' })
    setRunning(false)
    setLabel('again')
    if (canTurnOn) setShowOn(true)
  }

  // "Test sign-in" on the connected card.
  const first = useRef(runNow)
  useEffect(() => {
    if (runNow !== first.current) void run(failNext)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runNow])

  const press = () => {
    if (label === 'reread') {
      onReread()
      void run(false)
    } else void run(failNext)
  }

  const gm = (g: 'platform' | 'security') => (
    <span className="gt" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 22, padding: '0 8px', borderRadius: 7, background: 'var(--chip)', fontSize: 12 }}>
      <i style={{ width: 7, height: 7, borderRadius: 2, background: G[g].c }} />
      {G[g].n}
    </span>
  )

  return (
    <div className="trip">
      <div className="hops">
        <div className={cx('hop', hops.you)}>
          <span className="hi">
            <Person />
          </span>
          You
        </div>
        <div className={cx('wire', wires.a)}>
          <i />
          <small>{proto === 'saml' ? 'SAML request' : 'authorize'}</small>
        </div>
        <div className={cx('hop', hops.idp)}>
          <span className="hi">
            <ProvLogo id={prov} />
          </span>
          <span>{hopName}</span>
        </div>
        <div className={cx('wire', wires.b)}>
          <i />
          <small>{proto === 'saml' ? 'signed assertion' : 'ID token'}</small>
        </div>
        <div className={cx('hop', hops.us)}>
          <span className="hi">
            <span className="mark" />
          </span>
          <span>{NAME}</span>
        </div>
      </div>
      {out.kind === 'idle' || out.kind === 'text' || out.kind === 'need' ? (
        <div className="muted" style={{ fontSize: 13, textAlign: 'center' }}>
          {out.kind === 'idle' ? (
            'Run the test to see the round trip.'
          ) : out.kind === 'text' ? (
            out.text
          ) : (
            <span style={{ color: 'var(--del)' }}>{proto === 'saml' ? 'Paste the metadata URL in step 3 first.' : 'Fill in the client ID, secret and issuer in step 3 first.'}</span>
          )}
        </div>
      ) : out.kind === 'fail' ? (
        <div>
          <div className="errbox" style={{ textAlign: 'left' }}>
            <Warn />
            <span>
              <b style={{ fontWeight: 500 }}>{pn} answered, but the signature didn{'\u2019'}t match.</b> The signing certificate in {pn} changed on Dec 20 and we still have the old one. Re-read the metadata, then test again. People already signed in are not affected.
            </span>
          </div>
        </div>
      ) : (
        <div>
          <div className="claims">
            <div className="chd">
              <Tick />
              <b>Signed in as {user?.name || user?.email || ''}</b>
              <span>· signature valid · clock difference 0.4s · took 2.1s</span>
            </div>
            <div className="crow">
              <span>Email</span>
              <code>{user?.email || ''}</code>
              <Arrow s={14} />
              <span>Matches your account</span>
            </div>
            <div className="crow">
              <span>Name</span>
              <code>{user?.name || user?.email || ''}</code>
              <Arrow s={14} />
              <span>{user?.name || user?.email || ''}</span>
            </div>
            <div className="crow">
              <span>Groups</span>
              <code>eng-platform, eng-security, all-staff</code>
              <Arrow s={14} />
              <span className="to">
                {gm('platform')}
                {gm('security')}
                <span className="muted" style={{ fontSize: 12 }}>
                  all-staff ignored
                </span>
              </span>
            </div>
          </div>
        </div>
      )}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
        <button type="button" className="btn pri" disabled={running} onClick={press}>
          {running ? (
            <>
              <span className="spin" />
              Testing
            </>
          ) : label === 'again' ? (
            'Test again'
          ) : label === 'reread' ? (
            'Re-read metadata and test again'
          ) : (
            'Run test sign-in'
          )}
        </button>
        <button type="button" className={cx('btn', !showOn && 'hidden')} onClick={onTurnOn}>
          Turn on for {liveTrip ? liveTrip.name || 'this workspace' : 'Kirana Labs'}
        </button>
      </div>
    </div>
  )
}

/** "3 min ago", "2 h ago", "Dec 20". */
function agoShort(iso: string) {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000))
  return m < 1 ? 'Just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}
