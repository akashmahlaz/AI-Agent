// Notifications: what is worth interrupting you for and quiet hours, saved
// to your preferences (PUT /preferences); notifications on this device go
// through web push (usePushDevice).
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { api } from '@/lib/api'
import { NAME } from '@/lib/brand'
import { usePushDevice } from '@/lib/use-push'
import { EVENTS } from '../settings.data'
import s from '../settings.module.css'
import { cx, Sec, useStore, wait } from '../store'

/** Each event's key in the saved choices, in the order of EVENTS. */
const EVENT_KEYS = ['review', 'question', 'checks', 'merged', 'limit', 'weekly', 'billing'] as const
const CHANNELS = ['email', 'phone', 'app'] as const
type Chans = Partial<Record<(typeof CHANNELS)[number], boolean>>
type Quiet = { on: boolean; from: string; to: string; urgent: boolean }
type NPrefs = { notifications: Record<string, Chans>; quietHours: Quiet }

export function Notifications() {
  const store = useStore()
  const qc = useQueryClient()
  const { data: prefs } = useQuery({ queryKey: ['preferences'], queryFn: () => api<NPrefs>('/preferences') })
  const save = async (patch: Partial<NPrefs>, label: string) => {
    qc.setQueryData(['preferences'], (old: NPrefs | undefined) => (old ? { ...old, ...patch } : old))
    try {
      qc.setQueryData(['preferences'], await api<NPrefs>('/preferences', { method: 'PUT', body: JSON.stringify(patch) }))
      store.toast(label)
    } catch (e) {
      void qc.invalidateQueries({ queryKey: ['preferences'] })
      store.toast(e instanceof Error ? e.message : 'Could not save that')
    }
  }
  const on = (i: number, j: number, fallback: boolean) => prefs?.notifications[EVENT_KEYS[i]!]?.[CHANNELS[j]!] ?? fallback
  const toggle = (i: number, j: number, value: boolean) => {
    const key = EVENT_KEYS[i]!
    const cur: Record<string, Chans> = { ...(prefs?.notifications ?? {}) }
    cur[key] = { ...Object.fromEntries(CHANNELS.map((c, k) => [c, on(i, k, EVENTS[i]![2 + k] as boolean)])), [CHANNELS[j]!]: value }
    void save({ notifications: cur }, 'Notifications saved')
  }
  const q: Quiet = prefs?.quietHours ?? { on: false, from: '22:00', to: '07:00', urgent: true }
  const setQ = (patch: Partial<Quiet>) => void save({ quietHours: { ...q, ...patch } }, 'Quiet hours saved')
  const [push, setPush] = useState(false)
  // This device's notifications (web push): on, off and a test.
  const device = usePushDevice()
  const paired = device.on
  const quiet = q.on
  const [clock] = useState(() => {
    const d = new Date()
    return d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0')
  })
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  const testPush = async () => {
    setPush(false)
    let sent = 0
    try {
      sent = await device.test()
    } catch (e) {
      store.toast(e instanceof Error ? e.message : 'Could not send a test')
      return
    }
    if (!sent) {
      store.toast('No device got it. Turn notifications off and on again here.')
      return
    }
    await wait(150)
    setPush(true)
    store.toast(`Test notification sent to ${device.label || 'this device'}`)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setPush(false), 5000)
  }
  const pair = async () => {
    const r = await device.enable()
    if (r === 'on') store.toast(`Notifications on for ${device.label || 'this device'}`)
    else if (r === 'denied') store.toast('Notifications are blocked for this site. Allow them in your browser settings.')
    else store.toast("This browser can't show notifications")
  }
  const unpair = async () => {
    const r = await store.dialog({
      title: 'Turn off notifications here?',
      text: 'You will stop getting notifications on this device. Turn them on again any time from here.',
      actions: [
        ['Cancel', 'cancel'],
        ['Turn off', 'ok', 'redfill'],
      ],
    })
    if (r !== 'ok') return
    try {
      await device.disable()
      store.toast('Notifications off on this device')
    } catch (e) {
      store.toast(e instanceof Error ? e.message : 'Could not turn them off')
    }
  }

  return (
    <Sec id="notifications" desc="The team works while you're away. Choose what is worth interrupting you for, and where.">
      <div className={s.card}>
        <table className={cx(s.tbl, s.nmatrix)}>
          <thead>
            <tr>
              <th>When</th>
              <th>Email</th>
              <th>Phone</th>
              <th>In app</th>
            </tr>
          </thead>
          <tbody>
            {EVENTS.map(([t, d, ...v], i) => (
              <tr key={t}>
                <td>
                  <b>{t}</b>
                  {d && <small>{d}</small>}
                </td>
                {v.map((def, j) => (
                  <td key={j}>
                    <input type="checkbox" className={s.sw} checked={on(i, j, def)} onChange={(e) => toggle(i, j, e.target.checked)} aria-label={`${t}: ${['email', 'phone', 'in app'][j]}`} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className={s.blk}>
        <h2>Your phone</h2>
        <div className={s.card}>
          <div className={s.phonerow}>
            <div className={s.phone} aria-hidden>
              <div className={s.clock}>{clock}</div>
              <div className={s.date}>Thursday, 24 December</div>
              <div className={cx(s.push, push && s.on)}>
                <div className={s.ph}>
                  <span className={s.mark} />
                  <span>{NAME}</span>
                  <span style={{ marginLeft: 'auto' }}>now</span>
                </div>
                <b>Ready for review</b>Add UPI payments at checkout · 212 tests passed. Tap to review.
              </div>
            </div>
            <div className={s.rl}>
              <b>{paired ? `${device.label || 'This device'} · notifications on` : device.supported ? 'Notifications are off on this device' : "This browser can't show notifications"}</b>
              <small>Follow tasks and answer the agents from the app. Approvals open the review on your phone, and nothing merges without you.</small>
              <div style={{ display: 'flex', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
                {paired ? (
                  <>
                    <button type="button" className={s.btn} onClick={() => void testPush()}>
                      Send a test notification
                    </button>
                    <button type="button" className={cx(s.btn, s.red)} onClick={() => void unpair()}>
                      Turn off
                    </button>
                  </>
                ) : (
                  <button type="button" className={s.btn} disabled={!device.supported || device.busy} onClick={() => void pair()}>
                    {device.busy ? 'Turning on…' : 'Turn on notifications here'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
      <div className={s.blk}>
        <h2>Quiet hours</h2>
        <div className={s.card}>
          <div className={s.row}>
            <div className={s.rl}>
              <b>Hold phone notifications</b>
              <small>Agents keep working. You get one summary when quiet hours end.</small>
            </div>
            <div className={s.rc}>
              <input type="checkbox" className={s.sw} checked={quiet} onChange={(e) => setQ({ on: e.target.checked })} aria-label="Quiet hours" />
            </div>
          </div>
          {quiet && (
            <div className={s.row}>
              <div className={s.rl}>
                <b>From</b>
              </div>
              <div className={s.rc}>
                <select className={s.sel} style={{ width: 110 }} aria-label="Quiet hours start" value={q.from} onChange={(e) => setQ({ from: e.target.value })}>
                  <option>21:00</option>
                  <option>22:00</option>
                  <option>23:00</option>
                </select>
                <span style={{ color: 'var(--faint)' }}>to</span>
                <select className={s.sel} style={{ width: 110 }} aria-label="Quiet hours end" value={q.to} onChange={(e) => setQ({ to: e.target.value })}>
                  <option>06:00</option>
                  <option>07:00</option>
                  <option>08:00</option>
                </select>
              </div>
            </div>
          )}
          <div className={s.row}>
            <div className={s.rl}>
              <b>Let urgent asks through</b>
              <small>When an agent is blocked and cannot continue without you.</small>
            </div>
            <div className={s.rc}>
              <input type="checkbox" className={s.sw} checked={q.urgent} onChange={(e) => setQ({ urgent: e.target.checked })} aria-label="Let urgent asks through" />
            </div>
          </div>
        </div>
      </div>
    </Sec>
  )
}
