import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { listen } from '@/lib/live'
import { providersQuery } from '@/lib/queries'
import { useWorkspaceId } from './workspace'

/**
 * Keeps the list of models right while it can be seen: a provider that an
 * admin stops is gone from every open page at once. A tab in the background
 * holds no stream; it reads the list again when it comes back.
 */
export function useLiveModels() {
  const ws = useWorkspaceId()
  const qc = useQueryClient()
  useEffect(() => {
    if (!ws) return
    let stop: (() => void) | undefined
    const again = () => void qc.invalidateQueries({ queryKey: providersQuery.queryKey })
    const watch = () => {
      if (document.hidden) {
        stop?.()
        stop = undefined
      } else stop ??= listen(ws, (e) => (e.type === 'models.changed' || e.type === 'resync') && again())
    }
    const turned = () => {
      watch()
      if (!document.hidden) again()
    }
    watch()
    document.addEventListener('visibilitychange', turned)
    return () => {
      document.removeEventListener('visibilitychange', turned)
      stop?.()
    }
  }, [ws, qc])
}
