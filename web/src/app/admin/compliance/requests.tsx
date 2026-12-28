// Deletion requests: one row each, with the clock from the day it came in
// to its deadline. A legal hold stops the clock where it is (the frozen
// stripe), lifting it starts the clock again with the paused days added.
import { cx } from '@/app/ui-kit/cx'
import { addDays, daysBetween, fmtDay, TODAY, type DeletionRequest } from './compliance.data'
import { Snow } from './icons'

export interface RowActions {
  onHold: (id: string) => void
  onLift: (holdId: string) => void
  onRun: (id: string) => void
  onReview: (id: string) => void
  onReceipt: (id: string) => void
}

/** How the clock reads: elapsed share, days left, the label. */
export function clockOf(r: DeletionRequest) {
  const until = r.st === 'held' ? r.holdOn! : r.st === 'done' ? r.doneOn! : TODAY
  const el = daysBetween(r.on, until)
  const left = r.days - el
  return { due: addDays(r.on, r.days), left, pct: Math.min(100, (el / r.days) * 100) }
}

function RequestRow({ r, arming, flash, a }: { r: DeletionRequest; arming: boolean; flash: boolean; a: RowActions }) {
  const { due, left, pct } = clockOf(r)
  const late = r.st !== 'done' && r.st !== 'held' && left <= 7
  const lab = r.st === 'done' ? `Done ${fmtDay(r.doneOn!)}, ${left} days early` : r.st === 'held' ? `Clock stopped · ${left} days left when the hold lifts` : `${left} days left`
  // A request that has just been held draws once without .held, then with
  // it, so the frozen stripe fades in (the design's special moment).
  const cls = arming && r.st === 'held' ? '' : r.st
  return (
    <div className={cx('dreq', cls, flash && 'flash')} id={r.id}>
      <div className="dl">
        <b>
          {r.who}
          {r.st === 'ready' && (
            <span className="tag warn">
              <i />
              Ready to run
            </span>
          )}
          {r.st === 'held' && (
            <span className="tag ice2">
              <Snow />
              Paused by legal hold
            </span>
          )}
          {r.st === 'finding' && (
            <span className="tag blue">
              <i />
              Finding data
            </span>
          )}
          {r.st === 'done' && (
            <span className="tag ok">
              <i />
              Deleted
            </span>
          )}
        </b>
        <p>“{r.what}”</p>
        <small>
          {r.sub}
          {r.found ? ' · ' + r.found : ''}
        </small>
      </div>
      <div className="clock">
        <div className="clab">
          <span className="left">{lab}</span>
          <span>due {fmtDay(due)}</span>
        </div>
        <div className="track" role="img" aria-label={`${lab}, due ${fmtDay(due)}`}>
          <span className={cx('el', late && 'late')} style={{ width: pct + '%' }} />
          <span className="hold" style={{ left: pct + '%' }} />
          {r.st !== 'done' && <span className="now" style={{ left: `calc(${pct}% - 1px)` }} />}
          <span className="dot" style={{ left: pct + '%' }} />
          <span className="flag" />
        </div>
        <div className="clab">
          <span>got it {fmtDay(r.on)}</span>
          <span>{r.st === 'held' ? 'held since ' + fmtDay(r.holdOn!) : r.st === 'done' ? '' : 'today'}</span>
        </div>
      </div>
      <div className="acts">
        {r.st === 'ready' && (
          <>
            <button type="button" className="btn sm" onClick={() => a.onHold(r.id)}>
              <Snow />
              Hold
            </button>
            <button type="button" className="btn sm red" onClick={() => a.onRun(r.id)}>
              Run deletion
            </button>
          </>
        )}
        {r.st === 'held' && (
          <button type="button" className="btn sm" onClick={() => a.onLift(r.hold!)}>
            Lift the hold
          </button>
        )}
        {r.st === 'finding' && (
          <>
            <button type="button" className="btn sm" onClick={() => a.onHold(r.id)}>
              <Snow />
              Hold
            </button>
            <button type="button" className="btn sm" onClick={() => a.onReview(r.id)}>
              Review matches
            </button>
          </>
        )}
        {r.st === 'done' && (
          <button type="button" className="btn sm ghost" onClick={() => a.onReceipt(r.id)}>
            Deletion receipt
          </button>
        )}
      </div>
    </div>
  )
}

export function Requests({ reqs, arming, flashing, actions }: { reqs: DeletionRequest[]; arming: string | null; flashing: string | null; actions: RowActions }) {
  return (
    <div className="card">
      {reqs.length ? (
        reqs.map((r) => <RequestRow key={r.id} r={r} arming={arming === r.id} flash={flashing === r.id} a={actions} />)
      ) : (
        <div className="zero">
          <svg width="40" height="40" viewBox="0 0 40 40" fill="none" aria-hidden>
            <circle cx="20" cy="20" r="16" stroke="var(--line2)" strokeWidth="1.5" />
            <path d="M20 11v9l6 4" stroke="var(--faint)" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
          <b>No deletion requests</b>
          <p>When someone asks your company to delete their data, log it here. The clock starts on the day you got it, and you'll see how long is left at a glance.</p>
        </div>
      )}
    </div>
  )
}
