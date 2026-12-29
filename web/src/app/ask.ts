import { createContext, use } from 'react'

/** Sends the agent a message from inside the thread; null while it works. */
export const AskContext = createContext<((prompt: string) => void) | null>(null)
export const useAsk = () => use(AskContext)
