// Export the audit log: download a CSV now, or stream every new event to
// Datadog, Amazon S3 or an HTTPS endpoint. The forms check what is typed;
// for the live workspace the test event and the destination go to the
// server (`live`), and the previews only act it out.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { NAME } from '@/lib/brand'
import { Dialog } from '@/app/ui-kit/dialog'
import { cx, reducedMotion } from '@/app/ui-kit/cx'
import { COLS, DD_SITES, DESTS, S3_REGIONS, type ColId, type DestId } from './audit.data'
import { Svg } from './bits'
import type { DestBody } from './audit.api'

export interface Streaming {
  d: DestId
  label: string
  bad: boolean
  /** The live destination: its id and what its card says. */
  id?: string
  note?: string
}

/** The live workspace's hooks: a real secret and a real test event. */
export interface LiveExport {
  /** The HTTPS signing secret made for this form. */
  secret: string
  /** Sends a test event; resolves with how long it took, or throws why not. */
  test: (b: DestBody) => Promise<number>
}
export type ExportMode = 'csv' | 'stream'

export const DEST_ICON: Record<DestId, ReactNode> = {
  datadog: (
    <Svg sw={1.5}>
      <path d="M2.5 11.5l3-4 3 2.5 5-6" />
      <circle cx="13.5" cy="4" r="1" />
    </Svg>
  ),
  s3: (
    <Svg sw={1.5}>
      <ellipse cx="8" cy="4" rx="5" ry="2" />
      <path d="M3 4v8c0 1.1 2.2 2 5 2s5-.9 5-2V4" />
    </Svg>
  ),
  https: (
    <Svg sw={1.5}>
      <path d="M6.5 9.5l3-3M7 4.5l1.2-1.2a2.6 2.6 0 013.6 3.6L10.5 8M9 11.5l-1.2 1.2a2.6 2.6 0 01-3.6-3.6L5.5 8" />
    </Svg>
  ),
}

const CHECK = (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <path d="M3.5 8.5l3 3 6-7" />
  </svg>
)

