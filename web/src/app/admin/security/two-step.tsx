// "Two-step sign-in" for the people who sign in with GitHub: required or
// not, which methods count, and who still has to set one up.
import { useState } from 'react'
import { Avatar } from '@/app/ui-kit/avatar'
import { Switch } from '@/app/ui-kit/controls'
import { NAME } from '@/lib/brand'

const METHODS: [string, string][] = [
  ['Passkeys', 'Face ID, Touch ID or Windows Hello. Can’t be phished.'],
  ['Security keys', 'A hardware key on a keyring.'],
  ['Authenticator app', 'Six-digit codes from an app.'],
  ['Text message', 'Off: a stolen phone number gets the code too.'],
]

export function TwoStep({ loading, fresh, toast }: { loading: boolean; fresh: boolean; toast: (msg: string) => void }) {
  const [req, setReq] = useState(!fresh)
  const [meth, setMeth] = useState([true, true, true, false])
  const [nudged, setNudged] = useState(false)

  const pickMethod = (i: number, on: boolean) => {
    const next = meth.map((x, j) => (j === i ? on : x))
    if (!next.some(Boolean)) return toast('Keep at least one method')
    setMeth(next)
    if (i === 3 && on) toast('Text messages allowed. Consider passkeys instead: a stolen phone number gets the code too.')
    else toast('Saved')
  }

  return (
    <section className="sec" id="twostep" aria-labelledby="hTwo">
      <div className="shead">
        <div className="tx">
          <h2 id="hTwo">Two-step sign-in</h2>
          <p>Okta already asks the 42 people who sign in through it. This covers the 6 who sign in with GitHub, where {NAME} asks itself.</p>
        </div>
      </div>
      <div className="card">
        <div className="row">
          <div className="rl">
            <b>Required for everyone</b>
            <small>{req ? 'People without it set up are asked to add a method at their next sign-in, and can’t skip.' : 'Optional. People can turn it on for themselves.'}</small>
          </div>
          <div className="rc">
            <Switch
              checked={req}
              label="Two-step sign-in required"
              onChange={(on) => {
                setReq(on)
                toast(on ? 'Two-step sign-in is required. Liam and Omar set it up at their next sign-in.' : 'Two-step sign-in is optional now. Admins were alerted.')
              }}
            />
          </div>
        </div>
        <div className="meth">
          {METHODS.map(([b, s], i) => (
            <label key={b} className="mt2">
              <span className="tp">
                <b>{b}</b>
                <input type="checkbox" checked={meth[i]} onChange={(e) => pickMethod(i, e.target.checked)} />
              </span>
              <small>{s}</small>
            </label>
          ))}
        </div>
        <div className="cov">
          {loading ? (
            <span className="sk" style={{ height: 10, width: '100%' }} />
          ) : fresh ? (
            <>
              <span style={{ fontSize: 13 }}>
                GitHub sign-ins: <b style={{ fontWeight: 500 }}>1 of 4</b> active people have two-step set up.
              </span>
              <div className="bar" role="img" aria-label="1 of 4 set up">
                <i style={{ flex: 1, background: 'var(--add)' }} />
                <i style={{ flex: 3, background: 'var(--warn)' }} />
              </div>
              <span className="muted" style={{ fontSize: 12.5 }}>
                Not required yet
              </span>
            </>
          ) : (
            <>
              <span style={{ fontSize: 13 }}>
                GitHub sign-ins: <b style={{ fontWeight: 500 }}>2 of 4</b> active people set up
              </span>
              <div className="bar" role="img" aria-label="2 of 4 set up">
                <i style={{ flex: 2, background: 'var(--add)' }} />
                <i style={{ flex: 2, background: 'var(--warn)' }} />
              </div>
              <span className="who" style={{ gap: 6 }}>
                <Avatar name="Liam O’Connor" size="sm" />
                <Avatar name="Omar Siddiqui" size="sm" />
                <span style={{ fontSize: 12.5, color: 'var(--soft)' }}>Liam and Omar {req ? 'will be asked at their next sign-in' : 'haven’t set it up'}</span>
              </span>
              <button
                type="button"
                className="btn sm"
                disabled={nudged}
                onClick={() => {
                  setNudged(true)
                  toast('Emailed Liam and Omar a link to set up two-step sign-in')
                }}
              >
                {nudged ? 'Reminded' : 'Remind them'}
              </button>
            </>
          )}
        </div>
      </div>
    </section>
  )
}
