// One result row of the palette, as the design draws each kind.
import type { ReactNode } from 'react'
import { Check } from '@/app/board/team-base'
import { cx } from '@/app/ui-kit/cx'
import { I } from './icons'
import { ST } from './palette.data'
import { branchFor, marks, type Row } from './search'

/** Text with the searched words in <mark>. */
export function Hl({ text, words }: { text: string; words: string[] }) {
  return (
    <>
      {marks(text, words).map((p, i) => (p.m ? <mark key={i}>{p.t}</mark> : p.t))}
    </>
  )
}

const Go = () => <span className="go">↵</span>

type Props = {
  r: Row
  i: number
  on: boolean
  words: string[]
  onHover: (i: number) => void
  onPick: () => void
  selRef?: (el: HTMLDivElement | null) => void
}

export function ResultRow({ r, i, on, words, onHover, onPick, selRef }: Props) {
  let icon: ReactNode
  let title: ReactNode
  let sub: ReactNode
  let end: ReactNode = <Go />
  let cls = 'krow'
  let iconCls = 'ri'
  let mono = false
  if (r.type === 'new') {
    cls += ' new'
    const t = r.text ? `“${r.text}”` : `Describe the task for ${r.repo}…`
    icon = I.plus
    title = r.forced ? (r.text ? 'Start: ' + t : t) : 'Start a task: ' + t
    sub = `${r.repo} · ${r.forced ? 'new branch ' + branchFor(r.text || '') : 'guessed ' + r.why}`
    end = <span className="kbd">⌘↵</span>
  } else if (r.type === 'task') {
    icon = I[ST[r.s][2]]
    title = <Hl text={r.title} words={words} />
    sub = <Hl text={r.sub} words={words} />
    end = (
      <>
        {r.pr && r.s !== 'done' ? (
          <span className="tag ok" style={{ height: 20 }}>
            #{r.pr}
          </span>
        ) : null}
        {r.when}
        <Go />
      </>
    )
  } else if (r.type === 'repo') {
    icon = I.repo
    mono = true
    title = <Hl text={r.title} words={words} />
    sub = <Hl text={r.sub} words={words} />
    end = (
      <>
        {r.open} open
        <Go />
      </>
    )
  } else if (r.type === 'person') {
    iconCls = 'ri av ' + r.g
    icon = r.i
    title = <Hl text={r.title} words={words} />
    sub = <Hl text={r.sub} words={words} />
  } else if (r.type === 'setting') {
    icon = r.sub.includes('Security') ? I.shield : I.set
    title = <Hl text={r.title} words={words} />
    sub = r.sub
  } else if (r.type === 'wsrow') {
    return (
      <div className={cls} role="option" id={'kpo' + i} aria-selected={on} ref={on ? selRef : undefined} onMouseMove={() => onHover(i)} onClick={onPick}>
        <span className={cx('wsm', r.ws === 'team' ? 'k' : 'p')} style={{ width: 26, height: 26 }}>
          {r.title[0]}
        </span>
        <span className="rt">
          <b>{r.title}</b>
          <small>{r.sub}</small>
        </span>
        <span className="re">{r.cur ? <Check s={14} /> : <Go />}</span>
      </div>
    )
  } else {
    if (r.danger) cls += ' danger'
    icon = I[r.ic ?? 'cmd']
    title = <Hl text={r.title} words={words} />
    sub = r.sub
    end = (
      <>
        {r.key && <span className="kbd">{r.key}</span>}
        <Go />
      </>
    )
  }
  return (
    <div className={cls} role="option" id={'kpo' + i} aria-selected={on} ref={on ? selRef : undefined} onMouseMove={() => onHover(i)} onClick={onPick}>
      <span className={iconCls}>{icon}</span>
      <span className="rt">
        {mono ? (
          <b className="mono" style={{ fontSize: 13.5 }}>
            {title}
          </b>
        ) : (
          <b>{title}</b>
        )}
        <small>{sub}</small>
      </span>
      <span className="re">{end}</span>
    </div>
  )
}
