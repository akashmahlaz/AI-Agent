// 2 · Home: what needs you first, then the tasks running on their own, with
// the agents on each one as coloured dots and the minutes counting up.
import { Fragment, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { HOME_ROWS } from '../mobile.data'
import { Add, c, Del, Mic, Screen, Tabs, Up, type TabId } from '../parts'
import s from '../mobile.module.css'

export interface HomeHandle {
  upiRow: () => HTMLElement | null
}

export function HomeScreen({ ref, badge, onGo, onTab }: { ref?: Ref<HomeHandle>; badge: number; onGo?: (screen: number) => void; onTab?: (t: TabId) => void }) {
  // Seconds since the page opened: every running task's minutes count up.
  const [t, setT] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setT((x) => x + 1), 1000)
    return () => clearInterval(id)
  }, [])
  const upi = useRef<HTMLButtonElement>(null)
  useImperativeHandle(ref, () => ({ upiRow: () => upi.current }), [])

  return (
    <Screen time="8:42">
      <div className={s.hhead}>
        <span className={s.ws}>
          <span className={s.mark} />
          Kirana Labs<em>Team</em>
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8">
            <path d="M4 6l4 4 4-4" />
          </svg>
        </span>
        <span className={s.av}>A</span>
      </div>
      <div className={s.body}>
        <div className={s.h1}>
          2 things need you.
          <br />
          <span style={{ color: 'var(--faint)' }}>6 are moving on their own.</span>
        </div>
        <div className={s.sub}>Kirana Labs · 9,410 workspace hours left in December</div>
        <div className={s.sect}>Needs you</div>
        <div className={s.need}>
          <div className={s.tx}>
            <b>Upgrade to React 19</b>
            <small>The Coder asked a question · 1m</small>
          </div>
          <button type="button" className={s.go} onClick={() => onGo?.(4)}>
            Answer
          </button>
        </div>
        <div className={c('need', 'rv')}>
          <div className={s.tx}>
            <b>Add refund webhooks</b>
            <small>
              <Add>+312</Add> <Del>−48</Del> · ready for review
            </small>
          </div>
          <button type="button" className={c('go', 'lt')} onClick={() => onGo?.(5)}>
            Review
          </button>
        </div>
        <div className={s.sect}>
          Running <span>6</span>
        </div>
        {HOME_ROWS.map((r) => (
          <button key={r.title} type="button" ref={r.goto === 3 ? upi : undefined} className={s.row} onClick={() => r.goto && onGo?.(r.goto)}>
            <span className={s.spin} style={r.delay ? { animationDelay: r.delay } : undefined} />
            <span>
              <b>{r.title}</b>
              <small>
                {r.repo}
                {r.by && <> · {r.by}</>}
                {r.dots && (
                  <Fragment>
                    {' · '}
                    <span className={s.dots}>
                      {r.dots.map((d, i) => (
                        <i key={i} className={c('b' + d.b, d.on && 'on')} />
                      ))}
                    </span>
                  </Fragment>
                )}
                {r.note && <> {r.note}</>}
              </small>
            </span>
            <span className={s.m}>{Math.floor((r.secs + t) / 60)}m</span>
          </button>
        ))}
      </div>
      <div className={s.composer}>
        <input placeholder="Start a task in kirana-app" aria-label="Start a task" />
        <span className={s.round}>
          <Mic />
        </span>
        <button type="button" className={c('round', 'ink')} aria-label="Start">
          <Up />
        </button>
      </div>
      <Tabs on="tasks" badge={badge} onTab={onTab} />
    </Screen>
  )
}
