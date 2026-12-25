// 7 · Notification settings: choose what may reach you, and the preview
// shows exactly what your lock screen will get.
import { useImperativeHandle, useRef, useState, type Ref } from 'react'
import { NAME } from '@/lib/brand'
import { NOTIFY, PREVIEWS, PREVIEW_ORDER, type NotifyKind } from '../mobile.data'
import { c, Chev, Screen, Tabs, type TabId } from '../parts'
import { setTheme, useDark } from '../theme'
import s from '../mobile.module.css'

export interface SettingsHandle {
  doneSwitch: () => HTMLElement | null
  /** Turns a kind on, as a tap on its switch would. */
  turnOn: (k: NotifyKind) => void
}

export function SettingsScreen({ ref, badge, name = 'Akashdeep', onTab }: { ref?: Ref<SettingsHandle>; badge: number; name?: string; onTab?: (t: TabId) => void }) {
  const [on, setOn] = useState<Record<NotifyKind, boolean>>(() => Object.fromEntries(NOTIFY.map((n) => [n.k, n.on])) as Record<NotifyKind, boolean>)
  const [pick, setPick] = useState<NotifyKind | null>(null)
  // Each change plays the preview's entrance again.
  const [shown, setShown] = useState(0)
  const doneSw = useRef<HTMLInputElement>(null)
  const dark = useDark()

  const toggle = (k: NotifyKind, v: boolean) => {
    setOn((o) => ({ ...o, [k]: v }))
    setPick(v ? k : null)
    setShown((n) => n + 1)
  }
  useImperativeHandle(ref, () => ({ doneSwitch: () => doneSw.current, turnOn: (k) => toggle(k, true) }), [])

  const kinds = PREVIEW_ORDER.filter((k) => on[k])
  const k = pick && on[pick] ? pick : kinds[0]
  const count = NOTIFY.filter((n) => on[n.k]).length

  return (
    <Screen time="9:03">
      <div className={s.h1} style={{ paddingTop: 8 }}>
        Settings
      </div>
      <div className={s.body}>
        <div className={s.prof}>
          <span className={s.av}>{name.charAt(0).toUpperCase()}</span>
          <div>
            <b>{name}</b>
            <small>Owner · Kirana Labs</small>
          </div>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8">
            <path d="M6 3.5L10.5 8 6 12.5" />
          </svg>
        </div>
        <div className={s.prev}>
          <div className={s.cap}>
            <span>What reaches your lock screen</span>
            <span>{count ? `${count} kind${count > 1 ? 's' : ''}` : 'nothing'}</span>
          </div>
          <div key={shown} className={c('nt', 'in3')}>
            {k ? (
              <>
                <span className={s.ap}>
                  <span className={s.mark} />
                </span>
                <span>
                  <span className={s.h}>
                    <span>{NAME}</span>
                    <span>now</span>
                  </span>
                  <b>{PREVIEWS[k][0]}</b>
                  <p>{PREVIEWS[k][1]}</p>
                </span>
              </>
            ) : (
              <>
                <span className={s.ap} style={{ opacity: 0.5 }}>
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <path d="M4 11.5V7a4 4 0 018 0v4.5l1 1.5H3zM6.5 14h3M2 2l12 12" />
                  </svg>
                </span>
                <span>
                  <b>Silent</b>
                  <p>Everything waits in the inbox. Blocked agents will wait for you too.</p>
                </span>
              </>
            )}
          </div>
        </div>
        <div className={s.gl}>Tap me on the shoulder when</div>
        <div className={s.grp}>
          {NOTIFY.map((n) => (
            <label key={n.k} className={s.it}>
              <span className={s.tx}>
                <b>{n.label}</b>
                {n.note && <small>{n.note}</small>}
              </span>
              <input type="checkbox" ref={n.k === 'done' ? doneSw : undefined} className={s.sw} checked={on[n.k]} onChange={(e) => toggle(n.k, e.target.checked)} />
            </label>
          ))}
        </div>
        <div className={s.gl}>On this phone</div>
        <div className={s.grp}>
          <label className={s.it}>
            <span className={s.tx}>
              <b>Answer from the lock screen</b>
            </span>
            <input type="checkbox" className={s.sw} defaultChecked />
          </label>
          <label className={s.it}>
            <span className={s.tx}>
              <b>Face ID to open pull requests</b>
            </span>
            <input type="checkbox" className={s.sw} defaultChecked />
          </label>
          <div className={s.it}>
            <span className={s.tx}>
              <b>Quiet hours</b>
            </span>
            <span className={s.val}>
              22:00 to 07:00
              <Chev />
            </span>
          </div>
          <div className={s.it}>
            <span className={s.tx}>
              <b>Appearance</b>
            </span>
            <div className={s.mseg}>
              <button type="button" aria-pressed={!dark} onClick={() => setTheme(false)}>
                Light
              </button>
              <button type="button" aria-pressed={dark} onClick={() => setTheme(true)}>
                Dark
              </button>
            </div>
          </div>
        </div>
        <button type="button" className={s.out}>
          Sign out of this phone
        </button>
        <div style={{ height: 20 }} />
      </div>
      <Tabs on="settings" badge={badge} onTab={onTab} />
    </Screen>
  )
}
