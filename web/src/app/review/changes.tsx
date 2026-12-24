// The Changes section: the diff toolbar and one card per file, with line
// numbers, syntax colours, notes pinned to lines and the comment box.
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { NAME } from '@/lib/brand'
import { Chevron, PlusIc } from './icons'
import { nameOf, splitRows, type DiffFile, type Line, type Note } from './model'
import { AGENTS } from './review.data'
import s from './review.module.css'
import type { ReviewModel } from './source'
import { highlight, inline } from './text'
import type { ReviewState } from './use-review'

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

export function ChangesSection({ model, st, narrow }: { model: ReviewModel; st: ReviewState; narrow: boolean }) {
  const count = st.files.length
  const byLine = useMemo(() => {
    const m = new Map<string, Note[]>()
    for (const n of st.notes) m.set(n.lineId, [...(m.get(n.lineId) ?? []), n])
    return m
  }, [st.notes])
  const heading = model.sample ? 'Nine files, read line by line' : count === 0 ? 'No changed files yet' : `${count === 1 ? 'One file' : `${count} files`}, read line by line`
  return (
    <section id="changes" aria-labelledby="h-changes">
      <div className={s.kicker}>Changes</div>
      <h2 className={s.sh} id="h-changes">
        {heading}
      </h2>
      <p className={s.sub}>
        Leave a comment for the pull request, or ask the agents to change a line before it leaves the workspace. They push a new commit to this
        branch and run the checks again.
      </p>
      <div className={s.dtool} style={{ marginTop: 18 }}>
        <div className={s.seg} role="group" aria-label="Diff layout">
          <button type="button" aria-pressed={st.mode === 'unified'} onClick={() => st.setMode('unified')}>
            Unified
          </button>
          <button
            type="button"
            aria-pressed={st.mode === 'split'}
            disabled={narrow}
            title={narrow ? 'Split view needs a wider window' : ''}
            onClick={() => st.setMode('split')}
          >
            Split
          </button>
        </div>
        <span className={s.hint}>
          Click a line number or <b style={{ color: 'var(--blue)' }}>+</b> to comment
        </span>
        <span className={s.hint2}>Tap a line number</span>
        <span className={s.sp} />
        <button type="button" className={s.txtbtn} onClick={st.collapseAll}>
          {st.anyOpen ? 'Collapse all' : 'Expand all'}
        </button>
      </div>
      <div className={s.files}>
        {st.files.map((f, i) => (
          <FileCard
            key={f.path}
            index={i}
            file={f}
            mode={st.mode}
            shut={st.shut.has(f.path)}
            seen={st.seen.has(f.path)}
            byLine={byLine}
            composing={st.composing}
            st={st}
          />
        ))}
      </div>
      {model.filesNote && (
        <p className={s.sub} style={{ marginTop: 14 }}>
          {model.filesNote}
        </p>
      )}
    </section>
  )
}

interface CardProps {
  index: number
  file: DiffFile
  mode: ReviewState['mode']
  shut: boolean
  seen: boolean
  byLine: Map<string, Note[]>
  composing: string | null
  st: ReviewState
}

