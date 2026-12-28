// Export data: the whole workspace or one person, what to include and the
// format; then the build runs step by step and ends with a one-time link.
// On the live workspace the server builds it; elsewhere it's drawn in the page.
import { useEffect, useRef, useState } from 'react'
import { Seg } from '@/app/ui-kit/controls'
import { reducedMotion } from '@/app/ui-kit/cx'
import { EXPORT_PARTS, EXPORT_PEOPLE, EXPORT_STEPS } from './compliance.data'
import type { ApiExport } from './compliance.api'

/** The live workspace: start a build, read its progress, open its one-time link. */
export interface LiveExport {
  start: (b: { person: string | null; include: string[]; csvOnly: boolean }) => Promise<{ id: string }>
  status: (id: string) => Promise<ApiExport>
  download: (link: string) => void
  /** Size of the whole workspace and of one person's export, for the hint. */
  sizes?: { ws: string; person: string }
}
const SERVER_PART: Record<string, string> = { autos: 'automations' }
const mb = (b: number) => (b >= 1e9 ? (b / 1e9).toFixed(1) + ' GB' : b >= 1e6 ? Math.max(1, Math.round(b / 1e6)) + ' MB' : '<1 MB')

type Toast = (msg: string) => void

export function ExportCard({ toast, live }: { toast: Toast; live?: LiveExport }) {
  const [mode, setMode] = useState<'ws' | 'person'>('ws')
  const [person, setPerson] = useState(live ? (EXPORT_PEOPLE[0] ?? '') : 'Gabriel Silva')
  const [done, setDone] = useState<ApiExport | null>(null)
  const [parts, setParts] = useState<string[]>(EXPORT_PARTS.map((p) => p[0]))
  const [format, setFormat] = useState<'both' | 'csv'>('both')
  // null: the form; 0–3 the step running; 4 ready.
  const [step, setStep] = useState<number | null>(null)
  const [run, setRun] = useState<{ who: string; person: boolean } | null>(null)
  const [used, setUsed] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  const go = () => {
    if (!parts.length) return toast('Pick at least one thing to include.')
    setRun({ who: mode === 'person' ? person : 'the whole workspace', person: mode === 'person' })
    setUsed(false)
    setStep(0)
    setDone(null)
    if (live) {
      live.start({ person: mode === 'person' ? person : null, include: parts.map((p) => SERVER_PART[p] ?? p), csvOnly: format === 'csv' }).then(
        ({ id }) => {
          const poll = () =>
            live.status(id).then(
              (x) => {
                if (x.status === 'failed') {
                  setStep(null)
                  return toast(x.error ?? 'The export didn’t build. Try again.')
                }
                if (x.status === 'ready' || x.status === 'used') {
                  setDone(x)
                  return setStep(EXPORT_STEPS.length)
                }
                setStep(Math.min(EXPORT_STEPS.length - 1, Math.max(0, x.step - 1)))
                timer.current = setTimeout(poll, 1000)
              },
              () => (timer.current = setTimeout(poll, 3000)),
            )
          poll()
        },
        (e: unknown) => {
          setStep(null)
          toast(e instanceof Error ? e.message : 'The export didn’t start. Try again.')
        },
      )
      return
    }
    const next = (k: number) => {
      timer.current = setTimeout(
        () => {
          setStep(k)
          if (k < EXPORT_STEPS.length) next(k + 1)
        },
        reducedMotion() ? 150 : 700,
      )
    }
    next(1)
  }
  const again = () => {
    setStep(null)
    setMode('ws')
    setParts(EXPORT_PARTS.map((p) => p[0]))
    setFormat('both')
  }

  if (step != null && run) {
    const name = done?.file ?? (run.person ? run.who.toLowerCase().replace(/[^a-z]+/g, '-') : 'workspace') + '-export-2026-12-25.zip'
    const until = done?.expiresAt ? new Date(done.expiresAt).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false }) : '10:41'
    return (
      <div className="exp">
        <div style={{ fontSize: 13.5 }}>
          <b style={{ fontWeight: 500 }}>Exporting {run.who}</b>
        </div>
        <div className="steps">
          {EXPORT_STEPS.map((s, j) => (
            <div key={s} className={j < step ? 'stp ok' : j === step ? 'stp on' : 'stp'}>
              <i>
                {j < step ? (
                  <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden>
                    <path d="M3.5 8.5l3 3 6-7" />
                  </svg>
                ) : j === step ? (
                  <span className="spin" style={{ width: 14, height: 14 }} />
                ) : null}
              </i>
              {s}
            </div>
          ))}
        </div>
        {step >= EXPORT_STEPS.length && (
          <>
            <div className="exready">
              <span className="fi">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
                  <path d="M4 1.8h5.5L13 5.3v8.9H4z" />
                  <path d="M9.5 1.8v3.5H13" />
                </svg>
              </span>
              <span className="tx">
                <b className="mono" style={{ fontSize: 12.5 }}>
                  {name}
                </b>
                <small>
                  {done ? mb(done.bytes ?? 0) : run.person ? '38 MB' : '1.7 GB'} · link works once, until tomorrow {until}
                </small>
              </span>
              <button
                type="button"
                className="btn sm pri"
                disabled={used || (!!done && !done.link)}
                onClick={() => {
                  setUsed(true)
                  if (done?.link) return live?.download(done.link)
                  toast('In a real workspace the download starts here. The link is now spent.')
                }}
              >
                {used ? 'Link used' : 'Download'}
              </button>
            </div>
            <button type="button" className="btn sm ghost" style={{ justifySelf: 'start' }} onClick={again}>
              Build another
            </button>
          </>
        )}
      </div>
    )
  }

  return (
    <div className="exp">
      <Seg
        label="What to export"
        options={[
          ['ws', 'The whole workspace'],
          ['person', 'One person'],
        ]}
        value={mode}
        onChange={setMode}
      />
      <div className={mode === 'person' ? 'fld' : 'fld hidden'}>
        <label htmlFor="expPerson">Person</label>
        <select className="sel" id="expPerson" value={person} onChange={(e) => setPerson(e.target.value)}>
          {EXPORT_PEOPLE.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
        <span className="hint">Everything they started, wrote or changed, plus their profile. Useful for a data request.</span>
      </div>
      <div className="fld">
        <span className="lb">Include</span>
        <div className="chk">
          {EXPORT_PARTS.map(([k, l, s]) => (
            <label key={k}>
              <input type="checkbox" value={k} checked={parts.includes(k)} onChange={(e) => setParts((x) => (e.target.checked ? [...x, k] : x.filter((y) => y !== k)))} />
              {l}
              <small>{s}</small>
            </label>
          ))}
        </div>
      </div>
      <div className="fld">
        <span className="lb">Format</span>
        <Seg
          options={[
            ['both', 'JSON and CSV'],
            ['csv', 'CSV only'],
          ]}
          value={format}
          onChange={setFormat}
        />
      </div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <button type="button" className="btn pri" onClick={go}>
          Build the export
        </button>
        <small className="muted" style={{ fontSize: 12.5 }}>
          {live?.sizes ? (mode === 'person' ? 'Usually ready in a minute' : `About ${live.sizes.ws} · usually ready in a minute`) : mode === 'person' ? 'About 40 MB · usually ready in a minute' : 'About 1.8 GB · usually ready in a few minutes'}
        </small>
      </div>
    </div>
  )
}
