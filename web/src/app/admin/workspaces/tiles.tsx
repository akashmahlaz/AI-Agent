// The four tiles over the enterprise account: people, hours, spend, drift.
import { fmt, money } from '@/app/org/data'
import { cx } from '@/app/ui-kit/cx'
import { dirOf, looser, RULES, spendOf, totals, wsDrifting, type Workspace } from './workspaces.data'

/** Ten small dots, one per company rule, raised or lowered by drift. */
export function MiniTicks({ list }: { list: Workspace[] }) {
  return (
    <span className="mt10">
      {RULES.map((r) => (
        <i key={r.k} className={dirOf(list, r.k) || undefined} />
      ))}
    </span>
  )
}

export function Tiles({ wss, share, onGo }: { wss: Workspace[]; share: boolean; onGo: (sec: 'top' | 'drift' | 'bill') => void }) {
  const T = totals(wss, share)
  const L = looser(wss)
  const go = (sec: 'top' | 'bill') => (e: React.MouseEvent) => {
    e.preventDefault()
    onGo(sec)
  }
  return (
    <div className="tiles">
      <a className="tile" href="#top" onClick={go('top')}>
        <small>People</small>
        <b>
          {T.people} <em>in 4 workspaces</em>
        </b>
        <div className="split" aria-hidden>
          {wss.map((w) => (
            <i key={w.id} className={w.c} style={{ flexGrow: w.members }} />
          ))}
        </div>
        <span>Kirana Labs has {wss[0]!.members}, the largest</span>
      </a>
      <a className="tile" href="#bill" onClick={go('bill')}>
        <small>Workspace hours · December</small>
        <b>
          {fmt(T.hrs)} <em>of {fmt(T.pool)}</em>
        </b>
        <div className="split" aria-hidden>
          {wss.map((w) => (
            <i key={w.id} className={w.c} style={{ flexGrow: w.hours }} />
          ))}
          <i style={{ flexGrow: T.pool - T.hrs, background: 'var(--line)' }} />
        </div>
        <span>{share ? 'Shared across workspaces · no extra hours' : 'Kirana Payments is 380 hours over its pool'}</span>
      </a>
      <a className="tile" href="#bill" onClick={go('bill')}>
        <small>Spend this month</small>
        <b>{money(T.total)}</b>
        <div className="split" aria-hidden>
          {wss.map((w, i) => (
            <i key={w.id} className={w.c} style={{ flexGrow: spendOf(w, i, T, share) }} />
          ))}
        </div>
        <span>One invoice on January 1</span>
      </a>
      <button type="button" className={cx('tile drift', !L && 'ok')} onClick={() => onGo('drift')}>
        <small>Drift</small>
        <b>
          {L ? (
            <>
              {L} <em>{L > 1 ? 'rules' : 'rule'} looser than baseline</em>
            </>
          ) : (
            <>
              0 <em>every workspace on baseline</em>
            </>
          )}
        </b>
        <div className="mini" style={{ margin: '8px 0 4px' }} aria-hidden>
          <MiniTicks list={wss} />
        </div>
        <span>{L ? `In ${wsDrifting(wss)} of 4 workspaces · see the map` : 'Stricter rules are fine and stay'}</span>
      </button>
    </div>
  )
}

/** The tiles while the account loads. */
export const TilesLoading = () => (
  <div className="tiles">
    {[0, 1, 2, 3].map((i) => (
      <div key={i} className="tile sk" style={{ height: 112 }} />
    ))}
  </div>
)

/** The tiles when the account holds one workspace. */
export const TilesOne = () => (
  <div className="tiles">
    <div className="tile">
      <small>People</small>
      <b>
        48 <em>in 1 workspace</em>
      </b>
      <span>All in Kirana Labs</span>
    </div>
    <div className="tile">
      <small>Workspace hours · December</small>
      <b>
        8,254 <em>of 12,000</em>
      </b>
      <span>No extra hours</span>
    </div>
    <div className="tile">
      <small>Spend this month</small>
      <b>$1,920</b>
      <span>One invoice on January 1</span>
    </div>
    <div className="tile drift ok">
      <small>Drift</small>
      <b>
        0 <em>nothing to compare yet</em>
      </b>
      <span>Drift shows once there are two workspaces</span>
    </div>
  </div>
)