function FileCard({ index, file: f, mode, shut, seen, byLine, composing, st }: CardProps) {
  const dir = f.path.slice(0, f.path.lastIndexOf('/') + 1)
  const total = f.add + f.del
  const a = total ? Math.round((5 * f.add) / total) : 5
  const rowsProps = { byLine, composing, st }
  return (
    <article className={cx(s.fcard, shut && s.shut)} id={`f-${index}`} data-file={f.path}>
      <div className={s.fhead}>
        <button type="button" className={s.tog} aria-label={`Show or hide ${f.path}`} aria-expanded={!shut} onClick={() => st.toggleShut(f.path)}>
          <Chevron />
        </button>
        <span className={s.path}>
          {dir}
          <b>{nameOf(f.path)}</b>
        </span>
        {f.isNew && <span className={s.badge}>New</span>}
        <span className={s.a}>+{f.add}</span>
        <span className={s.d}>{f.del ? '−' + f.del : ''}</span>
        <span className={s.bars} aria-hidden>
          {Array.from({ length: 5 }, (_, i) => (
            <i key={i} className={i < a ? s.ba : s.bd} />
          ))}
        </span>
        <label className={s.viewed}>
          <input type="checkbox" checked={seen} onChange={(e) => st.setViewed(f.path, e.target.checked)} />
          Viewed
        </label>
      </div>
      {!shut && (
        <div className={s.fbody}>
          <div className={cx(s.rows, mode === 'split' && s.split)}>
            {mode === 'split' ? <SplitRows file={f} {...rowsProps} /> : <UnifiedRows file={f} {...rowsProps} />}
          </div>
        </div>
      )}
    </article>
  )
}

interface RowsProps {
  file: DiffFile
  byLine: Map<string, Note[]>
  composing: string | null
  st: ReviewState
}

const lineCls = (l: Line) => cx(l.touched && s.touched, l.flash && s.typing, l.gone && s.gone)
const code = (c: string) => (c ? highlight(c) : ' ')

function AddButton({ line, st }: { line: Line; st: ReviewState }) {
  return (
    <button type="button" className={s.addc} aria-label="Comment on this line" onClick={() => st.setComposing(line.id)}>
      <PlusIc />
    </button>
  )
}

function UnifiedRows({ file, byLine, composing, st }: RowsProps) {
  return (
    <>
      {file.hunks.map((h, hi) => (
        <Fragment key={hi}>
          <div className={s.hk}>{h.head}</div>
          {h.lines.map((l) => (
            <Fragment key={l.id}>
              <div className={cx(s.r, l.t === '+' && s.add, l.t === '-' && s.del, lineCls(l))} data-id={l.id}>
                <span className={s.no} onClick={() => st.setComposing(l.id)}>
                  {l.o ?? ''}
                </span>
                <span className={s.no} onClick={() => st.setComposing(l.id)}>
                  {l.n ?? ''}
                </span>
                <span className={s.sg}>{l.t === ' ' ? '' : l.t === '-' ? '−' : '+'}</span>
                <span className={s.cd}>{code(l.c)}</span>
                <AddButton line={l} st={st} />
              </div>
              <Notes lineId={l.id} notes={byLine.get(l.id)} composing={composing === l.id} st={st} />
            </Fragment>
          ))}
        </Fragment>
      ))}
    </>
  )
}

function SplitRows({ file, byLine, composing, st }: RowsProps) {
  return (
    <>
      {file.hunks.map((h, hi) => (
        <Fragment key={hi}>
          <div className={s.hk}>{h.head}</div>
          {splitRows(h).map(([a, b]) => {
            const ctx = a !== null && a === b
            const target = (b ?? a)!
            const side = (l: Line | null, which: 'l' | 'r') => {
              if (!l)
                return (
                  <>
                    <span className={cx(s.no, s['x-nil'])} />
                    <span className={cx(s.sg, s['x-nil'])} />
                    <span className={cx(s.cd, which === 'l' ? s.cl : s.cr, s['x-nil'])} />
                  </>
                )
              const x = ctx ? undefined : which === 'l' ? s['x-del'] : s['x-add']
              return (
                <>
                  <span className={cx(s.no, x)} onClick={() => st.setComposing(l.id)}>
                    {which === 'l' ? l.o : l.n}
                  </span>
                  <span className={cx(s.sg, x)}>{ctx ? '' : which === 'l' ? '−' : '+'}</span>
                  <span className={cx(s.cd, which === 'l' ? s.cl : s.cr, x)}>{code(l.c)}</span>
                </>
              )
            }
            const own = [a, b].filter((x, k): x is Line => x !== null && !(k === 1 && ctx))
            return (
              <Fragment key={target.id}>
                <div className={cx(s.s, lineCls(target))} data-id={target.id}>
                  {side(a, 'l')}
                  {side(b, 'r')}
                  <AddButton line={target} st={st} />
                </div>
                {own.map((x) => (
                  <Notes key={x.id} lineId={x.id} notes={byLine.get(x.id)} composing={composing === x.id} st={st} />
                ))}
              </Fragment>
            )
          })}
        </Fragment>
      ))}
    </>
  )
}

