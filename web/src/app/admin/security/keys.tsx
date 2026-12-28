// "Customer-managed encryption key": our keys by default (with a form to
// bring your own), or your key in AWS KMS with a live round-trip test that
// shows a test value being locked, stored and unlocked by it. In the live
// workspace every part of it is the server's (GET/POST /workspaces/{id}/kms):
// connecting asks the key for a data key and re-seals the workspace's
// secrets with it, the test is a real Encrypt, store and Decrypt with its
// real timings, Rotate asks KMS for new material, and Stop re-seals with
// our keys. The other preview states keep the design's sample.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Dialog } from '@/app/ui-kit/dialog'
import { cx, reducedMotion } from '@/app/ui-kit/cx'
import { NAME } from '@/lib/brand'
import { ago } from '@/app/org/api'
import { kmsApi, kmsQuery, type ApiKms, type KmsTest } from './security.api'

type Hop = 'ok' | 'bad' | undefined
interface Test {
  hops: [Hop, Hop, Hop, Hop]
  wires: [boolean, boolean, boolean]
  times: [string, string, string]
  res: ReactNode
  bad: boolean
  running: boolean
  again: boolean
}
const idle = (bad: boolean): Test => ({
  hops: [undefined, undefined, undefined, undefined],
  wires: [false, false, false],
  times: ['—', '—', '—'],
  res: bad
    ? 'Last test at 09:12 failed: AWS KMS said AccessDeniedException. Someone changed the key policy or disabled the key.'
    : 'Last test 2 hours ago passed in 138 ms. We test it every hour.',
  bad,
  running: false,
  again: false,
})

const day = (iso: string, year = false) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}) }).format(new Date(iso))
const clock = (iso: string) => new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(new Date(iso))

/** The last-test line from the server's record. */
function lastLine(k: ApiKms | undefined): string {
  const t = k?.lastTest
  if (!t?.at) return 'Not tested yet. We test it every hour.'
  if (t.ok) return `Last test ${ago(t.at)} passed in ${t.ms ?? 0} ms. We test it every hour.`
  return `Last test at ${clock(t.at)} failed: AWS KMS said ${(t.error ?? '').split(':')[0]}. Someone changed the key policy or disabled the key.`
}