export function ExportDialog({
  open,
  mode: startMode,
  streaming,
  filtered,
  all,
  onClose,
  onDownload,
  onStream,
  toast,
  live,
}: {
  open: boolean
  mode: ExportMode
  streaming: Streaming | null
  filtered: number
  all: number
  onClose: () => void
  onDownload: (scope: 'filtered' | 'all', cols: ColId[]) => void
  onStream: (s: Streaming, tested: boolean, body: DestBody) => void
  toast: (msg: string) => void
  live?: LiveExport
}) {
  const [mode, setMode] = useState<ExportMode>(startMode)
  const [scope, setScope] = useState<'filtered' | 'all'>('filtered')
  const [cols, setCols] = useState<Set<ColId>>(() => new Set(COLS.map(([k]) => k)))
  const [colErr, setColErr] = useState(false)
  const [dest, setDest] = useState<DestId>('datadog')
  const [v, setV] = useState({ ddSite: DD_SITES[1]!, ddKey: '', ddTags: `source:${NAME.toLowerCase()}, env:production`, s3B: '', s3R: S3_REGIONS[0]!, s3A: '', hU: '' })
  const [bad, setBad] = useState<Record<string, boolean>>({})
  const [test, setTest] = useState<'' | 'sending' | 'ok'>('')
  const [sentOnce, setSentOnce] = useState(false)
  const [ms, setMs] = useState(212)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  // Each opening starts from the mode the page asks for.
  useEffect(() => {
    if (!open) return
    setMode(startMode)
    setColErr(false)
  }, [open, startMode])
  // A new destination starts with a fresh form result.
  const pickDest = (d: DestId) => {
    setDest(d)
    setBad({})
    setTest('')
    setSentOnce(false)
  }
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV((o) => ({ ...o, [k]: e.target.value }))

  const validate = () => {
    const b: Record<string, boolean> = {}
    if (dest === 'datadog') b.ddKey = !/^[a-z0-9]{32}$/i.test(v.ddKey.trim())
    else if (dest === 's3') {
      b.s3B = !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(v.s3B.trim())
      b.s3A = !/^arn:aws:iam::\d{12}:role\/[\w+=,.@/-]+$/.test(v.s3A.trim())
    } else b.hU = !/^https:\/\/[^\s/$.?#].[^\s]*$/i.test(v.hU.trim())
    setBad(b)
    return !Object.values(b).some(Boolean)
  }
  const body = (): DestBody =>
    dest === 'datadog'
      ? { kind: 'datadog', config: { site: v.ddSite.split(' ')[0]!, tags: v.ddTags.trim() }, apiKey: v.ddKey.trim() }
      : dest === 's3'
        ? { kind: 's3', config: { bucket: v.s3B.trim(), region: v.s3R.split(' ')[0]!, roleArn: v.s3A.trim() } }
        : { kind: 'https', config: { url: v.hU.trim() }, secret: live?.secret }
  const sendTest = () => {
    if (!validate()) return
    setTest('sending')
    if (live) {
      live.test(body()).then(
        (t) => {
          setMs(t)
          setTest('ok')
          setSentOnce(true)
        },
        (e: unknown) => {
          setTest('')
          toast(e instanceof Error ? e.message : 'The test event didn’t arrive.')
        },
      )
      return
    }
    timer.current = setTimeout(() => {
      setTest('ok')
      setSentOnce(true)
    }, reducedMotion() ? 0 : 900)
  }

  const go = mode === 'csv' ? 'Download CSV' : streaming ? 'Save destination' : 'Start streaming'
  return (
    <Dialog
      open={open}
      onClose={onClose}
      className="audit-x"
      noValidate
      title="Export the audit log"
      sub="Download a file now, or send every new event to a tool your security team already watches."
      left={mode === 'csv' ? 'Secrets are redacted in every export.' : 'New events arrive within a minute. Missed ones retry for 72 hours.'}
      actions={
        <>
          <button className="btn" value="cancel" formNoValidate>
            Cancel
          </button>
          {mode === 'stream' && (
            <button type="button" className="btn" onClick={sendTest} disabled={test === 'sending'}>
              {test === 'sending' ? (
                <>
                  <span className="spin" />
                  Sending
                </>
              ) : sentOnce ? (
                'Send again'
              ) : (
                'Send a test event'
              )}
            </button>
          )}
          <button className="btn pri" value="go">
            {go}
          </button>
        </>
      }
      onSubmit={(value) => {
        if (value !== 'go') return
        if (mode === 'csv') {
          if (!cols.size) {
            setColErr(true)
            return false
          }
          onDownload(
            scope,
            COLS.map(([k]) => k).filter((k) => cols.has(k)),
          )
          return
        }
        if (!validate()) return false
        const label = dest === 'datadog' ? 'Datadog \u00b7 ' + v.ddSite.split(' ')[0] : dest === 's3' ? 'Amazon S3 \u00b7 ' + v.s3B.trim() : v.hU.trim().replace(/^https:\/\//, '')
        onStream({ d: dest, label, bad: false }, test === 'ok', body())
      }}
    >
      <div className="seg" role="group" aria-label="Export type">
        {(
          [
            ['csv', 'Download CSV'],
            ['stream', 'Stream to a destination'],
          ] as const
        ).map(([k, l]) => (
          <button key={k} type="button" aria-pressed={mode === k} onClick={() => setMode(k)}>
            {l}
          </button>
        ))}
      </div>
      {mode === 'csv' ? (
        <div style={{ display: 'grid', gap: 14 }}>
          <div className="radios">
            <label className="radio">
              <input type="radio" name="scope" value="filtered" checked={scope === 'filtered'} onChange={() => setScope('filtered')} />
              <span>
                <b>Events matching your filters · {filtered}</b>
                <small>Uses the search, filters and time range you set on this page.</small>
              </span>
            </label>
            <label className="radio">
              <input type="radio" name="scope" value="all" checked={scope === 'all'} onChange={() => setScope('all')} />
              <span>
                <b>Everything in the last 7 days · {all}</b>
                <small>Older events, back to January, come as a separate file by email.</small>
              </span>
            </label>
          </div>
          <div className="fld">
            <span className="lb">Columns</span>
            <div className="cols3">
              {COLS.map(([k, l]) => (
                <label key={k}>
                  <input
                    type="checkbox"
                    value={k}
                    checked={cols.has(k)}
                    onChange={(e) =>
                      setCols((o) => {
                        const n = new Set(o)
                        if (e.target.checked) n.add(k)
                        else n.delete(k)
                        return n
                      })
                    }
                  />
                  {l}
                </label>
              ))}
            </div>
            {colErr && <span className="err">Keep at least one column.</span>}
          </div>
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 14 }}>
          <div className="dests" role="radiogroup" aria-label="Destination">
            {DESTS.map((d) => (
              <label key={d.id} className="dcard">
                <input type="radio" name="dest" value={d.id} checked={dest === d.id} onChange={() => pickDest(d.id)} />
                <span className="dm">{DEST_ICON[d.id]}</span>
                <b>{d.n}</b>
                <small>{d.d}</small>
              </label>
            ))}
          </div>
          <div className="form2">
            {dest === 'datadog' && (
              <>
                <div className="fld">
                  <label htmlFor="au-ddSite">Datadog site</label>
                  <select className="sel" id="au-ddSite" value={v.ddSite} onChange={set('ddSite')}>
                    {DD_SITES.map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </div>
                <div className="fld">
                  <label htmlFor="au-ddKey">API key</label>
                  <input className={cx('inp mono', bad.ddKey && 'bad')} id="au-ddKey" type="password" autoComplete="off" placeholder="32 characters" value={v.ddKey} onChange={set('ddKey')} />
                  {bad.ddKey && <span className="err">Paste the API key from Datadog. It’s 32 letters and numbers.</span>}
                </div>
                <div className="fld full">
                  <label htmlFor="au-ddTags">Tags</label>
                  <input className="inp mono" id="au-ddTags" value={v.ddTags} onChange={set('ddTags')} />
                  <span className="hint">Added to every event so your team can filter on them.</span>
                </div>
              </>
            )}
            {dest === 's3' && (
              <>
                <div className="fld">
                  <label htmlFor="au-s3B">Bucket</label>
                  <input className={cx('inp mono', bad.s3B && 'bad')} id="au-s3B" placeholder="kirana-audit-logs" value={v.s3B} onChange={set('s3B')} />
                  {bad.s3B && <span className="err">Bucket names use 3 to 63 lowercase letters, numbers, dots and dashes.</span>}
                </div>
                <div className="fld">
                  <label htmlFor="au-s3R">Region</label>
                  <select className="sel" id="au-s3R" value={v.s3R} onChange={set('s3R')}>
                    {S3_REGIONS.map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </div>
                <div className="fld full">
                  <label htmlFor="au-s3A">Role to assume</label>
                  <input className={cx('inp mono', bad.s3A && 'bad')} id="au-s3A" placeholder="arn:aws:iam::123456789012:role/audit-writer" value={v.s3A} onChange={set('s3A')} />
                  <span className="hint">We write with this role and nothing else. No keys are stored.</span>
                  {bad.s3A && <span className="err">Use a role ARN like arn:aws:iam::123456789012:role/audit-writer.</span>}
                </div>
              </>
            )}
            {dest === 'https' && (
              <>
                <div className="fld full">
                  <label htmlFor="au-hU">Endpoint URL</label>
                  <input className={cx('inp mono', bad.hU && 'bad')} id="au-hU" placeholder="https://siem.kirana.example/ingest" value={v.hU} onChange={set('hU')} />
                  {bad.hU && <span className="err">Use an https:// address.</span>}
                </div>
                <div className="fld full">
                  <label htmlFor="au-hS">Signing secret</label>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input className="inp mono" id="au-hS" readOnly value={'whsec_' + '\u2022'.repeat(16) + (live ? live.secret.slice(-4) : 'k3Qd')} />
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        const done = () => toast('Copied. Keep it in your secrets manager.')
                        if (live && navigator.clipboard) navigator.clipboard.writeText(live.secret).then(done, done)
                        else done()
                      }}
                    >
                      Copy
                    </button>
                  </div>
                  <span className="hint">Each request carries a signature header made with this secret. It’s shown in full only once, when you save.</span>
                </div>
              </>
            )}
          </div>
          <div className={cx('testres', test === 'ok' && 'ok')} role="status" aria-live="polite">
            {test === 'ok' && (
              <>
                {CHECK}
                <span>
                  Test event delivered in {ms} ms. Look for <span className="mono">audit.test</span> on the other side.
                </span>
              </>
            )}
          </div>
        </div>
      )}
    </Dialog>
  )
}
