import { createContext, useContext, useEffect } from 'react'

/** Lets the chat's top bar open the sidebar (a drawer on phones), and a page
 * take the whole width: the sidebar then slides over it when opened. */
export const SidebarContext = createContext<{ show: () => void; focus: (on: boolean) => void }>({ show: () => {}, focus: () => {} })
export const useSidebar = () => useContext(SidebarContext)

let leaving: ReturnType<typeof setTimeout> | undefined

/** Takes the sidebar's space for this page while `on` (the design canvas). */
export function useFullWidth(on: boolean) {
  const { focus } = useSidebar()
  useEffect(() => {
    if (!on) return
    clearTimeout(leaving)
    focus(true)
    // One full-width page can hand over to the next (a new design to its
    // task): the sidebar must not come back for a moment in between.
    return () => {
      leaving = setTimeout(() => focus(false), 40)
    }
  }, [on, focus])
}
