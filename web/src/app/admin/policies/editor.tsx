// The popover that edits one rule: checkboxes for a list, a stepper for a
// number, radios for a choice. It sits under its word (or above it when
// there's no room), follows the page as it scrolls, and lives in the body
// layer because it is position: fixed.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { KitLayer } from '@/app/ui-kit/layer'
import { cx } from '@/app/ui-kit/cx'
import { useAdminScroller } from '../shell'
import { DOMAINS, R, type Policy, type Val } from './policies.data'
import { cap, isSet, own, scopeVal } from './policies.logic'
import type { EdTarget } from './rules'

interface Props {
  target: EdTarget
  scope: string
  pol: Policy
  /** The page root, to find the word the popover belongs to. */
  root: HTMLElement | null
  onSet: (v: Val) => void
  onReset: () => void
  onClose: (refocus: boolean) => void
}

export function Editor({ target, scope, pol, root, onSet, onReset, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const scroller = useAdminScroller()
  const r = R[target.rule]
  const ws = scope === 'Workspace'
  const v = scopeVal(pol, scope, r.id, target.repo)
  const [err, setErr] = useState('')
  const [num, setNum] = useState(String(v ?? ''))
  const [add, setAdd] = useState('')
  const addRef = useRef<HTMLInputElement>(null)

  const anchor = () => root?.querySelector<HTMLElement>(`.tk[data-r="${r.id}"]${target.repo ? `[data-repo="${target.repo}"]` : ':not([data-repo])'}`) ?? null

  // Place it under the word, or above when it would run off the window.
  const place = () => {
    const a = anchor()
    const el = ref.current
    if (!a || !el) return
    const b = a.getBoundingClientRect()
    const w = Math.min(300, innerWidth - 24)
    el.style.width = w + 'px'
    const x = Math.min(Math.max(12, b.left), innerWidth - w - 12)
    let y = b.bottom + 6
    const h = el.offsetHeight
    if (y + h > innerHeight - 12) y = Math.max(12, b.top - h - 6)
    el.style.left = x + 'px'
    el.style.top = y + 'px'
  }
  useLayoutEffect(place)
  useEffect(() => {
    const on = () => place()
    scroller?.addEventListener('scroll', on)
    addEventListener('resize', on)
    return () => {
      scroller?.removeEventListener('scroll', on)
      removeEventListener('resize', on)
    }
  })
  // Focus the first control when it opens, and reset the fields for a new word.
  useEffect(() => {
    setErr('')
    setNum(String(scopeVal(pol, scope, r.id, target.repo) ?? ''))
    setAdd('')
    const t = requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>('input:not([disabled]),button')?.focus({ preventScroll: true }))
    return () => cancelAnimationFrame(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target.rule, target.repo])

  const ceilingErr = (n: number) => (!ws && n > (pol.WS[r.id] as number) ? `${scope} can't go above the workspace's ${pol.WS[r.id]}. Raise the workspace first.` : '')
  const applyNum = (raw = num) => {
    const n = +raw
    if (!Number.isFinite(n) || n < r.min!) return setErr(`At least ${r.min} ${r.unit}.`), false
    if (n > r.max!) return setErr(`At most ${r.max} ${r.unit}.`), false
    if (r.step && n % r.step) return setErr(`Use steps of ${r.step} minutes.`), false
    const c = ceilingErr(n)
    if (c) return setErr(c), false
    if (n !== v) onSet(n)
    setErr('')
    return true
  }
  const addPattern = () => {
    const s = add.trim()
    if (!s) return setErr(r.id === 'protected' ? 'Type a branch name or pattern.' : 'Type a host name.')
    if (r.id === 'protected' && !/^[A-Za-z0-9._\-/]+\*?$/.test(s)) return setErr('Use letters, numbers, - _ . / and an optional * at the end.')
    if (r.id === 'protected' && s.startsWith('lc/')) return setErr('Agents work on lc/ branches, so those can\u2019t be protected.')
    if (r.id === 'network' && !/^(?=.{4,253}$)([a-z0-9-]+\.)+[a-z]{2,}$/i.test(s)) return setErr('Enter a host name like registry.example.com, without https://.')
    const cur = (v as string[]) ?? []
    if (cur.includes(s)) return setErr('Already on the list.')
    onSet([...cur, s])
    setAdd('')
    setErr('')
    addRef.current?.focus()
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      onClose(true)
    }
  }

  let body
  if (isSet(r)) {
    const vals = (v as string[]) ?? []
    let uni = r.uni ?? []
    if (r.id === 'protected') uni = [...new Set([...(pol.WS.protected as string[]), ...vals, 'main', 'release/*', 'hotfix/*', 'production'])]
    if (r.id === 'network') uni = [...new Set([...DOMAINS, ...(pol.WS.network as string[]), ...vals])]
    const toggle = (x: string, on: boolean) => {
      const next = uni.filter((u) => (u === x ? on : vals.includes(u)))
      if (r.id === 'repos' && !next.length) return setErr('Keep at least one repository, or the group can\u2019t start tasks.')
      if (r.id === 'providers' && !next.length) return setErr('Keep at least one provider, or agents can\u2019t think.')
      onSet(next)
      setErr('')
    }
    body = (
      <>
        {uni.map((x) => {
          let dis = false
          let note = ''
          if (!ws && r.combine === 'and' && !(pol.WS[r.id] as string[]).includes(x)) [dis, note] = [true, 'Not in workspace']
          if (!ws && r.id === 'repos' && !(pol.WS.repos as string[]).includes(x)) [dis, note] = [true, 'Not connected']
          if (!ws && r.id === 'protected' && (pol.WS.protected as string[]).includes(x)) [dis, note] = [true, 'Workspace']
          return (
            <label className={cx('copt', dis && 'dis')} key={x}>
              <input type="checkbox" value={x} checked={vals.includes(x)} disabled={dis} onChange={(e) => toggle(x, e.target.checked)} />
              <span className={r.mono ? 'mono' : ''}>{x}</span>
              {note && <small>{note}</small>}
            </label>
          )
        })}
        {(r.id === 'protected' || (r.id === 'network' && ws)) && (
          <div className="addrow">
            <input
              ref={addRef}
              className="inp mono"
              placeholder={r.id === 'protected' ? 'staging or release/*' : 'registry.example.com'}
              aria-label="Add"
              value={add}
              onChange={(e) => setAdd(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  addPattern()
                }
              }}
            />
            <button type="button" className="btn sm" onClick={addPattern}>
              Add
            </button>
          </div>
        )}
        <div className="ederr">{err}</div>
      </>
    )
  } else if (r.type === 'num') {
    const stepBy = (d: number) => {
      const next = String(+num + d * (r.step || 1))
      setNum(next)
      applyNum(next)
    }
    body = (
      <>
        <div className="stepper">
          <button type="button" aria-label="Less" onClick={() => stepBy(-1)}>
            −
          </button>
          <input
            className="inp"
            type="number"
            value={num}
            min={r.min}
            max={r.max}
            step={r.step || 1}
            aria-label={r.name}
            onChange={(e) => {
              setNum(e.target.value)
              setErr(ceilingErr(+e.target.value))
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                if (applyNum()) onClose(false)
              }
            }}
          />
          <button type="button" aria-label="More" onClick={() => stepBy(1)}>
            +
          </button>
          <span>{r.unit}</span>
        </div>
        <div className="ederr">{err}</div>
      </>
    )
  } else {
    const opts = r.type === 'review' && !ws ? r.order!.filter((o) => o !== 'none') : r.order!
    body = opts.map((o) => {
      const looser = !ws && r.type === 'choice' && r.order!.indexOf(o) > r.order!.indexOf(pol.WS[r.id] as string)
      return (
        <label className={cx('copt', looser && 'dis')} key={o}>
          <input type="radio" name="edc" value={o} checked={o === v} disabled={looser} onChange={() => onSet(o)} />
          <span>{cap(r.labels![o]!)}</span>
          {looser ? <small>Looser than workspace</small> : o === 'none' ? <small>Not advised</small> : null}
        </label>
      )
    })
  }

  const canReset = !ws && own(pol, scope, r.id)
  const foot = !ws && r.type === 'num' ? `Workspace allows ${pol.WS[r.id]} ${r.unit}` : !ws ? 'Can only narrow the workspace' : 'Ceiling for every group'
  return (
    <KitLayer>
      <div
        ref={ref}
        className="pop open pol-ed"
        role="dialog"
        aria-label="Edit rule"
        onKeyDown={onKey}
      >
        <div className="eh">
          {r.name}
          <small>{target.repo ? <span className="mono">{target.repo}</span> : ws ? 'Whole workspace' : scope}</small>
        </div>
        {body}
        <div className="edfoot">
          <small>{foot}</small>
          <span className="sp" />
          {canReset && (
            <button type="button" className="btn sm ghost" onClick={onReset}>
              Reset
            </button>
          )}
          <button
            type="button"
            className="btn sm pri"
            onClick={() => {
              if (r.type === 'num' && !applyNum()) return
              onClose(true)
            }}
          >
            Done
          </button>
        </div>
      </div>
    </KitLayer>
  )
}
