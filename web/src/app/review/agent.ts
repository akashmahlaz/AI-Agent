// Sends a message into the task's conversation through the run API and
// reads the agent's reply as it streams.
import { applyParts, createRun, emptyStream, followRun, type Block, type StreamState } from '@/lib/stream'

const textOf = (s: StreamState) =>
  s.blocks
    .filter((b): b is Extract<Block, { kind: 'text' }> => b.kind === 'text')
    .map((b) => b.text)
    .join('\n\n')

const errorOf = (s: StreamState) => s.blocks.find((b): b is Extract<Block, { kind: 'error' }> => b.kind === 'error')?.text

/** Starts a run in the conversation and resolves with the reply's text once it ends. */
export async function askAgent(
  conversationId: string,
  prompt: string,
  signal: AbortSignal,
  onText?: (text: string) => void,
): Promise<string> {
  const run = await createRun({ prompt, conversation_id: conversationId })
  let state = emptyStream()
  await followRun(
    run.run_id,
    (events) => {
      state = applyParts(state, events)
      onText?.(textOf(state))
    },
    signal,
  )
  const err = errorOf(state)
  if (err && !textOf(state)) throw new Error(err)
  return textOf(state)
}
