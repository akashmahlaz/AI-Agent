// One agent's turn in the thread: the "who" line with the agent's colored
// tag, then its blocks in order.
import { memo } from 'react'
import { Markdown } from '@/components/markdown'
import type { AgentRef, Block } from '@/lib/stream'
import { AGENT, type Role } from './team'
import { ConfirmCard, DiffCard, ErrorLine, MessageActions, PlanList, PullRequestCard, QuestionCard, Reasoning, Waiting, WarnLine } from './cards'
import { ReadsRow, ToolRow } from './tool-row'
import { PR_TOOLS, prLink, type Edit, type ToolBlock } from './reply'

export type TurnItem =
  | { kind: 'block'; key: string; block: Block }
  | { kind: 'reads'; key: string; blocks: ToolBlock[] }
  | { kind: 'edits'; key: string; edits: Edit[] }

export interface TurnActions {
  /** The turn's text, for Copy. */
  text: string
  onRetry?: () => void
  failed?: boolean
}

export function AgentTag({ role, who, className = 'tag' }: { role: Role; who?: AgentRef; className?: string }) {
  const a = AGENT[role]
  return <span className={`${className} ${who?.tone || a.tone}`}>{who?.key.slice(0, 1) || a.letter}</span>
}

// Team tools whose work shows as its own card (the plan, the question).
const QUIET = new Set(['update_plan', 'ask_user'])
type Answer = (q: { id: string; runId: string }, answer: string) => Promise<void>

export const Turn = memo(function Turn(props: {
  role: Role
  /** The agent the server tagged (its own name and color). */
  who?: AgentRef
  items: TurnItem[]
  /** Part of the reply that is streaming now. */
  live?: boolean
  /** Key of the text block being typed, which gets the caret. */
  streaming?: string
  /** Show "Thinking…" at the end: the agent works and nothing else moves. */
  waiting?: { label: string | null } | null
  onConfirm?: (id: string, choice: string) => void
  onReview?: (path?: string) => void
  onAnswer?: Answer
  actions?: TurnActions
}) {
  const { role, who, items, live, streaming, waiting, onConfirm, onReview, onAnswer, actions } = props
  return (
    <div className="turn">
      <div className="who">
        <AgentTag role={role} who={who} />
        {who?.name || AGENT[role].name}
      </div>
      {items.map((it) =>
        it.kind === 'reads' ? (
          <ReadsRow key={it.key} blocks={it.blocks} live={live} />
        ) : it.kind === 'edits' ? (
          <DiffCard key={it.key} edits={it.edits} onReview={onReview} />
        ) : (
          <BlockView key={it.key} block={it.block} live={live} streaming={streaming === it.key} onConfirm={onConfirm} onAnswer={onAnswer} />
        ),
      )}
      {waiting && <Waiting label={waiting.label} />}
      {actions && <MessageActions text={actions.text} onRetry={actions.onRetry} failed={actions.failed} />}
    </div>
  )
})

const BlockView = memo(function BlockView({
  block,
  live,
  streaming,
  onConfirm,
  onAnswer,
}: {
  block: Block
  live?: boolean
  streaming?: boolean
  onConfirm?: (id: string, choice: string) => void
  onAnswer?: Answer
}) {
  switch (block.kind) {
    case 'text':
      return (
        <div className={streaming ? 'streaming' : undefined}>
          <Markdown text={block.text} live={streaming} />
        </div>
      )
    case 'reasoning':
      return <Reasoning block={block} live={live} />
    case 'tool': {
      if (QUIET.has(block.name) && block.state !== 'error') return null
      const pr = PR_TOOLS.has(block.name) ? prLink(block.result) : null
      return pr ? <PullRequestCard {...pr} /> : <ToolRow block={block} live={live} />
    }
    case 'confirm':
      return <ConfirmCard block={block} onChoose={onConfirm} />
    case 'error':
      return <ErrorLine text={block.text} />
    case 'warning':
      return <WarnLine text={block.text} />
    case 'plan':
      return <PlanList block={block} />
    case 'question':
      return <QuestionCard block={block} onAnswer={onAnswer} />
  }
})
