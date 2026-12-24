// Which models think out loud when asked. Ported from the old chat
// (app/dashboard/chat/page.tsx, modelSupportsReasoning): the server sends a
// reasoning effort or a thinking budget only when the chat asks for one, so
// asking a model that can't think would only risk an error.

export type ReasoningLevel = 'none' | 'auto' | 'high'

export function modelSupportsReasoning(spec: string): boolean {
  const slash = spec.indexOf('/')
  if (slash < 0) return false
  const provider = spec.slice(0, slash)
  const model = spec.slice(slash + 1).toLowerCase()
  if (provider === 'openai') return /^o\d/.test(model) || model.startsWith('gpt-5')
  if (provider === 'anthropic')
    return (
      model.includes('3-7') ||
      model.startsWith('claude-sonnet-4') ||
      model.startsWith('claude-opus-4') ||
      model.startsWith('claude-haiku-4') ||
      model.startsWith('claude-4')
    )
  if (provider === 'google') return model.startsWith('gemini-2.5') || model.startsWith('gemini-3')
  // These stream their thinking without being asked.
  if (['deepseek', 'groq', 'minimax', 'qwen', 'alibaba'].includes(provider)) return true
  return model.includes('r1') || model.includes('reasoner') || model.includes('thinking')
}

/** The reasoning_level to send, or undefined to leave it out. */
export function reasoningFor(spec: string, level: ReasoningLevel): string | undefined {
  if (level === 'none' || !modelSupportsReasoning(spec)) return undefined
  return level
}
