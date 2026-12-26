import { useRouter, useSearch } from '@tanstack/react-router'
import { useCallback } from 'react'
import { KitLayer } from './layer'
import { Seg } from './controls'

/** True only in development: the design's Preview switchers and their sample states. */
export const DESIGN_TOOLS = import.meta.env.DEV

/** A page's preview states, in order: [key, label]. The first is the default. */
export type PreviewStates<K extends string = string> = readonly (readonly [K, string])[]

/**
 * The design's "Preview" switcher state: which state of the page to show
 * (Filled, Loading, Empty, Error…), kept in ?state= like the design, so a
 * link can open a page straight in one state.
 *
 *   const STATES = [['filled', 'Filled'], ['loading', 'Loading'], ['empty', 'New workspace'], ['error', 'Error']] as const
 *   const [state, setState] = usePreview(STATES)
 *   …
 *   <PreviewBar states={STATES} value={state} onChange={setState} />
 */
export function usePreview<K extends string>(states: PreviewStates<K>) {
  const router = useRouter()
  const raw = (useSearch({ strict: false }) as Record<string, unknown>).state
  // The switcher is a design tool: outside development every page shows its
  // live state (the first one), whatever the address says.
  const state = (DESIGN_TOOLS && states.some(([k]) => k === raw) ? raw : states[0]![0]) as K
  const setState = useCallback(
    (next: K) =>
      void router.navigate({
        to: '.',
        search: ((prev: Record<string, unknown>) => ({ ...prev, state: next })) as never,
        hash: true,
        replace: true,
        resetScroll: false,
      }),
    [router],
  )
  return [state, setState] as const
}

/** The bar itself, fixed at the bottom right (full width on phones). Only in development. */
export function PreviewBar<K extends string>({ states, value, onChange }: { states: PreviewStates<K>; value: K; onChange: (k: K) => void }) {
  if (!DESIGN_TOOLS) return null
  return (
    <KitLayer>
      <div className="pv" role="group" aria-label="Preview a state of this page">
        <span>Preview</span>
        <Seg options={states} value={value} onChange={onChange} />
      </div>
    </KitLayer>
  )
}