/** The key policy statement for this workspace: our account, only with this workspace's context. */
const livePolicy = (k: ApiKms) => `{
  "Sid": "Allow ${NAME} to use this key",
  "Effect": "Allow",
  "Principal": { "AWS": "${k.policy.principal ?? `arn:aws:iam::<${NAME}'s AWS account>:root`}" },
  "Action": ["kms:Encrypt", "kms:Decrypt", "kms:GenerateDataKey", "kms:GetKeyRotationStatus"],
  "Resource": "*",
  "Condition": { "StringEquals": { "kms:EncryptionContext:workspace": "${k.policy.context}" } }
}`

const POLICY = `{
  "Sid": "Allow ${NAME} to use this key",
  "Effect": "Allow",
  "Principal": { "AWS": "arn:aws:iam::000000000000:role/${NAME}-kirana-labs" },
  "Action": ["kms:Encrypt", "kms:Decrypt", "kms:GenerateDataKey"],
  "Resource": "*"
}`

export function EncryptionKey({ loading, fresh, error: sampleError, toast, ws }: { loading: boolean; fresh: boolean; error: boolean; toast: (msg: string) => void; ws?: string }) {
  const live = !!ws
  const qc = useQueryClient()
  const kq = useQuery({ ...kmsQuery(ws ?? ''), enabled: live })
  const k = kq.data
  const error = live ? k?.status === 'failing' : sampleError
  const [mode, setMode] = useState<'managed' | 'byok'>(fresh ? 'managed' : 'byok')
  const [form, setForm] = useState(false)
  const [arnBad, setArnBad] = useState<string | false>(false)
  const [rot, setRot] = useState(false)
  const [t, setT] = useState<Test>(() => idle(error))
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  const arn = useRef<HTMLInputElement>(null)
  const prov = useRef<HTMLSelectElement>(null)
  useEffect(() => () => timers.current.forEach(clearTimeout), [])
  // The live workspace: its key decides the view, and the last test line is its own.
  useEffect(() => {
    if (!live || !k) return
    setMode(k.connected ? 'byok' : 'managed')
    setT((s) => (s.running ? s : { ...idle(k.status === 'failing'), res: lastLine(k) }))
  }, [live, k])
  const refresh = () => qc.invalidateQueries({ queryKey: kmsQuery(ws ?? '').queryKey })
  useEffect(() => {
    if (form) arn.current?.focus()
  }, [form])

  const runTest = (connecting: boolean) => {
    timers.current.forEach(clearTimeout)
    timers.current = []
    setT({ ...idle(false), res: 'Asking your key in AWS KMS…', running: true })
    const T = reducedMotion() ? 10 : 600
    const at = (n: number, f: (s: Test) => Test) => timers.current.push(setTimeout(() => setT(f), n * T))
    const hop = (s: Test, i: number, v: Hop): Test['hops'] => s.hops.map((h, j) => (j === i ? v : h)) as Test['hops']
    const wire = (s: Test, i: number): Test['wires'] => s.wires.map((w, j) => w || j === i) as Test['wires']
    const time = (s: Test, i: number, v: string): Test['times'] => s.times.map((x, j) => (j === i ? v : x)) as Test['times']
    at(0, (s) => ({ ...s, hops: hop(s, 0, 'ok') }))
    at(1, (s) => ({ ...s, wires: wire(s, 0) }))
    if (error) {
      at(2, (s) => ({
        ...s,
        hops: hop(s, 1, 'bad'),
        times: time(s, 0, 'denied'),
        bad: true,
        res: (
          <>
            <b style={{ color: 'inherit' }}>AWS KMS refused: AccessDeniedException.</b> The key policy no longer lets us use it, or the key is disabled. Fix it in AWS, then test
            again.
          </>
        ),
        running: false,
        again: true,
      }))
      return
    }
    at(2, (s) => ({ ...s, hops: hop(s, 1, 'ok'), times: time(s, 0, '41 ms') }))
    at(3, (s) => ({ ...s, wires: wire(s, 1) }))
    at(4, (s) => ({ ...s, hops: hop(s, 2, 'ok'), times: time(s, 1, '9 ms') }))
    at(5, (s) => ({ ...s, wires: wire(s, 2) }))
    at(6, (s) => ({
      ...s,
      hops: hop(s, 3, 'ok'),
      times: time(s, 2, '88 ms'),
      res: (
        <>
          <b>Round trip in 138 ms.</b> Your key locked and unlocked the test value.{' '}
          {connecting ? 'Connected. We’re re-locking existing data with it now, over about 6 hours.' : 'You’ll see these three calls in your AWS CloudTrail.'}
        </>
      ),
      running: false,
    }))
    if (connecting) timers.current.push(setTimeout(() => toast('Your key is connected'), 6 * T))
  }

  /** Plays the design's round trip with a real answer's timings. */
  const play = (r: KmsTest, connecting: boolean) => {
    timers.current.forEach(clearTimeout)
    timers.current = []
    const T = reducedMotion() ? 10 : 600
    const at = (n: number, f: (s: Test) => Test) => timers.current.push(setTimeout(() => setT(f), n * T))
    const hop = (s: Test, i: number, v: Hop): Test['hops'] => s.hops.map((h, j) => (j === i ? v : h)) as Test['hops']
    const wire = (s: Test, i: number): Test['wires'] => s.wires.map((w, j) => w || j === i) as Test['wires']
    const time = (s: Test, i: number, v: string): Test['times'] => s.times.map((x, j) => (j === i ? v : x)) as Test['times']
    setT({ ...idle(false), res: 'Asking your key in AWS KMS…', running: true })
    at(0, (s) => ({ ...s, hops: hop(s, 0, 'ok') }))
    const steps = r.ok ? 3 : r.step
    for (let i = 0; i < steps; i++) {
      at(1 + i * 2, (s) => ({ ...s, wires: wire(s, i) }))
      at(2 + i * 2, (s) => ({ ...s, hops: hop(s, i + 1, 'ok'), times: time(s, i, `${r.ok ? r.ms[i] : 0} ms`) }))
    }
    if (!r.ok) {
      at(1 + steps * 2, (s) => ({ ...s, wires: wire(s, steps) }))
      at(2 + steps * 2, (s) => ({
        ...s,
        hops: hop(s, steps + 1, 'bad'),
        times: time(s, steps, 'denied'),
        bad: true,
        res: (
          <>
            <b style={{ color: 'inherit' }}>AWS KMS refused: {r.error}.</b> The key policy no longer lets us use it, or the key is disabled. Fix it in AWS, then test again.
          </>
        ),
        running: false,
        again: true,
      }))
      timers.current.push(setTimeout(() => void refresh(), (3 + steps * 2) * T))
      return
    }
    at(6, (s) => ({
      ...s,
      res: (
        <>
          <b>Round trip in {r.total} ms.</b> Your key locked and unlocked the test value.{' '}
          {connecting ? 'Connected. We re-locked your secrets with it.' : 'You’ll see these three calls in your AWS CloudTrail.'}
        </>
      ),
      running: false,
    }))
    timers.current.push(setTimeout(() => void refresh(), 6 * T))
    if (connecting) timers.current.push(setTimeout(() => toast('Your key is connected'), 6 * T))
  }

  const testLive = async () => {
    setT({ ...idle(false), res: 'Asking your key in AWS KMS…', running: true })
    try {
      play(await kmsApi.test(ws!), false)
    } catch (e) {
      setT({ ...idle(true), res: e instanceof Error ? e.message : 'The test could not run', again: true })
    }
  }

  const connectLive = async (value: string) => {
    setArnBad(false)
    setT({ ...idle(false), res: 'Asking your key in AWS KMS…', running: true })
    const where = prov.current?.value === 'Google Cloud KMS' ? 'gcp' : prov.current?.value === 'Azure Key Vault' ? 'azure' : 'aws'
    try {
      const r = await kmsApi.connect(ws!, value, where)
      if (!r.connected) {
        setT(idle(false))
        return setArnBad(r.test.ok ? 'Your key answered but did not round-trip the test value.' : `AWS KMS refused: ${r.test.error}. ${r.test.message}`.trim())
      }
      setMode('byok')
      play(r.test, true)
    } catch (e) {
      setT(idle(false))
      setArnBad(e instanceof Error ? e.message : 'Could not connect the key')
    }
  }

  const LOCK = (
    <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
      <rect x="3" y="7" width="10" height="7" rx="2" />
      <path d="M5.5 7V5a2.5 2.5 0 015 0v2" />
    </svg>
  )

  return (
    <section className="sec" id="keys" aria-labelledby="hKeys">
      <div className="shead">
        <div className="tx">
          <h2 id="hKeys">Customer-managed encryption key</h2>
          <p>
            Bring your own key and your workspace's data is locked with it. We ask your key every time we read your data, so you can see every use in your cloud's logs, and you can stop
            us by turning it off.
          </p>
        </div>
      </div>
      <div className="card">
        {loading ? (
          <div className="kms">
            <span className="ki sk" />
            <span style={{ display: 'grid', gap: 6 }}>
              <span className="sk" style={{ height: 14, width: 220 }} />
              <span className="sk" style={{ height: 10, width: 320 }} />
            </span>
            <span />
          </div>
        ) : mode === 'managed' ? (
          <>
            <div className="kms">
              <span className="ki">{LOCK}</span>
              <span>
                <b>Keys managed by {NAME}</b>
                <small>Your data is encrypted at rest with AES-256 keys we hold and rotate every year. That's the default, and it's safe; your own key adds control, not strength.</small>
              </span>
              <span className="rc">
                {!form && (
                  <button type="button" className="btn pri" onClick={() => setForm(true)}>
                    Bring your own key
                  </button>
                )}
              </span>
            </div>
            {form && (
              <div className="byok">
                <div className="f2">
                  <div className="fld">
                    <label htmlFor="kProv">Where your key lives</label>
                    <select className="sel" id="kProv" ref={prov}>
                      <option>AWS KMS</option>
                      <option>Google Cloud KMS</option>
                      <option>Azure Key Vault</option>
                    </select>
                  </div>
                  <div className="fld">
                    <label htmlFor="kArn">Key ID</label>
                    <input ref={arn} className={cx('inp mono', arnBad && 'bad')} id="kArn" placeholder="arn:aws:kms:ap-south-1:…:key/…" autoComplete="off" />
                    {arnBad && <span className="err">{arnBad}</span>}
                  </div>
                </div>
                <div className="fld">
                  <span className="lb">Then let us use it</span>
                  <span className="hint">
                    Add this to the key's policy in your cloud. It lets us encrypt and decrypt with your key, and nothing else: we can't delete it, rotate it or change who may use it.
                  </span>
                  <div className="pol">{live && k ? livePolicy(k) : POLICY}</div>
                </div>
                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                  <button type="button" className="btn" onClick={() => setForm(false)}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn pri"
                    disabled={t.running}
                    onClick={() => {
                      const value = arn.current?.value.trim() ?? ''
                      if (value.length < 20) return setArnBad('Paste the full key ID from your cloud console.')
                      if (live) return void connectLive(value)
                      setMode('byok')
                      runTest(true)
                    }}
                  >
                    Test and connect
                  </button>
                </div>
              </div>
            )}
          </>
        ) : (
          <>
            <div className="kms">
              <span className="ki">
                <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
                  <circle cx="5.5" cy="10.5" r="3" />
                  <path d="M7.7 8.3L13.5 2.5M11 5l2 2M12.5 3.5l1.5 1.5" />
                </svg>
              </span>
              <span>
                <b>
                  Your key in AWS KMS{' '}
                  {error ? (
                    <span className="tag red">
                      <i />
                      Not answering
                    </span>
                  ) : (
                    <span className="tag ok">
                      <i />
                      In use
                    </span>
                  )}
                </b>
                {live && k?.connected ? (
                  <>
                    <code>{k.keyArn}</code>
                    <small>
                      Connected {day(k.connectedAt!)}
                      {k.connectedBy ? ` by ${k.connectedBy}` : ''} ·{' '}
                      {k.rotation?.enabled ? `rotates ${!k.rotation.days || k.rotation.days === 365 ? 'yearly' : `every ${k.rotation.days} days`} in AWS` : 'rotation is off in AWS'} · last rotated{' '}
                      {day(k.rotatedAt ?? k.connectedAt!)}
                      {k.rotation?.next ? ` · next ${day(k.rotation.next, true)}` : ''}
                    </small>
                  </>
                ) : (
                  <>
                    <code>arn:aws:kms:ap-south-1:4821••••••:key/9f1c••••-••••-7a2e</code>
                    <small>Connected Oct 3 by Aisha Bello · rotates yearly in AWS · last rotated Oct 3 · next Oct 3, 2027</small>
                  </>
                )}
              </span>
              <span className="rc">
                <button type="button" className="btn" disabled={t.running} onClick={() => (live ? void testLive() : runTest(false))}>
                  {t.running ? (
                    <>
                      <span className="spin" />
                      Testing
                    </>
                  ) : t.again ? (
                    'Test again'
                  ) : (
                    'Test the key'
                  )}
                </button>
                <button type="button" className="btn" onClick={() => setRot(true)}>
                  Rotate now
                </button>
              </span>
            </div>
            <div className="prot">
              <span className="muted" style={{ fontSize: 12.5, marginRight: 4, alignSelf: 'center' }}>
                It locks
              </span>
              {(live ? ['Environment secrets', 'Sealed provider keys', 'Integration tokens'] : ['Transcripts', 'Diffs', 'Audit log', 'Environment secrets', 'Sealed provider keys']).map((x) => (
                <span key={x} className="tag">
                  {x}
                </span>
              ))}
            </div>
            <div className="trip">
              <div className="hops">
                <HopNode n={0} t={t} label="A test value" sub="“kirana”">
                  <path d="M4 2.5h6l2.5 2.5v8.5H4z" />
                </HopNode>
                <Wire on={t.wires[0]} />
                <HopNode n={1} t={t} label="Locked by your key" sub={t.times[0]}>
                  <rect x="3" y="7" width="10" height="7" rx="2" />
                  <path d="M5.5 7V5a2.5 2.5 0 015 0v2" />
                </HopNode>
                <Wire on={t.wires[1]} />
                <HopNode n={2} t={t} label="Stored" sub={t.times[1]}>
                  <ellipse cx="8" cy="4" rx="5" ry="2" />
                  <path d="M3 4v8c0 1.1 2.2 2 5 2s5-.9 5-2V4" />
                </HopNode>
                <Wire on={t.wires[2]} cls="w3" />
                <HopNode n={3} t={t} label="Unlocked by your key" sub={t.times[2]} cls="h4">
                  <rect x="3" y="7" width="10" height="7" rx="2" />
                  <path d="M5.5 7V5a2.5 2.5 0 015 0" />
                </HopNode>
              </div>
              <div className={cx('tres', t.bad && 'r')} aria-live="polite">
                {t.res}
              </div>
            </div>
            <div className="cfoot">
              <small>
                If you disable or delete this key in AWS, we can't read your workspace's data: tasks stop and transcripts stay locked until you turn it back on. That's the point.
              </small>
              <button
                type="button"
                className="btn sm ghost red"
                onClick={() => {
                  if (!live) return toast('We’d re-lock everything with our keys first, over about 6 hours. Ask your account team to start it.')
                  kmsApi.disconnect(ws!).then(
                    () => {
                      setMode('managed')
                      void refresh()
                      toast('We re-locked everything with our keys. Your key is no longer used.')
                    },
                    (e: unknown) => toast(e instanceof Error ? e.message : 'Could not stop using the key'),
                  )
                }}
              >
                Stop using my key
              </button>
            </div>
          </>
        )}
      </div>
      <Dialog
        open={rot}
        onClose={(v) => {
          setRot(false)
          if (v !== 'ok') return
          if (!live) return toast('Rotation started in AWS KMS. New data uses the new material now.')
          kmsApi.rotate(ws!).then(
            () => {
              void refresh()
              toast('Rotation started in AWS KMS. New data uses the new material now.')
            },
            (e: unknown) => toast(e instanceof Error ? e.message : 'AWS KMS did not rotate the key'),
          )
        }}
        title="Rotate your key now?"
        sub="We ask AWS KMS for new key material in your key. New data is locked with it at once. Older data is re-locked in the background over about 6 hours, with no downtime. AWS keeps the old material so nothing becomes unreadable."
        actions={
          <>
            <button className="btn" value="cancel">
              Cancel
            </button>
            <button className="btn pri" value="ok">
              Rotate now
            </button>
          </>
        }
      />
    </section>
  )
}

function HopNode({ n, t, label, sub, cls, children }: { n: number; t: Test; label: string; sub: string; cls?: string; children: ReactNode }) {
  return (
    <div className={cx('hop', cls, t.hops[n])}>
      <span className="hi">
        <svg width="17" height="17" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
          {children}
        </svg>
      </span>
      {label}
      <small>{sub}</small>
    </div>
  )
}

function Wire({ on, cls }: { on: boolean; cls?: string }) {
  return (
    <div className={cx('wr', cls, on && 'go')}>
      <i />
    </div>
  )
}
