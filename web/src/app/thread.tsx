// The task thread: the user's messages and the team's turns, virtualized so
// a 500-message chat costs about as much as a short one.
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { Message } from '@/lib/queries'
import type { AgentRef, Block, StreamState } from '@/lib/stream'
import { duration } from '@/lib/time'
import { agentOfKey, customName, segment } from './team'
import { editsOf, isFileRead, isReply, parsed, type ToolBlock } from './reply'
import { ErrorLine, SummaryCard } from './cards'
import { Turn, type TurnActions, type TurnItem } from './turn'
import { threadRowText } from './delta/api'

interface Keyed {
  key: string
  block: Block
}

export interface LiveTurn {
  key: string
  who?: AgentRef
  items: TurnItem[]
  streaming?: string
  waiting?: { label: string | null } | null
}

type Row =
  | { key: string; kind: 'user'; text: string }
  | { key: string; kind: 'summary'; text: string }
  | { key: string; kind: 'turn'; who?: AgentRef; items: TurnItem[]; last: boolean; actions?: TurnActions }
  | { key: string; kind: 'live'; turn: LiveTurn }
  | { key: string; kind: 'worked'; ms: number }
  | { key: string; kind: 'error'; text: string }
  /** The server restarted here and the work went on by itself. */
  | { key: string; kind: 'resumed' }

// What the server writes around a restart (agent/recovery.rs): for the agent
// to read, one quiet line for the person.
const RESUME_PROMPT = 'The server restarted while you were working.'
const RESUME_NOTE = 'The server restarted while the agents worked. They pick up'

export interface ChatActions {
  confirm: (id: string, choice: string) => void
  retry: () => void
}

/** Answers a question an agent asked (a live run or a stored one). */
export type AnswerFn = (q: { id: string; runId: string }, answer: string) => Promise<void>

/** Turns consecutive file reads into one "Read N files" row. */
function toItems(entries: Keyed[]): TurnItem[] {
  const out: TurnItem[] = []
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]!
    let j = i
    while (j < entries.length && isFileRead(entries[j]!.block)) j++
    if (j - i >= 2) {
      out.push({ kind: 'reads', key: e.key, blocks: entries.slice(i, j).map((x) => x.block as ToolBlock) })
      i = j - 1
    } else out.push({ kind: 'block', key: e.key, block: e.block })
  }
  return out
}

/** The reply streaming now, as turns. */
export function liveTurns(state: StreamState, busy: boolean): LiveTurn[] {
  const entries = state.blocks.map((block, i) => ({ key: `live:${i}`, block }))
  const turns: LiveTurn[] = segment(entries, (e) => e.block).map((s) => ({
    key: s.items[0]!.key,
    who: s.who,
    items: toItems(s.items),
  }))
  const running = busy && !state.done
  if (!running) return turns
  const last = state.blocks[state.blocks.length - 1]
  const open = Object.values(state.openText)
  const typing = last?.kind === 'text' && open.includes(state.blocks.length - 1)
  // Every agent typing now gets its caret, not only the last one.
  for (const t of turns) {
    const tail = t.items[t.items.length - 1]
    if (tail?.kind === 'block' && tail.block.kind === 'text' && open.includes(Number(tail.key.slice(5)))) t.streaming = tail.key
  }
  // Something on screen already moves (thinking, a running tool, text with
  // a caret); otherwise say that the agent is at work.
  const asking = state.blocks.some((b) => b.kind === 'question' && b.answer === undefined)
  const moving = asking || (last && ((last.kind === 'reasoning' && !last.done) || (last.kind === 'tool' && last.state === 'running') || typing))
  const tail = turns[turns.length - 1]
  if (tail && typing) tail.streaming = `live:${state.blocks.length - 1}`
  if (!moving) {
    if (tail) tail.waiting = { label: state.status }
    else turns.push({ key: 'live:wait', items: [], waiting: { label: state.status } })
  }
  return turns
}

