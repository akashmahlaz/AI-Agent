// The review screen: top bar, the contents rail with the file tree, and
// the four sections (summary, checks, changes, pull request).
import { Link } from '@tanstack/react-router'
import { Fragment, useEffect, useRef, useState, type MouseEvent } from 'react'
import { useSidebar } from '@/lib/sidebar'
import { ChangesSection } from './changes'
import { Back, Check, FileIc, Folder, ListIc, Menu, PullIc, SummaryIc } from './icons'
import { dirOf, lineById, nameOf } from './model'
import { PullRequest, type Opened, type PrRequest } from './pull-request'
import { TEAM } from './review.data'
import s from './review.module.css'
import type { ReviewModel } from './source'
import { Checks, Summary } from './summary'
import { reducedMotion, useToast } from './toast'
import { useReview, type LiveAgent, type ReviewState } from './use-review'

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')
const SECTIONS = ['summary', 'checks', 'changes', 'open'] as const
type Section = (typeof SECTIONS)[number]

export function ReviewPage({
  model,
  live,
  sendPr,
}: {
  model: ReviewModel
  live?: LiveAgent
  sendPr?: (req: PrRequest, onText: (t: string) => void) => Promise<string>
}) {
  const [toastNode, toast] = useToast(s.toast!, s.on!)
  const st = useReview(model, toast, live)
  const sidebar = useSidebar()
  const root = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const [sheet, setSheet] = useState(false)
  const [current, setCurrent] = useState<Section>('summary')
  const [narrow, setNarrow] = useState(false)
  const [base, setBase] = useState(model.defaultBase)
  const [opened, setOpened] = useState<Opened | null>(
    model.opened ? { ...model.opened, base: model.defaultBase, draft: false, reviewers: [], notes: 'Opened earlier in this task' } : null,
  )
  const [focusTitle, setFocusTitle] = useState(0)

  // Split view needs room: under 760px the page falls back to unified.
  const { setMode } = st
  useEffect(() => {
    const el = root.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      const n = el.clientWidth < 760
      setNarrow(n)
      if (n) setMode('unified')
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [setMode])

  // The contents rail follows the scroll.
  useEffect(() => {
    const el = body.current
    if (!el) return
    const onScroll = () => {
      const top = el.getBoundingClientRect().top + 120
      let cur: Section = 'summary'
      for (const id of SECTIONS) {
        const sec = el.querySelector(`#${id}`)
        if (sec && sec.getBoundingClientRect().top < top) cur = id
      }
      setCurrent(cur)
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setSheet(false)
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])

  const go = (e: MouseEvent<HTMLAnchorElement>, id: string) => {
    e.preventDefault()
    setSheet(false)
    body.current?.querySelector(`#${CSS.escape(id)}`)?.scrollIntoView({ block: 'start' })
  }

  const jump = (lineId: string) => {
    const hit = lineById(st.files, lineId)
    if (hit) st.openFile(hit.file.path)
    requestAnimationFrame(() => {
      const el = body.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(lineId)}"]`)
      if (!el) return
      el.scrollIntoView({ block: 'center' })
      if (!reducedMotion()) el.animate([{ boxShadow: 'inset 0 0 0 2px #3b6cff' }, { boxShadow: 'inset 0 0 0 2px transparent' }], { duration: 1600 })
    })
  }

  const openTop = () => {
    body.current?.querySelector('#open')?.scrollIntoView()
    if (opened) return
    setTimeout(() => setFocusTitle((n) => n + 1), reducedMotion() ? 0 : 500)
  }

  const repoShort = model.repo?.split('/')[1] ?? 'No repository'
  return (
    <div className={s.root} ref={root}>
      <div className={s.top}>
        <button type="button" className={cx(s.iconbtn, s.menu)} aria-label="Open sidebar" onClick={sidebar.show}>
          <Menu />
        </button>
        {model.sample ? (
          <Link className={s.iconbtn} to="/chat" aria-label="Back to the task">
            <Back />
          </Link>
        ) : (
          <Link className={s.iconbtn} to="/chat/$id" params={{ id: model.id }} aria-label="Back to the task">
            <Back />
          </Link>
        )}
        <div className={s.title}>
          <b>Review changes</b>
          <small>
            <span>{repoShort}</span>
            <span className={s.br}>·</span>
            <span className={cx('mono', s.br)} style={{ fontSize: 11.5 }}>
              {model.branch} → <span>{base}</span>
            </span>
          </small>
        </div>
        <div className={s.team} aria-label="Agents on this task">
          {TEAM.map((w, i) => (
            <span key={w} className={s[`p${i + 1}`]} title={['Planner', 'Coder', 'Tester', 'Reviewer'][i]}>
              {w}
            </span>
          ))}
        </div>
        <button type="button" className={cx(s.ghostbtn, s.tocbtn)} aria-expanded={sheet} aria-controls="toc" onClick={() => setSheet((o) => !o)}>
          <ListIc />
          Files
        </button>
        <button type="button" className={cx(s.pr, opened && s.opened)} onClick={openTop}>
          <PullIc arrow={!opened} />
          <span className={s.lbl}>{opened ? `PR #${opened.number}` : 'Open pull request'}</span>
        </button>
      </div>

      <div className={cx(s.scrim, sheet && s.on)} onClick={() => setSheet(false)} />
      <div className={s.rbody} ref={body}>
        <div className={s.grid}>
          <Toc st={st} model={model} current={current} open={sheet} go={go} />
          <div className={s.col}>
            <Summary model={model} st={st} onJump={jump} />
            <Checks model={model} st={st} />
            <ChangesSection model={model} st={st} narrow={narrow} />
            <PullRequest
              model={model}
              st={st}
              base={base}
              setBase={setBase}
              opened={opened}
              setOpened={setOpened}
              toast={toast}
              focusTitle={focusTitle}
              send={sendPr}
            />
          </div>
        </div>
      </div>
      {toastNode}
    </div>
  )
}

function Toc({
  st,
  model,
  current,
  open,
  go,
}: {
  st: ReviewState
  model: ReviewModel
  current: Section
  open: boolean
  go: (e: MouseEvent<HTMLAnchorElement>, id: string) => void
}) {
  const seen = st.files.filter((f) => st.seen.has(f.path)).length
  const openIn = (path: string) => {
    const f = st.files.find((x) => x.path === path)
    if (!f) return 0
    const ids = new Set(f.hunks.flatMap((h) => h.lines.map((l) => l.id)))
    return st.notes.filter((n) => ids.has(n.lineId) && (n.state === 'open' || n.state === 'pending')).length
  }
  let dir: string | null = null
  const link = (id: Section) => ({ href: `#${id}`, className: current === id ? s.on : undefined, onClick: (e: MouseEvent<HTMLAnchorElement>) => go(e, id) })
  return (
    <nav className={cx(s.toc, open && s.open)} id="toc" aria-label="On this page">
      <a {...link('summary')}>
        <SummaryIc />
        Summary
      </a>
      <a {...link('checks')}>
        <Check />
        Checks<span className={s.n}>{st.tests ?? model.checks.length}</span>
      </a>
      <a {...link('changes')}>
        <FileIc />
        Changes<span className={s.n}>{st.files.length} files</span>
      </a>
      <div>
        {st.files.map((f, i) => {
          const d = dirOf(f.path)
          const head = d !== dir
          dir = d
          const c = openIn(f.path)
          return (
            <Fragment key={f.path}>
              {head && (
                <div className={s.dir}>
                  <Folder />
                  {d}
                </div>
              )}
              <a className={cx(s.tfile, st.seen.has(f.path) && s.seen)} href={`#f-${i}`} onClick={(e) => go(e, `f-${i}`)}>
                <span className={s.v} aria-hidden />
                <span className={s.fnm}>{nameOf(f.path)}</span>
                {c > 0 && (
                  <span className={s.cn} title={`${c} open`}>
                    {c}
                  </span>
                )}
                <span className={s.a}>+{f.add}</span>
                {f.del > 0 && <span className={s.d}>−{f.del}</span>}
              </a>
            </Fragment>
          )
        })}
      </div>
      <div className={s.progress}>
        Viewed {seen} of {st.files.length}
        <i>
          <b style={{ width: `${st.files.length ? (100 * seen) / st.files.length : 0}%` }} />
        </i>
      </div>
      <a {...link('open')} style={{ marginTop: 10 }}>
        <PullIc arrow={false} />
        Pull request
      </a>
    </nav>
  )
}
