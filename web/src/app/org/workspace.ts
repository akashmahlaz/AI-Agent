import { useCallback, useSyncExternalStore } from 'react'
import { PERSONAL, WORKSPACE } from './data'

export type WorkspaceId = typeof WORKSPACE.id | typeof PERSONAL.id

const KEY = 'lc-workspace'
const listeners = new Set<() => void>()
// Used when localStorage is unavailable (private mode).
let memory: WorkspaceId | null = null

function read(): WorkspaceId {
  try {
    return localStorage.getItem(KEY) === PERSONAL.id ? PERSONAL.id : WORKSPACE.id
  } catch {
    return memory ?? WORKSPACE.id
  }
}

/**
 * Which workspace the sidebar shows: the team (Kirana Labs, the default the
 * designs show) or the person's own. Kept in localStorage "lc-workspace";
 * sample only until the server has workspaces.
 */
export function useWorkspace() {
  const ws = useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    read,
    () => WORKSPACE.id as WorkspaceId,
  )
  const setWs = useCallback((next: WorkspaceId) => {
    memory = next
    try {
      localStorage.setItem(KEY, next)
    } catch {
      /* private mode: the choice lasts for this page only */
    }
    listeners.forEach((l) => l())
  }, [])
  return [ws, setWs] as const
}
