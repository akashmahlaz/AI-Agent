import { Fragment } from 'react'
import type { Run } from './share.data'

/** Text with inline code, and the terminal's passed (green) and failed (red) runs. */
export function Runs({ runs }: { runs: Run[] }) {
  return (
    <>
      {runs.map((r, i) =>
        typeof r === 'string' ? (
          <Fragment key={i}>{r}</Fragment>
        ) : 'code' in r ? (
          <code key={i}>{r.code}</code>
        ) : 'p' in r ? (
          <span key={i} className="p">{r.p}</span>
        ) : (
          <span key={i} className="f">{r.f}</span>
        ),
      )}
    </>
  )
}

/** A terminal block: one line per entry, kept as written (white-space: pre). */
export function Term({ lines, className }: { lines: Run[][]; className?: string }) {
  return (
    <div className={'term' + (className ? ' ' + className : '')}>
      {lines.map((l, i) => (
        <Fragment key={i}>
          {i > 0 && '\n'}
          <Runs runs={l} />
        </Fragment>
      ))}
    </div>
  )
}
