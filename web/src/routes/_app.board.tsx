import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { BoardPage } from '@/app/board/board-page'

// /board: everyone's tasks in the team workspace, moved by the agents.
// ?state=loading|empty|nomatch|error previews the page's other states.
export const Route = createFileRoute('/_app/board')({
  head: () => ({ meta: [{ title: `Board · ${NAME}` }] }),
  component: BoardPage,
})
