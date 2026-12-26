// 9. Scheduled maintenance: a countdown, a timeline of tonight with the
// 30-minute window, and what happens to each running task. When the status
// page has a window planned (GET /status/maintenance), this is that window:
// its times, the person's own running tasks and the schedules it moves
// (GET /status/maintenance/{id}/affected), and a real "Email me when it's
// done". With none planned it shows the design's night.
import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { api } from '@/lib/api'
import { cx, Icon, route, s, Section, Spin, TopBar, useTimers, type StateProps } from './parts'

const START = 29 * 60 + 41
const H = 3_600_000

interface Window {
  id: string
  title: string
  impact: string | null
  startsAt: string
  plannedEnd: string | null
}
interface Affected {
  startsAt: string
  endsAt: string
  tasks: { id: string; title: string; repo: string | null; likelyDone: string | null; pauses: boolean }[]
  schedules: { id: string; title: string; repo: string | null; movedTo: string }[]
  email: string
  subscribed: boolean
}

const hm = (d: Date) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
const zone = (d: Date) => new Intl.DateTimeFormat([], { timeZoneName: 'short' }).formatToParts(d).find((p) => p.type === 'timeZoneName')?.value ?? ''
const repoName = (r: string | null) => (r ? (r.split('/').pop() ?? r) : 'all repositories')

/** "Tonight", "Today", "Tomorrow" or the date. */
function dayWord(d: Date) {
  const today = new Date()
  const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1)
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString()
  if (same(d, today)) return d.getHours() >= 18 ? 'Tonight' : 'Today'
  if (same(d, tomorrow)) return d.getHours() < 6 ? 'Tonight' : 'Tomorrow'
  return d.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' })
}

function clock(sec: number) {
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), x = sec % 60
  return (h ? `${h}:${String(m).padStart(2, '0')}` : String(m)) + ':' + String(x).padStart(2, '0')
}

