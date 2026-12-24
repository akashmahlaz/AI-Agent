// Notifications: what is worth interrupting you for, the paired phone with
// its test notification, and quiet hours. Kept on this page for now.
import { useEffect, useRef, useState } from 'react'
import { NAME } from '@/lib/brand'
import { EVENTS } from '../settings.data'
import s from '../settings.module.css'
import { cx, Sec, useStore, wait } from '../store'

export function Notifications() {
  const store = useStore()
  const [push, setPush] = useState(false)
  const [paired, setPaired] = useState(true)
  const [quiet, setQuiet] = useState(true)
  const [clock] = useState(() => {
    const d = new Date()
    return d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0')
  })
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  const testPush = async () => {
    setPush(false)
    await wait(150)
    setPush(true)
    store.toast('Test notification sent to your iPhone')
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setPush(false), 5000)
  }
  const unpair = async () => {
    const r = await store.dialog({
      title: 'Unpair this iPhone?',
      text: 'You will stop getting phone notifications. Pair again any time from the mobile app.',
      actions: [
        ['Cancel', 'cancel'],
        ['Unpair', 'ok', 'redfill'],
      ],
    })
    if (r !== 'ok') return
    setPaired(false)
    store.toast('iPhone unpaired')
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
            {EVENTS.map(([t, d, ...v]) => (
              <tr key={t}>
                <td>
                  <b>{t}</b>
                  {d && <small>{d}</small>}
                </td>
                {v.map((on, j) => (
                  <td key={j}>
                    <input type="checkbox" className={s.sw} defaultChecked={on} aria-label={`${t}: ${['email', 'phone', 'in app'][j]}`} />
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
              <b>{paired ? 'iPhone · paired Dec 2' : 'No phone paired'}</b>
              <small>Follow tasks and answer the agents from the app. Approvals open the review on your phone, and nothing merges without you.</small>
              <div style={{ display: 'flex', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
                <button type="button" className={s.btn} disabled={!paired} onClick={() => void testPush()}>
                  Send a test notification
                </button>
                <button type="button" className={cx(s.btn, s.red)} disabled={!paired} onClick={() => void unpair()}>
                  Unpair
                </button>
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
              <input type="checkbox" className={s.sw} checked={quiet} onChange={(e) => setQuiet(e.target.checked)} aria-label="Quiet hours" />
            </div>
          </div>
          {quiet && (
            <div className={s.row}>
              <div className={s.rl}>
                <b>From</b>
              </div>
              <div className={s.rc}>
                <select className={s.sel} style={{ width: 110 }} aria-label="Quiet hours start" defaultValue="22:00">
                  <option>21:00</option>
                  <option>22:00</option>
                  <option>23:00</option>
                </select>
                <span style={{ color: 'var(--faint)' }}>to</span>
                <select className={s.sel} style={{ width: 110 }} aria-label="Quiet hours end" defaultValue="08:00">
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
              <input type="checkbox" className={s.sw} defaultChecked aria-label="Let urgent asks through" />
            </div>
          </div>
        </div>
      </div>
    </Sec>
  )
}