export function ChatList(props: {
  scroller: React.RefObject<HTMLDivElement | null>
  conversationId?: string
  messages: Message[]
  pending: string | null
  live: LiveTurn[] | null
  busy: boolean
  error: string | null
  /** Set when the last reply can be acted on (nothing is running). */
  actions?: ChatActions
  onReview?: (path?: string) => void
  /** Answers an agent's question; with `question`, the one still open on the task. */
  onAnswer?: AnswerFn
  question?: { id: string; runId: string; question: string; options: string[]; context: string[]; agent?: string | null } | null
}) {
  const { scroller, conversationId, messages, pending, live, busy, error, actions, onReview, onAnswer, question } = props
  // Rows of what is already said. A token arriving must not rebuild them:
  // each would draw again, however long the chat is.
  const said = useMemo(() => {
    const r: Row[] = []
    // An exchange is a user message and the replies that follow it. Its
    // blocks split into turns by agent; it ends with the files it edited
    // and how long it took.
    let userAt: number | null = null
    let replies: Message[] = []
    const close = (open: boolean) => {
      if (!replies.length) return
      let entries: Keyed[] = replies.flatMap((m) => parsed(m).blocks.map((block, i) => ({ key: `${m._id}:${i}`, block })))
      // The plan is saved with every update; show the latest where it first appeared.
      const plans = entries.filter((e) => e.block.kind === 'plan')
      if (plans.length > 1) {
        const latest = plans[plans.length - 1]!.block
        entries = entries.filter((e) => e.block.kind !== 'plan' || e === plans[0]).map((e) => (e === plans[0] ? { ...e, block: latest } : e))
      }
      const blocks = entries.map((e) => e.block)
      const turns = segment(entries, (e) => e.block).map(
        (s): Extract<Row, { kind: 'turn' }> => ({ key: s.items[0]!.key, kind: 'turn', who: s.who, items: toItems(s.items), last: false }),
      )
      const edits = open ? [] : editsOf(blocks)
      if (edits.length) {
        const item: TurnItem = { kind: 'edits', key: `edits:${replies[0]!._id}`, edits }
        const tail = turns[turns.length - 1]
        if (tail) tail.items = [...tail.items, item]
        else turns.push({ key: item.key, kind: 'turn', items: [item], last: false })
      }
      const tail = turns[turns.length - 1]
      if (tail) {
        tail.actions = {
          text: blocks
            .map((b) => (b.kind === 'text' ? b.text : ''))
            .filter(Boolean)
            .join('\n\n')
            .trim(),
          failed: blocks.at(-1)?.kind === 'error',
        }
      }
      r.push(...turns)
      const ms = userAt === null ? 0 : Date.parse(replies[replies.length - 1]!.createdAt) - userAt
      if (!open && ms >= 1000) r.push({ key: `w-${replies[0]!._id}`, kind: 'worked', ms })
      replies = []
    }
    for (const m of messages) {
      if (isReply(m)) {
        replies.push(m)
        continue
      }
      if (m.role === 'user' && m.content.startsWith(RESUME_PROMPT)) {
        const last = replies.at(-1)
        if (last) replies[replies.length - 1] = { ...last, parts: last.parts.filter((p) => !(p.type === 'stream-error' && String(p.message ?? '').startsWith(RESUME_NOTE))) }
        close(false)
        r.push({ key: m._id, kind: 'resumed' })
        userAt = Date.parse(m.createdAt)
        continue
      }
      close(false)
      if (m.role === 'system') r.push({ key: m._id, kind: 'summary', text: m.content })
      else {
        userAt = Date.parse(m.createdAt)
        // What teammates sent through the shared thread, signed.
        const first = m.parts?.[0]
        r.push({ key: m._id, kind: 'user', text: first && first.type === 'thread' ? threadRowText(first) : m.content })
      }
    }
    // A run joined on load is still writing the last exchange; after a new
    // message (pending) the stored ones are all finished.
    close(busy && !pending)
    // The last exchange's turns can be acted on: confirm and retry.
    for (let i = r.length - 1; i >= 0 && r[i]!.kind !== 'user'; i--) {
      const row = r[i]!
      if (row.kind === 'turn') row.last = true
    }
    if (pending) r.push({ key: 'pending', kind: 'user', text: pending })
    return r
  }, [messages, pending, busy])
  const rows = useMemo(() => {
    const r = said.slice()
    for (const t of live ?? []) r.push({ key: t.key, kind: 'live', turn: t })
    // A question the team is waiting on, opened after a reload: the live
    // stream has already passed it, so it is drawn from the task's state.
    const shown = (live ?? []).some((t) => t.items.some((i) => i.kind === 'block' && i.block.kind === 'question' && i.block.id === question?.id))
    if (question && !shown) {
      const who = question.agent ? agentOfKey(question.agent) : undefined
      const block: Block = { kind: 'question', id: question.id, runId: question.runId, question: question.question, options: question.options, context: question.context, who }
      r.push({ key: 'q:' + question.id, kind: 'turn', who, items: [{ kind: 'block', key: 'q:' + question.id, block }], last: true })
    }
    if (error) r.push({ key: 'error', kind: 'error', text: error })
    return r
  }, [said, live, error, question])

  const narrow = typeof window !== 'undefined' && window.innerWidth <= 820
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => 120,
    getItemKey: (index) => rows[index]!.key,
    paddingStart: narrow ? 20 : 28,
    // The room for the message box under it is .said's padding (chat.css).
    paddingEnd: 8,
    overscan: 6,
  })

  const stick = useRef(true)
  // Open each conversation at its latest message.
  const opened = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (rows.length === 0 || opened.current === conversationId) return
    opened.current = conversationId
    stick.current = true
    if (scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight
  }, [conversationId, rows.length, scroller])

  // Stay at the bottom while rows arrive, are measured and a reply grows,
  // unless the user scrolled up. A click inside (opening a tool row, say)
  // stops following until the view is scrolled back down; sending a
  // message always comes back down.
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    // Only the person's own move up lets go: rows being measured and the
    // column changing its width move the view too.
    let top = el.scrollTop
    let hand = 0
    const byHand = () => (hand = Date.now())
    const onScroll = () => {
      if (el.scrollHeight - el.scrollTop - el.clientHeight < 120) stick.current = true
      else if (el.scrollTop < top - 1 && Date.now() - hand < 600) stick.current = false
      top = el.scrollTop
    }
    const hands = ['wheel', 'touchmove', 'keydown'] as const
    for (const h of hands) el.addEventListener(h, byHand, { passive: true })
    const onDown = () => (stick.current = false)
    el.addEventListener('scroll', onScroll, { passive: true })
    el.addEventListener('pointerdown', onDown)
    return () => {
      for (const h of hands) el.removeEventListener(h, byHand)
      el.removeEventListener('scroll', onScroll)
      el.removeEventListener('pointerdown', onDown)
    }
  }, [scroller])
  // Before the scroll below runs, so the new message is followed at once.
  useLayoutEffect(() => {
    if (pending) stick.current = true
  }, [pending])
  const total = virtualizer.getTotalSize()
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [scroller, rows.length, total])
  // A card under the thread and a taller message box count too.
  useEffect(() => {
    const el = scroller.current
    const all = el?.firstElementChild
    if (!el || !all) return
    const ro = new ResizeObserver(() => {
      if (stick.current) el.scrollTop = el.scrollHeight
    })
    ro.observe(all, { box: 'border-box' })
    return () => ro.disconnect()
  }, [scroller])

  return (
    <div className="thread">
      <div className="rows" style={{ height: total }}>
        {virtualizer.getVirtualItems().map((item) => {
          const row = rows[item.index]!
          return (
            <div
              key={item.key}
              ref={virtualizer.measureElement}
              data-index={item.index}
              data-key={row.key}
              className="row"
              style={{ transform: `translateY(${item.start}px)` }}
            >
              {row.kind === 'user' ? (
                <div className={row.key === 'pending' ? 'u sent' : 'u'}>{row.text}</div>
              ) : row.kind === 'summary' ? (
                <SummaryCard text={row.text} />
              ) : row.kind === 'turn' ? (
                <Turn
                  who={customName(row.who)}
                  items={row.items}
                  onAnswer={onAnswer}
                  onConfirm={row.last ? actions?.confirm : undefined}
                  onReview={onReview}
                  actions={row.actions && row.last && actions ? { ...row.actions, onRetry: actions.retry } : row.actions}
                />
              ) : row.kind === 'live' ? (
                <Turn
                  who={customName(row.turn.who)}
                  items={row.turn.items}
                  onAnswer={onAnswer}
                  live
                  streaming={row.turn.streaming}
                  waiting={row.turn.waiting}
                  onReview={onReview}
                />
              ) : row.kind === 'worked' ? (
                <div className="worked">Worked for {duration(row.ms)}</div>
              ) : row.kind === 'resumed' ? (
                <div className="worked">The server restarted here. The work went on from where it stopped.</div>
              ) : (
                <ErrorLine text={row.text} />
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
