import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'
import { cachedWorkspaces, workspacesQuery, wsApi, type Ws } from './api'

/**
 * The person's workspaces and the current one (the sidebar's switcher),
 * from the server. Switching tells the server, then reloads everything
 * scoped to a workspace (the task list first).
 */
export function useWorkspaces() {
  const q = useQuery({ ...workspacesQuery, placeholderData: cachedWorkspaces })
  const list = q.data?.workspaces ?? []
  const current: Ws | undefined = list.find((w) => w.current) ?? list[0]
  return { list, current, loading: q.isPending && !q.data }
}

export function useWorkspace() {
  const { list, current } = useWorkspaces()
  const qc = useQueryClient()
  const setWs = useCallback(
    async (id: string) => {
      if (id === current?.id) return
      await wsApi.switchTo(id)
      await qc.invalidateQueries({ queryKey: workspacesQuery.queryKey })
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['conversations'] }),
        qc.invalidateQueries({ queryKey: ['runs'] }),
        qc.invalidateQueries({ queryKey: ['github-repos'] }),
        // The plan, and with it the models, are the workspace's.
        qc.invalidateQueries({ queryKey: ['providers'] }),
        qc.invalidateQueries({ queryKey: ['enterprise'] }),
        qc.invalidateQueries({ queryKey: ['usage'] }),
        qc.invalidateQueries({ queryKey: ['credits'] }),
      ])
    },
    [current?.id, qc],
  )
  return [current, setWs, list] as const
}

/** The current workspace's id, once known. */
export const useWorkspaceId = () => useWorkspaces().current?.id

/** "Team", "Trial", "Free" from a plan key. */
export const planLabel = (plan: string) => (plan ? plan[0]!.toUpperCase() + plan.slice(1) : '')
