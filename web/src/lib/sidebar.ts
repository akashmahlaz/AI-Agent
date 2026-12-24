import { createContext, useContext } from 'react'

/** Lets the chat's top bar open the sidebar (a drawer on phones). */
export const SidebarContext = createContext<{ show: () => void }>({ show: () => {} })
export const useSidebar = () => useContext(SidebarContext)
