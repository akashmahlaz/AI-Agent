import { createContext, useContext, useEffect } from 'react'

/** What a page leaves of the sidebar: nothing (the design canvas), or a slim
 * rail with the tasks that are going (a panel beside the chat). */
export type Folded = 'full' | 'rail'

/** Lets the chat's top bar open the sidebar (a drawer on phones), and a page
 * take its space: the sidebar then slides over the page when opened. */
export const SidebarContext = createContext<{ show: () => void; fold: (to: Folded) => void; unfold: (from: Folded) => void }>({
  show: () => {},
  fold: () => {},
  unfold: () => {},
})
export const useSidebar = () => useContext(SidebarContext)

let leaving: ReturnType<typeof setTimeout> | undefined

/** Takes the sidebar's space for this page while `on`. */
export function useFullWidth(on: boolean, to: Folded = 'full') {
  const { fold, unfold } = useSidebar()
  useEffect(() => {
    if (!on) return
    clearTimeout(leaving)
    fold(to)
    // One page can hand over to the next (a new design to its task): the
    // sidebar must not come back for a moment in between.
    return () => {
      leaving = setTimeout(() => unfold(to), 40)
    }
  }, [on, to, fold, unfold])
}
