// The bar over the thread: the task's title and state, Review +N −M and the one
// button that takes the work out (GitHub, or the code itself).
import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import * as Ic from '@/components/icons'
import { taskBranch, type ConversationDetail } from '@/lib/queries'
import { useSidebar } from '@/lib/sidebar'
import { ago } from '@/lib/time'
import { Elapsed } from './elapsed'
import type { PrInfo } from './reply'
import { Publish } from './hosts/publish'
import { useWorkspaceId } from './org/workspace'
import { previewQuery } from './preview/data'
import { projectsQuery } from './projects/data'
import { SaveCode } from './save-code'
import { Ship } from './ship'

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
  /** Changes in the task's workspace, when there are any. */
  counts: ChangeCounts | null
  panelOpen: boolean
  /** The running app beside the chat. */
  previewOpen: boolean
  onPreview: () => void
  /** Review +N −M: opens the review panel. */
  onReview: () => void
  /** With no changes yet, the files panel instead. */
  onFiles: () => void
  onPreload?: () => void
  /** Sends the agent a message, from a button that offers a fix. */
  onAsk: (prompt: string) => void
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
          <PreviewButton task={task} />
          <ReviewButton task={task} />
          {!task.conversation.repo && <SaveCode id={task.conversation._id} title={task.conversation.title} busy={task.busy} />}
          {task.conversation.repo && <Ship id={task.conversation._id} title={task.conversation.title} busy={task.busy} changed={!!task.counts} onAsk={task.onAsk} />}
          <Publish id={task.conversation._id} busy={task.busy} onAsk={task.onAsk} />
        </>
      )}
    </div>
  )
}

/** Shown once the task has an app to run. */
function PreviewButton({ task }: { task: TaskBar }) {
  const { data } = useQuery(previewQuery(task.conversation._id))
  if (!task.previewOpen && !data?.found) return null
  return (
    <button type="button" className="review" aria-pressed={task.previewOpen} aria-label="Preview" title="See the app running" onClick={task.onPreview}>
      <Ic.Globe />
      <span className="lbl">Preview</span>
    </button>
  )
}

function ReviewButton({ task }: { task: TaskBar }) {
  const { counts } = task
  return (
    <button
      type="button"
      className={counts ? 'review' : 'review spare'}
      title={counts ? undefined : 'Files'}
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
  const branch = taskBranch(c)
  const ws = useWorkspaceId() ?? ''
  // Asked again when a run ends: the task may have become a project.
  const { data: projects } = useQuery({ ...projectsQuery(ws), queryKey: [...projectsQuery(ws).queryKey, busy], enabled: !!ws, staleTime: 60_000 })
  const project = projects?.find((p) => (c.repo ? p.repo === c.repo.toLowerCase() : p.task === c._id))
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
      {project ? (
        <Link to="/projects/$id" params={{ id: project.id }} title="Open the project">
          {project.name}
        </Link>
      ) : (
        c.repo && <span title={c.repo}>{c.repo.split('/')[1]}</span>
      )}
      {c.repo && branch && (
        <>
          <span className="sep2">·</span>
          <span className="mono br">{branch}</span>
        </>
      )}
      {(c.repo || project) && <span>·</span>}
      <span className="live">{state}</span>
    </small>
  )
}
