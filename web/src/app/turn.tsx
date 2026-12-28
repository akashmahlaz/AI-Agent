// One turn in the thread, in the order it happened: thinking and tools as
// steps on one thin rail, with the words, cards and questions between them.
import { memo, useState } from 'react'
import * as Ic from '@/components/icons'
import { Markdown } from '@/components/markdown'
import type { Block } from '@/lib/stream'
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

// Team tools whose work shows as its own card (the plan, the question).
const QUIET = new Set(['update_plan', 'ask_user'])
type Answer = (q: { id: string; runId: string }, answer: string) => Promise<void>

export const Turn = memo(function Turn(props: {
  /** A custom agent's name, when one was asked by name. */
  who?: string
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
  const { who, items, live, streaming, waiting, onConfirm, onReview, onAnswer, actions } = props
  return (
    <div className={live ? 'turn live-turn' : 'turn'}>
      {who && <div className="who">{who}</div>}
      {segments(items).map((g) =>
        g.steps ? (
          <Trace key={g.items[0]!.key} items={g.items} live={live} last={g.last} waiting={g.last ? waiting : null} />
        ) : (
          g.items.map((it) =>
            it.kind === 'edits' ? (
              <DiffCard key={it.key} edits={it.edits} onReview={onReview} />
            ) : it.kind === 'block' ? (
              <BlockView key={it.key} block={it.block} streaming={streaming === it.key} onConfirm={onConfirm} onAnswer={onAnswer} />
            ) : null,
          )
        ),
      )}
      {waiting && !isStep(items[items.length - 1]) && (
        <div className="trace">
          <Waiting label={waiting.label} />
        </div>
      )}
      {actions && <MessageActions text={actions.text} onRetry={actions.onRetry} failed={actions.failed} />}
    </div>
  )
})

/** Thinking and tool calls are steps; the rest stands on its own. */
function isStep(it: TurnItem | undefined): boolean {
  if (!it) return false
  if (it.kind === 'reads') return true
  if (it.kind !== 'block') return false
  const b = it.block
  return b.kind === 'reasoning' || (b.kind === 'tool' && !(PR_TOOLS.has(b.name) && prLink(b.result)))
}

const quiet = (it: TurnItem) =>
  it.kind === 'block' && ((it.block.kind === 'tool' && QUIET.has(it.block.name) && it.block.state !== 'error') || (it.block.kind === 'text' && !it.block.text.trim()))

/** Splits a turn into runs of steps and the things between them. */
function segments(items: TurnItem[]): { steps: boolean; items: TurnItem[]; last: boolean }[] {
  const out: { steps: boolean; items: TurnItem[]; last: boolean }[] = []
  for (const it of items) {
    if (quiet(it)) continue
    const steps = isStep(it)
    const tail = out[out.length - 1]
    if (tail && tail.steps === steps) tail.items.push(it)
    else out.push({ steps, items: [it], last: false })
  }
  const tail = out[out.length - 1]
  if (tail) tail.last = true
  return out
}

/** A run of steps on the rail. It stays open while the agent works; in a
 * finished reply a long one folds into one line that opens again. */
function Trace({ items, live, last, waiting }: { items: TurnItem[]; live?: boolean; last: boolean; waiting?: { label: string | null } | null }) {
  const [picked, setPicked] = useState<boolean | null>(null)
  const tools = items.reduce((n, it) => n + (it.kind === 'reads' ? it.blocks.length : it.kind === 'block' && it.block.kind === 'tool' ? 1 : 0), 0)
  const failed = items.some((it) => it.kind === 'block' && it.block.kind === 'tool' && it.block.state === 'error')
  const folds = !live && items.length > 2
  const open = !folds || (picked ?? false)
  return (
    <div className="trace">
      {folds && (
        <button type="button" className="think sum" aria-expanded={open} onClick={() => setPicked(!open)}>
          {tools ? `Thought and took ${tools} ${tools === 1 ? 'step' : 'steps'}` : 'Thought it through'}
          {failed && ', with an error on the way'} <Ic.ChevR />
        </button>
      )}
      {open &&
        items.map((it) =>
          it.kind === 'reads' ? (
            <ReadsRow key={it.key} blocks={it.blocks} live={live} />
          ) : it.kind === 'block' && it.block.kind === 'reasoning' ? (
            <Reasoning key={it.key} block={it.block} live={live} />
          ) : it.kind === 'block' && it.block.kind === 'tool' ? (
            <ToolRow key={it.key} block={it.block} live={live} />
          ) : null,
        )}
      {last && waiting && <Waiting label={waiting.label} />}
    </div>
  )
}

const BlockView = memo(function BlockView({
  block,
  streaming,
  onConfirm,
  onAnswer,
}: {
  block: Block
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
      return null
    case 'tool': {
      const pr = prLink(block.result)
      return pr && <PullRequestCard {...pr} />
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
