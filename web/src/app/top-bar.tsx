// The bar over the thread: the task's title and state, the team with a
// pulse on whoever is working, Review +N −M and Open PR.
import type { ReactNode } from 'react'
import * as Ic from '@/components/icons'
import type { ConversationDetail } from '@/lib/queries'
import { useSidebar } from '@/lib/sidebar'
import { ago } from '@/lib/time'
import { Elapsed } from './elapsed'
import { ReviewLink } from './review-link'
import { TEAM, type Role } from './team'
import type { PrInfo } from './reply'

export interface ChangeCounts {
  added: number
  removed: number
  /** Files the agent created (not in the diff's line counts). */
  created: number
}

export interface TaskBar {
  conversation: ConversationDetail
  busy: boolean
  runStart: number
  pr: PrInfo | null
  /** Who is working now, while the team works. */
  working: Role[] | null
  /** Changes in the task's workspace, when there are any. */
  counts: ChangeCounts | null
  panelOpen: boolean
  /** Review +N −M: opens the review panel. */
  onReview: () => void
  /** With no changes yet, the files panel instead. */
  onFiles: () => void
  onPreload?: () => void
}

export function TopBar({ task, extra }: { task: TaskBar | null; extra?: ReactNode }) {
  const sidebar = useSidebar()
  return (
    <div className="top">
      <button type="button" className="iconbtn menu" aria-label="Open sidebar" onClick={sidebar.show}>
        <Ic.Menu />
      </button>
      <div className="title">
        <b>{task ? task.conversation.title : 'New task'}</b>
        {task && <SubLine task={task} />}
      </div>
      {extra}
      {task && (
        <>
          <div className="team" aria-label="Agents on this task">
            {TEAM.map((a) => (
              <span key={a.role} className={a.tone + (task.working?.includes(a.role) ? ' busy' : '')} title={a.name}>
                {a.letter}
              </span>
            ))}
          </div>
          <ReviewButton task={task} />
          {task.conversation.repo && (
            <ReviewLink id={task.conversation._id} className="pr">
              <Ic.PrIcon />
              Open PR
            </ReviewLink>
          )}
        </>
      )}
    </div>
  )
}

function ReviewButton({ task }: { task: TaskBar }) {
  const { counts } = task
  return (
    <button
      type="button"
      className="review"
      aria-pressed={task.panelOpen}
      aria-label={counts ? 'Review changes' : 'Files'}
      onMouseEnter={task.onPreload}
      onFocus={task.onPreload}
      onClick={counts ? task.onReview : task.onFiles}
    >
      {counts ? (
        <>
          <span className="lbl">Review</span>
          {counts.added + counts.removed === 0 ? (
            <span className="a">{counts.created} new</span>
          ) : (
            <>
              <span className="a">+{counts.added}</span>
              <span className="d">−{counts.removed}</span>
            </>
          )}
        </>
      ) : (
        <>
          <Ic.Folder />
          <span className="lbl">Files</span>
        </>
      )}
    </button>
  )
}

/** "kirana-app · lc/upi-checkout · Working 12m" under the title. */
function SubLine({ task }: { task: TaskBar }) {
  const { conversation: c, busy, runStart, pr, counts } = task
  const branch = c.workBranch || c.branch
  const updated = ago(c.updatedAt)
  const state = busy ? (
    <>
      Working <Elapsed since={runStart} />
    </>
  ) : pr ? (
    pr.number !== undefined ? `Pull request #${pr.number}` : 'Pull request open'
  ) : counts ? (
    'Ready for review'
  ) : updated === 'now' ? (
    'Updated just now'
  ) : (
    `Updated ${/\d$/.test(updated) ? updated : updated + ' ago'}`
  )
  return (
    <small>
      {c.repo && <span title={c.repo}>{c.repo.split('/')[1]}</span>}
      {c.repo && branch && (
        <>
          <span className="sep2">·</span>
          <span className="mono br">{branch}</span>
        </>
      )}
      {c.repo && <span>·</span>}
      <span className="live">{state}</span>
    </small>
  )
}
