// The data region: four regions to pick from, a typed confirmation before a
// move, and the move's progress card (which can be cancelled).
import { useState } from 'react'
import { Dialog } from '@/app/ui-kit/dialog'
import { cx } from '@/app/ui-kit/cx'
import { NAME } from '@/lib/brand'
import { REG, regionOf, type Region, type RegionId } from './runners.data'

export function Regions({
  loading,
  region,
  moving,
  onMove,
  onCancel,
  toast,
}: {
  loading: boolean
  region: RegionId
  moving: RegionId | null
  onMove: (r: RegionId) => void
  onCancel: () => void
  toast: (msg: string) => void
}) {
  const [pend, setPend] = useState<Region | null>(null)
  const [typed, setTyped] = useState('')
  const [bad, setBad] = useState(false)
  const cur = regionOf(region)

  const pick = (r: Region) => {
    if (r.id === region) return
    if (moving) return toast('A move is already under way. You can change again once it’s done.')
    setPend(r)
    setTyped('')
    setBad(false)
  }
  const to = moving ? regionOf(moving) : null

  return (
    <section className="sec mt" id="region" aria-labelledby="hReg" style={{ marginTop: 40 }}>
      <div className="shead">
        <div className="tx">
          <h2 id="hReg">Data region</h2>
          <p>
            Where {NAME} keeps your workspace's task records and audit log, and, for tasks that run on our cloud, their sandboxes and transcripts. Company runners keep their own
            data wherever you run them.
          </p>
        </div>
      </div>
      <div className="regions" role="radiogroup" aria-label="Data region">
        {loading
          ? REG.map((r) => (
              <div key={r.id} className="reg">
                <span className="sk" style={{ height: 14, width: 90 }} />
                <span className="sk" style={{ height: 10, width: 60, marginTop: 6 }} />
              </div>
            ))
          : REG.map((r) => (
              <button key={r.id} type="button" className="reg" role="radio" aria-checked={r.id === region} onClick={() => pick(r)}>
                <b>{r.n}</b>
                <small>{r.c}</small>
                <span className="fl">{r.code}</span>
                {r.id === region ? (
                  <span className="tag ok now">
                    <i />
                    Current
                  </span>
                ) : moving === r.id ? (
                  <span className="tag blue now">
                    <i />
                    Moving here
                  </span>
                ) : null}
              </button>
            ))}
      </div>
      {to && (
        <div className="card">
          <div className="move">
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 13.5 }}>
              <span className="spin" />
              <b style={{ fontWeight: 500 }}>
                Moving to {to.n} · {to.c}
              </b>
              <span className="muted" style={{ marginLeft: 'auto', fontSize: 12.5 }}>
                Started just now by Akashdeep · up to 24 hours
              </span>
            </div>
            <div className="bar">
              <i style={{ width: '3%' }} />
            </div>
            <small className="muted" style={{ fontSize: 12.5 }}>
              Copying the audit log first. Tasks keep running.{' '}
              <button type="button" className="btn ghost sm" style={{ height: 24, padding: '0 6px', textDecoration: 'underline' }} onClick={onCancel}>
                Cancel the move
              </button>
            </small>
          </div>
        </div>
      )}

      <Dialog
        open={pend !== null}
        onClose={() => setPend(null)}
        noValidate
        title={pend ? `Move your workspace’s data to ${pend.n}?` : ''}
        sub={pend && `Task records, the audit log and transcripts for tasks on our cloud move from ${cur.c} to ${pend.c}. Company runners are not affected.`}
        actions={
          <>
            <button type="submit" className="btn" value="cancel" formNoValidate>
              Cancel
            </button>
            <button type="submit" className="btn pri" value="go">
              Start the move
            </button>
          </>
        }
        onSubmit={(v, e) => {
          if (v !== 'go' || !pend) return
          // Read the field itself, so a value typed just before the click counts.
          const value = (e.currentTarget.elements.namedItem('regType') as HTMLInputElement | null)?.value ?? typed
          if (value.trim().toLowerCase() !== pend.c.toLowerCase()) {
            setBad(true)
            return false
          }
          onMove(pend.id)
        }}
      >
        <ul className="rg-list">
          <li>It takes up to 24 hours. Tasks keep running the whole time.</li>
          <li>For about 10 minutes at the end, the audit log is read-only.</li>
          <li>When it's done, nothing is left behind in the old region. We email the 5 owners and admins.</li>
        </ul>
        <div className="fld">
          <label htmlFor="regType">
            Type <b className="mono">{pend?.c.toLowerCase()}</b> to confirm
          </label>
          <input
            className={cx('inp mono', bad && 'bad')}
            id="regType"
            name="regType"
            autoComplete="off"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              // Enter in the field submits as "Start the move", as the design's form does.
              if (e.key === 'Enter') {
                e.preventDefault()
                e.currentTarget.form?.querySelector<HTMLButtonElement>('button[value=go]')?.click()
              }
            }}
          />
          {bad && <span className="err">That doesn't match.</span>}
        </div>
      </Dialog>
    </section>
  )
}
