import './preview.css'
import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as Ic from '@/components/icons'
import { Grip } from '@/components/grip'
import { previewQuery, startPreview, stopPreview, working, type Preview } from './data'

// The running app beside the chat. It loads in a frame from its own address,
// so what it does can't touch this page; the bar over it is ours.

const WAIT: Record<string, string> = {
  installing: 'Installing its packages. The first time takes a minute.',
  starting: 'Starting the app…',
}

export function PreviewPanel({ id, busy, changed, onAsk, onClose }: { id: string; busy: boolean; changed: number; onAsk: (prompt: string) => void; onClose: () => void }) {
  const qc = useQueryClient()
  const [phone, setPhone] = useState(false)
  const [output, setOutput] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [n, setN] = useState(0)
  // Escape exits fullscreen preview before closing the panel.
  useEffect(() => {
    if (!expanded) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      setExpanded(false)
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [expanded])
  const q = useQuery({
    ...previewQuery(id),
    // Often while it starts; now and then after, to see that it stopped.
    refetchInterval: (s) => (working(s.state.data) ? 1000 : s.state.data?.state === 'running' ? (output ? 2000 : 15_000) : busy ? 3000 : false),
  })
  const p = q.data
  const put = (d: Preview) => qc.setQueryData(previewQuery(id).queryKey, d)
  const start = useMutation({ mutationFn: (again: boolean) => startPreview(id, again), onSuccess: put })
  const stop = useMutation({ mutationFn: () => stopPreview(id), onSuccess: put })

  // Opening the panel is asking to see the app.
  const asked = useRef(false)
  const { mutate } = start
  useEffect(() => {
    if (asked.current || !p) return
    asked.current = true
    if (p.state === 'off' && p.found && p.canStart) mutate(false)
  }, [p, mutate])

  // Plain files have no dev server to say they changed.
  const plain = !!p?.plain && p.state === 'running'
  const seen = useRef(changed)
  useEffect(() => {
    if (seen.current === changed) return
    const t = setTimeout(() => {
      seen.current = changed
      if (plain) setN((x) => x + 1)
    }, 600)
    return () => clearTimeout(t)
  }, [changed, plain])

  // The page says when it told the server something (page_watch.js).
  const frame = useRef<HTMLIFrameElement>(null)
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source && e.source === frame.current?.contentWindow && (e.data as { lovecode?: unknown } | null)?.lovecode === 'seen') void qc.invalidateQueries({ queryKey: previewQuery(id).queryKey })
    }
    window.addEventListener('message', on)
    return () => window.removeEventListener('message', on)
  }, [id, qc])
  const [hidden, setHidden] = useState('')
  const wrong = p?.state === 'running' ? (p.wrong ?? []) : []
  const showWrong = wrong.length > 0 && hidden !== wrong.join('\n')

  const waiting = start.isPending || working(p)
  const error = start.error?.message ?? (p?.state === 'failed' ? p.error : null)
  const showLog = output || (!!error && !!p?.log.length)
  const fix = () =>
    onAsk(
      `The preview of this app doesn’t run: ${error}\nIt was started with \`${p?.command ?? ''}\`. Its last output:\n\n\`\`\`\n${(p?.log ?? []).slice(-40).join('\n')}\n\`\`\`\n\nFind the cause, fix it and show the preview again.`,
    )

  return (
    <aside aria-label="Preview" className={'panel pv' + (expanded ? ' expanded' : '')}>
      {!expanded && <Grip of="preview" label="Width of the preview" />}
      <div className="pvbar">
        <b>Preview</b>
        <span className="pvst" role="status">
          {waiting ? 'Starting' : p?.state === 'running' ? 'Running' : error ? 'Not running' : ''}
        </span>
        <span className="sp" />
        <button type="button" className="iconbtn" aria-label="Reload" title="Reload" disabled={p?.state !== 'running'} onClick={() => setN((x) => x + 1)}>
          <Ic.Retry />
        </button>
        <button type="button" className="iconbtn wide" aria-label="Phone size" title="Phone size" aria-pressed={phone} onClick={() => setPhone((x) => !x)}>
          <PhoneIc />
        </button>
        <button type="button" className="iconbtn" aria-label="Output" title="What the app prints" aria-pressed={output} onClick={() => setOutput((x) => !x)}>
          <Ic.Term />
        </button>
        <button
          type="button"
          className="iconbtn wide"
          aria-label={expanded ? 'Exit fullscreen preview' : 'Expand preview'}
          title={expanded ? 'Exit fullscreen' : 'Expand preview'}
          aria-pressed={expanded}
          onClick={() => setExpanded((x) => !x)}
        >
          <ExpandIc expanded={expanded} />
        </button>
        {p?.url ? (
          <a className="iconbtn" href={p.url} target="_blank" rel="noreferrer" aria-label="Open in a new tab" title="Open in a new tab. Anyone with this link can see the app while it runs">
            <Ic.Out />
          </a>
        ) : null}
        <button type="button" className="iconbtn" aria-label="Close the preview" title="Close" onClick={onClose}>
          <Ic.Close />
        </button>
      </div>

      <div className={phone ? 'pvstage phone' : 'pvstage'}>
        {p?.state === 'running' && p.url ? (
          <iframe ref={frame} key={`${p.url}#${n}`} src={p.url} title="The running app" allow="clipboard-write; fullscreen" />
        ) : (
          <div className="pvmsg">
            {waiting ? (
              <>
                <span className="spin" />
                <p>{WAIT[p?.state ?? ''] ?? WAIT.starting}</p>
              </>
            ) : error ? (
              <>
                <b>The app isn’t running</b>
                <p>{error}</p>
                <span className="pvacts">
                  {p?.canStart && (
                    <button type="button" className="pr" disabled={busy} onClick={fix}>
                      Fix it
                    </button>
                  )}
                  {p?.canStart && (
                    <button type="button" className="review" onClick={() => start.mutate(false)}>
                      Try again
                    </button>
                  )}
                </span>
              </>
            ) : q.isError ? (
              <p>{q.error.message}</p>
            ) : !p ? (
              <span className="spin" />
            ) : !p.found ? (
              <p>Nothing to show yet. Once the agent has built a page, it opens here.</p>
            ) : (
              <>
                <p>The app isn’t running. It stops by itself when nobody looks at it for a while.</p>
                {p.canStart && (
                  <button type="button" className="pr" onClick={() => start.mutate(false)}>
                    Start the app
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {showWrong && (
        <section className="pvwrong" aria-label="Problems on the page" role="status">
          <details>
            <summary>
              <Ic.Alert className="ic" />
              <b>
                {wrong.length} {wrong.length === 1 ? 'problem' : 'problems'} on the page
              </b>
              <span>{busy ? 'The agent reads this before it finishes' : wrong[0]}</span>
            </summary>
            <ul>
              {wrong.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </details>
          {p?.canStart && !busy && (
            <button type="button" className="pr" onClick={() => onAsk(`Fix what goes wrong in the preview:\n\n${wrong.map((w) => `- ${w}`).join('\n')}`)}>
              Fix it
            </button>
          )}
          <button type="button" className="iconbtn" aria-label="Hide the problems" title="Hide" onClick={() => setHidden(wrong.join('\n'))}>
            <Ic.Close />
          </button>
        </section>
      )}

      {showLog && (
        <section className="pvlog" aria-label="Output">
          <div>
            <code>{p?.command}</code>
            {p?.canStart && (p.state === 'running' || waiting) && (
              <>
                <button type="button" onClick={() => start.mutate(true)} disabled={start.isPending}>
                  Restart
                </button>
                <button type="button" onClick={() => stop.mutate()} disabled={stop.isPending}>
                  Stop
                </button>
              </>
            )}
          </div>
          <Log lines={p?.log ?? []} />
        </section>
      )}
    </aside>
  )
}

/** Keeps to the end as lines come, unless someone scrolled up. */
function Log({ lines }: { lines: string[] }) {
  const el = useRef<HTMLPreElement>(null)
  const end = useRef(true)
  const text = lines.join('\n')
  useEffect(() => {
    if (end.current && el.current) el.current.scrollTop = el.current.scrollHeight
  }, [text])
  return (
    <pre ref={el} tabIndex={0} onScroll={(e) => (end.current = e.currentTarget.scrollHeight - e.currentTarget.scrollTop - e.currentTarget.clientHeight < 24)}>
      {text || 'Nothing printed yet.'}
    </pre>
  )
}

const PhoneIc = () => (
  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
    <rect x="4.5" y="1.8" width="7" height="12.4" rx="1.8" />
    <path d="M7.2 12h1.6" />
  </svg>
)

const ExpandIc = ({ expanded }: { expanded: boolean }) => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {expanded ? (
      <>
        <path d="M6 2.5v3.5H2.5" />
        <path d="M10 13.5V10h3.5" />
        <path d="M6 6 2.5 2.5" />
        <path d="M10 10l3.5 3.5" />
      </>
    ) : (
      <>
        <path d="M10 2.5h3.5V6" />
        <path d="M6 13.5H2.5V10" />
        <path d="M13.5 2.5 9.5 6.5" />
        <path d="M2.5 13.5l4-4" />
      </>
    )}
  </svg>
)
