// "A day under these rules": the page's special moment. Pick a person and
// the two session rules, and see their real Tuesday: when they are asked to
// sign in again, when they are signed out, and how long an open laptop stays
// useful to someone else. Saving applies the rules (sample: nothing is sent).
import { useState } from 'react'
import { Avatar } from '@/app/ui-kit/avatar'
import { cx } from '@/app/ui-kit/cx'
import { useQuery } from '@tanstack/react-query'
import { DAYS, H1, IDLES, LENGTHS, PEOPLE, dayFrom, dur, hm, pct, simulate, type Day } from './security.data'
import { daysQuery, secApi, useLive } from './security.api'
import { errText } from '@/app/org/api'

const AXIS = [8, 10, 12, 14, 16, 18, 20, 22]

export function DayUnderRules({ loading, fresh, toast }: { loading: boolean; fresh: boolean; toast: (msg: string) => void }) {
  const live = useLive()
  // Live: the workspace's saved rules (no limit set reads as the longest choice).
  const start = live
    ? {
        len: LENGTHS.find(([h]) => h === live.data.sessions.maxHours)?.[0] ?? 168,
        idle: IDLES.find(([h]) => Math.round(h * 60) === live.data.sessions.idleMinutes)?.[0] ?? 4,
      }
    : { len: fresh ? 168 : 12, idle: fresh ? 4 : 1 }
  // Live: the three most active people's latest real day.
  const dQ = useQuery({ ...daysQuery(live?.ws ?? ''), enabled: !!live })
  const liveDays: Record<string, Day & { weekday: string }> | null = live
    ? Object.fromEntries((dQ.data ?? []).map((p) => [p.name, { ...dayFrom(p.acts), role: [p.role[0]!.toUpperCase() + p.role.slice(1), p.groups].filter(Boolean).join(' · ') }]))
    : null
  const people = liveDays ? Object.keys(liveDays) : PEOPLE
  const [pick, setWho] = useState('Meera Iyer')
  const who = people.includes(pick) ? pick : (people[0] ?? '')
  const [len, setLen] = useState(start.len)
  const [idle, setIdle] = useState(start.idle)
  const [saved, setSaved] = useState(start)

  const empty: Day & { weekday: string } = { role: '', note: live && dQ.isPending ? '' : 'Nobody has done anything here in the last two weeks yet. Days show up once people start tasks and review work.', acts: [], gaps: [], weekday: 'day' }
  const d = liveDays ? (liveDays[who] ?? empty) : { ...DAYS[who]!, weekday: 'Tuesday' }
  const { asks, outs } = simulate(who, len, idle, d)
  const n = asks.length
  const extra = asks.filter((a) => a[1] !== 'first')
  const dirty = len !== saved.len || idle !== saved.idle
  const run = `${who}|${len}|${idle}`

  return (
    <section className="card day sec" id="sessions" aria-labelledby="hDay">
      <div className="dhead">
        <div className="tx">
          <h2 id="hDay">A day under these rules</h2>
          <p>
            Every security setting is a trade between how often people are interrupted and how long an open laptop stays useful to someone else. See it on {live ? 'a real day from your team' : 'a real Tuesday'} before you
            save it.
          </p>
        </div>
        <div className="people" role="group" aria-label="Whose day">
          {!loading &&
            people.map((p) => (
              <button key={p} type="button" className="pp" aria-pressed={p === who} onClick={() => setWho(p)}>
                <Avatar name={p} />
                {p.split(' ')[0]}
              </button>
            ))}
        </div>
      </div>
      <div className="knobs">
        <Knob label="Sign-ins last" hint="then everyone signs in again" aria="Sign-ins last" options={LENGTHS} value={len} onChange={setLen} />
        <Knob label="Sign out after no activity for" hint="on every device" aria="Idle timeout" options={IDLES} value={idle} onChange={setIdle} />
      </div>
      <div style={{ fontSize: 13.5, color: 'var(--soft)' }}>
        {!loading && (
          <>
            {who && <b style={{ fontWeight: 500, color: 'var(--ink)' }}>{`${who}\u2019s ${d.weekday}.`}</b>} {d.note}
          </>
        )}
      </div>
      {loading ? (
        <div className="strip" role="img">
          <div className="sk" style={{ position: 'absolute', inset: '36px 0 20px' }} />
        </div>
      ) : (
        <div className="strip" role="img" aria-label={`${who}'s day: asked to sign in ${n} times, at ${asks.map((a) => hm(a[0])).join(', ')}.`}>
          <div className="base" />
          {outs.map(([a, b], i) => (
            <div
              key={`${run}o${i}`}
              className="out"
              style={{
                left: `${pct(a)}%`,
                width: `${pct(Math.min(b, H1)) - pct(a)}%`,
              }}
            />
          ))}
          {d.acts.map(([a, b, t, ph], i) => (
            <div
              key={`${who}a${i}`}
              className={cx('blk2', ph && 'ph')}
              style={{
                left: `${pct(a)}%`,
                width: `${Math.max(0.6, pct(b) - pct(a))}%`,
              }}
              title={`${hm(a)} to ${hm(b)}: ${t}${ph ? ' (phone app)' : ''}`}
            />
          ))}
          {d.gaps
            .filter((g) => g[1] - g[0] > 0.6)
            .map(([a, b, t]) => (
              <span key={`${who}g${t}`} className="lab2" style={{ left: `${pct((a + b) / 2)}%` }}>
                {t}
              </span>
            ))}
          {asks.map(([t, k], i) => {
            const [clock, ap] = hm(t).split(' ')
            return (
              <div
                key={`${run}k${i}`}
                className={cx('ask', k === 'first' && 'first', i % 2 === 1 && 'hi')}
                style={{ left: `${pct(t)}%`, animationDelay: `${i * 60}ms` }}
                title={k === 'first' ? 'Signs in for the day' : k === 'idle' ? `Signed out after ${dur(idle)} away` : `Sign-in reached ${dur(len)}`}
              >
                <span>
                  {clock}
                  <em>{'\u202f' + ap}</em>
                </span>
                <i />
              </div>
            )
          })}
        </div>
      )}
      <div className="axis" aria-hidden>
        {!loading &&
          AXIS.map((h) => (
            <span key={h} style={{ left: `${pct(h)}%` }}>
              {h > 12 ? h - 12 : h}
              {h >= 12 ? 'pm' : 'am'}
            </span>
          ))}
      </div>
      <div className="dleg">
        <span>
          <i
            style={{
              background: 'linear-gradient(90deg,#ffb38a,#ff8aa8 55%,#9db4ff)',
            }}
          />
          Working on a laptop
        </span>
        <span>
          <i style={{ background: 'linear-gradient(90deg,#9db4ff,#7ad3c0)' }} />
          On the phone app
        </span>
        <span>
          <i
            style={{
              background: 'repeating-linear-gradient(135deg,var(--faint) 0 2px,transparent 2px 5px)',
            }}
          />
          Signed out
        </span>
        <span>
          <i
            style={{
              background: 'var(--ink)',
              width: 8,
              height: 8,
              borderRadius: '50%',
            }}
          />
          Asked to sign in again
        </span>
      </div>
      <div className="score">
        {loading ? (
          // As the design shows its first load: the default figures, not yet worked out.
          <>
            <div>
              <small>Times asked to sign in</small>
              <b>3</b>
              <span />
            </div>
            <div>
              <small>An open, unattended laptop stays signed in</small>
              <b>1 hour</b>
              <span>at most, then it locks itself</span>
            </div>
            <div className="sv">
              <button type="button" className="btn pri" disabled>
                Save for everyone
              </button>
              <small style={{ fontSize: 12 }}>Saved. Okta's own limit applies if shorter.</small>
            </div>
          </>
        ) : (
          <>
            <div>
              <small>Times asked to sign in</small>
              <b>{n}</b>
              <span>
                {n === 1
                  ? 'Just the morning sign-in.'
                  : `The morning, then ${[...new Set(extra.map((a) => (a[1] === 'idle' ? 'after being away' : 'when the sign-in ran out')))].join(' and ')}.`}
              </span>
            </div>
            <div>
              <small>An open, unattended laptop stays signed in</small>
              <b>{dur(idle).replace('minutes', 'min')}</b>
              <span>{idle >= 4 ? 'Long enough for lunch with the screen unlocked.' : idle <= 0.25 ? 'Tight. People notice it.' : 'at most, then it signs itself out'}</span>
            </div>
            <div className="sv">
              <button
                type="button"
                className="btn pri"
                disabled={!dirty}
                onClick={() => {
                  const done = () => {
                    setSaved({ len, idle })
                    toast('Saved. It applies at each person’s next sign-in; nobody is signed out now.')
                  }
                  if (!live) return done()
                  secApi.saveSessions(live.ws, len, Math.round(idle * 60)).then(
                    () => {
                      done()
                      live.refresh()
                    },
                    (e) => toast(errText(e)),
                  )
                }}
              >
                Save for everyone
              </button>
              <small style={{ fontSize: 12 }}>{dirty ? 'Not saved yet. Try the other people first.' : 'Saved. Okta’s own limit applies if it’s shorter.'}</small>
            </div>
          </>
        )}
      </div>
    </section>
  )
}

function Knob({
  label,
  hint,
  aria,
  options,
  value,
  onChange,
}: {
  label: string
  hint: string
  aria: string
  options: [number, string][]
  value: number
  onChange: (v: number) => void
}) {
  return (
    <div className="knob">
      <span className="lb">
        {label} <small>{hint}</small>
      </span>
      <div className="seg" role="group" aria-label={aria}>
        {options.map(([v, l]) => (
          <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>
            {l}
          </button>
        ))}
      </div>
    </div>
  )
}