export function MaintState({ onMenu, toast }: StateProps) {
  const { every } = useTimers()
  const [left, setLeft] = useState(START)
  const [ticked, setTicked] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [sampleOn, setSampleOn] = useState(false)
  const qc = useQueryClient()
  const mQ = useQuery({ queryKey: ['status', 'maintenance'], queryFn: () => api<{ maintenance: Window[] }>('/status/maintenance'), staleTime: 30_000 })
  const w = mQ.data?.maintenance[0]
  const aKey = ['status', 'maintenance', w?.id, 'affected'] as const
  const aQ = useQuery({ queryKey: aKey, queryFn: () => api<Affected>(`/status/maintenance/${w!.id}/affected`), enabled: !!w })
  const a = aQ.data

  useEffect(() => {
    const t = every(() => {
      setTicked(true)
      setLeft((x) => x - 1)
      setNow(Date.now())
    }, 1000)
    return () => clearInterval(t)
  }, [every])

  // The live window, when there is one.
  const start = w ? new Date(w.startsAt) : null
  const end = w ? new Date(w.plannedEnd ?? new Date(w.startsAt).getTime() + 24 * H) : null
  const on = !!start && start.getTime() <= now
  const secs = start && end ? Math.max(0, Math.round(((on ? end : start).getTime() - now) / 1000)) : left
  // The timeline: four hours with the window in its third hour, as drawn.
  const axis0 = start ? new Date(Math.floor((start.getTime() - 2 * H) / H) * H) : null
  const pct = (t: number) => (axis0 ? Math.min(100, Math.max(0, ((t - axis0.getTime()) / (4 * H)) * 100)) : 0)
  const mins = start && end ? Math.round((end.getTime() - start.getTime()) / 60000) : 30

  const m = Math.floor(left / 60), sec = left % 60
  return (
    <Section>
      <TopBar
        onMenu={onMenu}
        title="Scheduled maintenance"
        repo={start && end ? `${dayWord(start)}, ${hm(start)} to ${hm(end)} ${zone(start)}` : 'Tonight, 02:00 to 02:30 IST'}
        right={
          <Link className={cx(s.btn, s.sm)} to={route('/status')}>
            Status page
          </Link>
        }
      />
      <div className={s.center}>
        <div className={s.cin}>
          <span className={s.count}>
            <Icon n="clock" />
            <span>{w ? `${on ? 'Ends in' : 'Starts in'} ${clock(secs)}` : `Starts in ${m}:${String(sec).padStart(2, '0')}`}</span>
          </span>
          <h1>{w ? w.title : "We're upgrading the sandboxes tonight"}</h1>
          <p className={s.lead}>
            {w && start && end
              ? `${w.impact ? w.impact + ' ' : ''}From ${hm(start)} to ${hm(end)} ${zone(start)}, running tasks pause on their own and pick up again afterwards. You don't need to do anything.`
              : "From 02:00 to 02:30 IST, cloud sandboxes move to faster storage. Running tasks pause on their own and pick up again afterwards. You don't need to do anything."}
          </p>
          <div className={s.tl}>
            <div className={s.tlbar}>
              <div className={s.win} style={start && end ? { left: pct(start.getTime()) + '%', width: pct(end.getTime()) - pct(start.getTime()) + '%' } : { left: '50%', width: '12.5%' }}>
                <span>{mins < 120 ? `${mins} min` : `${Math.round(mins / 60)} h`}</span>
              </div>
              {/* Before the first tick the design draws "now" at 37.6%. */}
              <div className={s.now} style={{ left: w ? pct(now) + '%' : ticked ? `${50 - (left / 60 / 240) * 100}%` : '37.6%' }} />
            </div>
            <div className={s.tlax}>
              {axis0
                ? [0, 1, 2, 3, 4].map((i) => <span key={i}>{hm(new Date(axis0.getTime() + i * H))}</span>)
                : ['00:00', '01:00', '02:00', '03:00', '04:00'].map((t) => <span key={t}>{t}</span>)}
            </div>
          </div>
          <div className={cx(s.mlist, s.bx)}>
            {a && start && end ? (
              <ul>
                {a.tasks.map((t) => (
                  <li key={t.id}>
                    <Spin />
                    <span>
                      {t.title}
                      <small>
                        {repoName(t.repo)}
                        {!t.pauses && t.likelyDone ? ` · likely done before ${hm(start)}` : ''}
                      </small>
                    </span>
                    <span className={s.r}>
                      {t.pauses ? (
                        <>
                          pauses {hm(start)}
                          <br />
                          resumes {hm(end)}
                        </>
                      ) : (
                        'no pause'
                      )}
                    </span>
                  </li>
                ))}
                {a.schedules.map((x) => (
                  <li key={x.id}>
                    <Icon n="clock" style={{ color: 'var(--faint)' }} />
                    <span>
                      {x.title || 'Scheduled automation'}
                      <small>automation · {repoName(x.repo)}</small>
                    </span>
                    <span className={s.r}>moved to {hm(new Date(x.movedTo))}</span>
                  </li>
                ))}
                {!a.tasks.length && !a.schedules.length && (
                  <li>
                    <Icon n="clock" style={{ color: 'var(--faint)' }} />
                    <span>
                      Nothing of yours is running<small>tasks you start before it wait for it to end</small>
                    </span>
                    <span className={s.r}>no pause</span>
                  </li>
                )}
              </ul>
            ) : (
              <ul>
                <li>
                  <Spin />
                  <span>
                    Upgrade to React 19<small>dukaan-web · likely done before 02:00</small>
                  </span>
                  <span className={s.r}>no pause</span>
                </li>
                <li>
                  <Spin />
                  <span>
                    Speed up the deploy pipeline<small>ride-share-server</small>
                  </span>
                  <span className={s.r}>
                    pauses 02:00
                    <br />
                    resumes 02:30
                  </span>
                </li>
                <li>
                  <Icon n="clock" style={{ color: 'var(--faint)' }} />
                  <span>
                    Nightly dependency check<small>automation · all repositories</small>
                  </span>
                  <span className={s.r}>moved to 02:45</span>
                </li>
              </ul>
            )}
          </div>
          <div className={s.acts}>
            <Link className={cx(s.btn, s.pri)} to={route('/status')}>
              Follow it on the status page
            </Link>
            <label style={{ display: 'inline-flex', gap: 10, alignItems: 'center', fontSize: '13.5px', color: 'var(--soft)', cursor: 'pointer' }}>
              <input
                type="checkbox"
                className={s.sw}
                checked={a ? a.subscribed : sampleOn}
                onChange={(e) => {
                  const v = e.target.checked
                  if (!w || !a || !end) {
                    setSampleOn(v)
                    return toast(v ? "We'll email akashdeep@kirana.example at 02:30" : 'No email for this one')
                  }
                  qc.setQueryData<Affected>(aKey, { ...a, subscribed: v })
                  api<{ email: string }>(`/status/maintenance/${w.id}/subscribe`, { method: 'POST', body: JSON.stringify({ on: v }) }).then(
                    (r) => toast(v ? `We'll email ${r.email} at ${hm(end)}` : 'No email for this one'),
                    () => {
                      qc.setQueryData<Affected>(aKey, { ...a, subscribed: !v })
                      toast('Couldn\u2019t save that. Try again.')
                    },
                  )
                }}
              />
              Email me when it's done
            </label>
          </div>
        </div>
      </div>
    </Section>
  )
}
