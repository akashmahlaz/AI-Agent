// The review side panel: the task's changed files, the selected file's diff
// with line numbers and the reviewer's note, the last test run and the way
// on to the pull request.
import { Fragment, useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import * as Ic from '@/components/icons'
import { api } from '@/lib/api'
import { diffLines, splitDiff, type DiffLine } from '@/lib/diff'
import type { Message } from '@/lib/queries'
import { ReviewLink } from './review-link'
import { AgentTag } from './turn'
import { lastSummary, lastTest } from './reply'
import { threadCommentsQuery } from './delta/api'
import { LineThread } from './delta/comments'
import { focusNow } from './delta/use-thread'

export interface Changes {
  repo: boolean
  diff: string
  truncated?: boolean
  untracked: string[]
}

export const changesQuery = (id: string, enabled = true) => ({
  queryKey: ['changes', id] as const,
  queryFn: () => api<Changes>(`/agent/conversations/${id}/changes`),
  enabled,
})

interface FileEntry {
  path: string
  added: number
  removed: number
  /** Untracked: a file the agent created. */
  created?: boolean
  text?: string
}

const SHOWN = 5
const MAX_LINES = 3000

export function ReviewPanel(props: {
  conversationId: string
  open: boolean
  /** A file to select, from a turn's diff card; `n` changes on every ask. */
  focus?: { path?: string; n: number }
  messages: Message[]
  onClose: () => void
  onFiles: () => void
}) {
  const { conversationId: id, open } = props
  const { data, isLoading, error } = useQuery(changesQuery(id, open))
  const files = useMemo<FileEntry[]>(() => {
    if (!data?.repo) return []
    const tracked = splitDiff(data.diff).map((f) => ({ path: f.path, added: f.added, removed: f.removed, text: f.text }))
    return [...tracked, ...data.untracked.map((path) => ({ path, added: 0, removed: 0, created: true }))]
  }, [data])
  const [sel, setSel] = useState<string | null>(null)
  const [all, setAll] = useState(false)
  useEffect(() => {
    if (props.focus?.path) setSel(props.focus.path)
  }, [props.focus])
  const current = files.find((f) => f.path === sel) ?? files[0]
  const summary = useMemo(() => lastSummary(props.messages), [props.messages])
  // The team's own record: the Reviewer's line notes and verdict, the Tester's checks.
  const notesQ = useQuery({
    queryKey: ['review-notes', id],
    queryFn: () => api<{ comments: PanelNote[] }>(`/agent/conversations/${id}/review-comments`).then((r) => r.comments),
    enabled: open,
  })
  const teamQ = useQuery({
    queryKey: ['team', id],
    queryFn: () => api<{ checkRuns: { passed: number; failed: number; status: string }[]; review: { verdict?: string } | null }>(`/agent/conversations/${id}/team`),
    enabled: open,
  })
  const notes = useMemo(() => (notesQ.data ?? []).filter((n) => n.author === 'agent' && n.state !== 'resolved'), [notesQ.data])
  const test = useMemo(() => {
    const runs = teamQ.data?.checkRuns ?? []
    if (!runs.length) return lastTest(props.messages)
    const passed = runs[0]!.passed
    const failed = runs[0]!.failed
    return { ok: runs[0]!.status === 'passed', text: failed ? `${failed} of ${passed + failed} tests failed` : `${passed} tests passed` }
  }, [teamQ.data, props.messages])
  const reviewed = teamQ.data?.review ? teamQ.data.review.verdict === 'approve' : !!summary
  const shown = all || files.length <= SHOWN + 1 ? files : files.slice(0, SHOWN)
  const rest = files.slice(shown.length)

  return (
    <aside className={'panel rv' + (open ? ' open' : '')} aria-label="Review changes" aria-hidden={!open} inert={!open}>
      <div className="ph">
        <b>Review changes</b>
        {files.length > 0 && (
          <span className="mono" style={{ color: 'var(--faint)' }}>
            {files.length} {files.length === 1 ? 'file' : 'files'}
          </span>
        )}
        <button type="button" className="iconbtn" aria-label="Open files and editor" title="Files and editor" onClick={props.onFiles}>
          <Ic.Folder />
        </button>
        <button type="button" className="iconbtn" aria-label="Close review" onClick={props.onClose}>
          <Ic.Close />
        </button>
      </div>
      <div className="pbody">
        {open &&
          (isLoading ? (
            <p className="pnote">Loading changes…</p>
          ) : error ? (
            <p className="pnote">{error.message}</p>
          ) : !data?.repo ? (
            <p className="pnote">This task has no repository, so there is nothing to compare.</p>
          ) : files.length === 0 ? (
            <p className="pnote">No changes yet.</p>
          ) : (
            <>
              <ul className="ftree">
                {shown.map((f) => (
                  <li key={f.path}>
                    <button type="button" className={f === current ? 'on' : undefined} onClick={() => setSel(f.path)}>
                      <span>{f.path}</span>
                      <Counts f={f} />
                    </button>
                  </li>
                ))}
                {rest.length > 0 && (
                  <li>
                    <button type="button" onClick={() => setAll(true)}>
                      <span>+{rest.length} more files</span>
                      <Counts f={{ path: '', added: rest.reduce((s, f) => s + f.added, 0), removed: rest.reduce((s, f) => s + f.removed, 0) }} />
                    </button>
                  </li>
                )}
              </ul>
              {current && (
                <FileDiff
                  key={current.path}
                  conversationId={id}
                  file={current}
                  note={notes.length ? null : current === files[0] ? summary : null}
                  lineNotes={notes.filter((n) => n.path === current.path)}
                />
              )}
              {data.truncated && <p className="pnote">The diff is too long to show in full.</p>}
            </>
          ))}
      </div>
      <div className="pfoot">
        <span className="checks">
          {test ? (
            <>
              {test.ok ? (
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="var(--add)" strokeWidth="2" aria-hidden="true">
                  <path d="M3.5 8.5l3 3 6-7" />
                </svg>
              ) : (
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="var(--del)" strokeWidth="2" aria-hidden="true">
                  <path d="M4 4l8 8M12 4l-8 8" />
                </svg>
              )}
              {test.text}
              {reviewed && ' · reviewed'}
            </>
          ) : (
            'No tests run yet'
          )}
        </span>
        <ReviewLink id={id} className="pr">
          Review and open PR
        </ReviewLink>
      </div>
    </aside>
  )
}

function Counts({ f }: { f: FileEntry }) {
  if (f.created) return <span className="a">new</span>
  return (
    <>
      {f.added > 0 && <span className="a">+{f.added}</span>}
      {f.removed > 0 && <span className="d">−{f.removed}</span>}
    </>
  )
}

interface PanelNote {
  path: string
  line: number
  side: string
  body: string
  agent: string | null
  author: string
  state: string
}

function FileDiff({ conversationId, file, note, lineNotes = [] }: { conversationId: string; file: FileEntry; note: string | null; lineNotes?: PanelNote[] }) {
  // Shared thread: comments that follow their line, and the line being commented on.
  const [openLine, setOpenLine] = useState<number | null>(null)
  const { data: threadComments } = useQuery(threadCommentsQuery(conversationId))
  const commented = useMemo(
    () => new Set((threadComments ?? []).filter((c) => !c.parentId && c.state === 'open' && c.path === file.path && c.place.line).map((c) => c.place.line!)),
    [threadComments, file.path],
  )
  // A new file has no diff: show its contents as added lines.
  const { data, isLoading, error } = useQuery({
    queryKey: ['new-file', conversationId, file.path],
    queryFn: () =>
      api<{ content: string }>(`/agent/conversations/${conversationId}/files/content?path=${encodeURIComponent(file.path)}`),
    enabled: !!file.created,
  })
  const lines = useMemo<DiffLine[]>(() => {
    if (!file.created) return diffLines(file.text ?? '')
    const content = (data?.content ?? '').replace(/\n$/, '')
    return data ? content.split('\n').map((text, i) => ({ kind: 'add', n: i + 1, text })) : []
  }, [file, data])
  // The reviewer's note sits under the first block of changed lines.
  const changed = (l?: DiffLine) => l?.kind === 'add' || l?.kind === 'del'
  const first = lines.findIndex((l, i) => changed(l) && !changed(lines[i + 1]))
  const at = !note ? -1 : first >= 0 ? first : Math.min(lines.length, MAX_LINES) - 1
  return (
    <div className="diff">
      <div className="fn">
        {file.path}
        {file.created && ' · new file'}
      </div>
      {file.created && isLoading && <div className="fn">Loading…</div>}
      {file.created && error && <div className="fn">{error.message}</div>}
      {lines.slice(0, MAX_LINES).map((l, i) => (
        <Fragment key={i}>
          {l.kind === 'hunk' ? (
            i > 0 && (
              <div className="ln hunk">
                <i>⋯</i>
              </div>
            )
          ) : (
            <div className={'ln' + (l.kind === 'add' ? ' add' : l.kind === 'del' ? ' del' : '')}>
              {l.kind === 'del' ? (
                <i>{l.n}</i>
              ) : (
                <i
                  className="dl-ln"
                  role="button"
                  tabIndex={0}
                  title="Comment on this line"
                  onClick={() => {
                    focusNow.current = { path: file.path, line: l.n }
                    setOpenLine(l.n ?? null)
                  }}
                  onKeyDown={(e) => e.key === 'Enter' && setOpenLine(l.n ?? null)}
                >
                  {l.n}
                </i>
              )}
              <b>{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}</b>
              {l.text}
            </div>
          )}
          {i === at && note && (
            <div className="note">
              <AgentTag role="reviewer" />
              <div>
                <b style={{ fontWeight: 500 }}>Reviewer</b> · {note}
              </div>
            </div>
          )}
          {l.kind !== 'hunk' && l.kind !== 'del' && l.n != null && (commented.has(l.n) || openLine === l.n) && (
            <LineThread id={conversationId} path={file.path} line={l.n} open={openLine === l.n} onClose={() => setOpenLine(null)} />
          )}
          {l.kind !== 'hunk' &&
            lineNotes
              .filter((x) => x.line === l.n && (x.side === 'LEFT') === (l.kind === 'del'))
              .map((x, k) => (
                <div key={k} className="note">
                  <AgentTag role="reviewer" />
                  <div>
                    <b style={{ fontWeight: 500 }}>Reviewer</b> · {x.body}
                  </div>
                </div>
              ))}
        </Fragment>
      ))}
      {lines.length > MAX_LINES && <div className="fn">… {lines.length - MAX_LINES} more lines</div>}
    </div>
  )
}