const PILL: Partial<Record<Note['state'], [string, string | undefined]>> = {
  open: ['Open', 'open'],
  resolved: ['Resolved', 'ok'],
  pending: ['Posts on the pull request', undefined],
  fixed: ['Fixed', 'ok'],
  replied: ['Agent replied', 'ok'],
}

function Notes({ lineId, notes = [], composing, st }: { lineId: string; notes?: Note[]; composing: boolean; st: ReviewState }) {
  if (!notes.length && !composing) return null
  return (
    <div className={s.nwrap}>
      {notes.map((n) => {
        const pill = PILL[n.state]
        return (
          <div key={n.id} className={cx(s.note, n.state === 'resolved' && s.resolved)} data-note-key={n.key}>
            {n.msgs.map((m, j) => {
              const who = AGENTS[m.who]
              return (
                <div key={j} className={cx(s.msg, j > 0 && s.rest)}>
                  <span className={cx(s.tag, s[who.cls])}>{m.who === 'G' ? NAME.slice(0, 1).toUpperCase() : m.who}</span>
                  <div>
                    <div className={s.hd}>
                      <b>{who.name}</b>
                      <small>{m.time ?? 'just now'}</small>
                      {j === 0 && pill && <span className={cx(s.pillst, pill[1] && s[pill[1]])}>{pill[0]}</span>}
                    </div>
                    {m.working ? <span className={s.shimmer}>{m.working}</span> : <p>{inline(m.text ?? '')}</p>}
                  </div>
                </div>
              )
            })}
            {n.actions && n.state === 'open' && (
              <div className={s.nact}>
                {n.actions.map((a) => (
                  <button
                    key={a.act}
                    type="button"
                    className={a.primary ? s.pri : undefined}
                    onClick={() => (a.act === 'askfix' ? void st.fixUpi() : st.setNoteState(n.id, 'resolved'))}
                  >
                    {a.label}
                  </button>
                ))}
              </div>
            )}
            {n.state === 'resolved' && (
              <div className={s.nact}>
                <button type="button" onClick={() => st.setNoteState(n.id, 'open')}>
                  Reopen
                </button>
              </div>
            )}
          </div>
        )
      })}
      {composing && <Composer lineId={lineId} st={st} />}
    </div>
  )
}

function Composer({ lineId, st }: { lineId: string; st: ReviewState }) {
  const [text, setText] = useState('')
  const [err, setErr] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => box.current?.focus(), [])
  const send = (act: 'comment' | 'ask') => {
    const v = text.trim()
    if (!v) {
      setErr(true)
      box.current?.focus()
      return
    }
    if (act === 'comment') st.comment(lineId, v)
    else st.ask(lineId, v)
  }
  return (
    <div className={s.compose}>
      <textarea
        ref={box}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Leave a comment, or describe the change you want"
        aria-label="Your comment"
      />
      <div className={s.cr}>
        <small className={err ? s.err : undefined}>{err ? 'Write something first.' : 'Comments post on the pull request. Asks go to the agents now.'}</small>
        <button type="button" className={s.cancel} onClick={() => st.setComposing(null)}>
          Cancel
        </button>
        <button type="button" className={s.cmt} onClick={() => send('comment')}>
          Comment
        </button>
        <button type="button" className={s.ask} onClick={() => send('ask')}>
          Ask agents to change
        </button>
      </div>
    </div>
  )
}
