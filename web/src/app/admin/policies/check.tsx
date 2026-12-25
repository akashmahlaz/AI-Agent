// "Check a request": pick an action and a target, and the answer is traced
// through every layer, one step at a time, then a verdict.
import { useEffect, useRef, useState } from 'react'
import { cx } from '@/app/ui-kit/cx'
import { reducedMotion } from '@/app/ui-kit/cx'
import { ACTS, type Act } from './policies.data'
import type { Verdict } from './policies.logic'
import { ICON, RichText } from './bits'

interface Props {
  who: string
  act: Act
  obj: string
  onAct: (a: Act) => void
  onObj: (o: string) => void
  onRun: () => void
  /** The last run, or null when cleared. `id` changes on every run. */
  run: { v: Verdict; id: number } | null
}

export function Check({ who, act, obj, onAct, onObj, onRun, run }: Props) {
  const [shown, setShown] = useState(0)
  const [verdict, setVerdict] = useState(false)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  useEffect(() => {
    timers.current.forEach(clearTimeout)
    timers.current = []
    setShown(0)
    setVerdict(false)
    if (!run) return
    const gap = reducedMotion() ? 0 : 320
    run.v.S.forEach((_, i) => timers.current.push(setTimeout(() => setShown(i + 1), 80 + i * gap)))
    timers.current.push(setTimeout(() => setVerdict(true), 80 + run.v.S.length * gap))
    return () => timers.current.forEach(clearTimeout)
  }, [run])

  const v = run?.v
  const text = v ? (!v.ok ? v.why : v.cond || v.why) : null
  const ic = { ok: ICON.yes, no: ICON.no, na: ICON.mid }
  return (
    <div className="card check">
      <h3>
        Check a request<small>Traced through every layer</small>
      </h3>
      <div className="ask">
        <b>{who}</b> wants agents to{' '}
        <select aria-label="Action" value={act} onChange={(e) => onAct(e.target.value as Act)}>
          {(Object.keys(ACTS) as Act[]).map((k) => (
            <option value={k} key={k}>
              {ACTS[k].label}
            </option>
          ))}
        </select>{' '}
        <select aria-label="Target" className={act !== 'prov' && act !== 'par' ? 'mono' : ''} value={obj} onChange={(e) => onObj(e.target.value)}>
          {ACTS[act].objs.map((o) => (
            <option value={o} key={o}>
              {o.replace('@', ' in ')}
            </option>
          ))}
        </select>
      </div>
      <button type="button" className="btn" style={{ width: 'max-content' }} onClick={onRun}>
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
          <path d="M4.5 3l8 5-8 5z" />
        </svg>
        Check
      </button>
      <div className="steps">
        {v?.S.map((s, i) => (
          <div className={cx('st', 's-' + s.st, i < shown && 'in')} key={run!.id + '-' + i}>
            <span className="dot">{ic[s.st]}</span>
            <span>
              <b>{s.k}</b>
              <small>
                <RichText r={s.d} />
              </small>
            </span>
          </div>
        ))}
      </div>
      <div className={cx('verdict', verdict && v && 'on', verdict && v && (!v.ok ? 'no' : v.cond ? 'cond' : 'ok'))} role="status" aria-live="polite">
        {verdict && text && (
          <>
            <b>
              <RichText r={text.b} />
            </b>
            {text.s && (
              <span>
                <RichText r={text.s} />
              </span>
            )}
          </>
        )}
      </div>
    </div>
  )
}
