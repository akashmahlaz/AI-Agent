// Where each repository runs: company runners only, company first, or our cloud.
import { Fragment } from 'react'
import type { Repo } from '@/app/org/data'
import { PLACEMENTS, PLACE_ROWS, type Placement } from './runners.data'

export function PlacementList({
  loading,
  none,
  error,
  place,
  onPick,
}: {
  loading: boolean
  /** No pools: everything runs on our cloud and the other choices are off. */
  none: boolean
  /** The "Runner offline" preview: company-only repositories show their queue. */
  error: boolean
  place: Record<Repo, Placement>
  onPick: (repo: Repo, v: Placement) => void
}) {
  return (
    <section className="sec" id="placement" aria-labelledby="hPlace">
      <div className="shead">
        <div className="tx">
          <h2 id="hPlace">Where each repository runs</h2>
          <p>“Company runners only” is strict: if every company runner is busy or down, tasks wait in the queue rather than run anywhere else.</p>
        </div>
      </div>
      <div className="card">
        {loading
          ? [0, 1, 2].map((i) => (
              <div key={i} className="prow">
                <span className="sk" style={{ height: 14, width: 160 }} />
                <span className="sk" style={{ height: 28, width: 300 }} />
              </div>
            ))
          : PLACE_ROWS.map(({ repo, groups }) => {
              const v = none ? 'cloud' : place[repo]
              const queued = error && v === 'only' && repo !== 'data-pipelines' ? (repo === 'billing-api' ? 6 : 3) : 0
              return (
                <div key={repo} className="prow">
                  <div>
                    <b>{repo}</b>
                    <small>
                      {groups}
                      {queued > 0 && (
                        <Fragment>
                          {' · '}
                          <span style={{ color: 'var(--warn)' }}>{queued} queued</span>
                        </Fragment>
                      )}
                    </small>
                  </div>
                  <div className="seg" role="group" aria-label={`Where ${repo} runs`}>
                    {PLACEMENTS.map(([k, l]) => {
                      const off = none && k !== 'cloud'
                      return (
                        <button
                          key={k}
                          type="button"
                          aria-pressed={v === k}
                          disabled={off}
                          title={off ? 'Connect a runner pool first' : undefined}
                          onClick={() => onPick(repo, k)}
                        >
                          {l}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )
            })}
      </div>
    </section>
  )
}
