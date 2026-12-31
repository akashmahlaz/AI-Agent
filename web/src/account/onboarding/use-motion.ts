import { useCallback, useState } from 'react'
import { reducedMotion } from '../util'

/**
 * A counter per highlighted element of the preview. Bumping it remounts the
 * element (as its key) with the `hl` class, which replays the glow. With
 * reduced motion nothing is bumped, as in the design.
 */
export function useBumps<K extends string>() {
  const [counts, setCounts] = useState<Partial<Record<K, number>>>({})
  const bump = useCallback((k: K) => {
    if (reducedMotion()) return
    setCounts((c) => ({ ...c, [k]: (c[k] ?? 0) + 1 }))
  }, [])
  return [counts, bump] as const
}
