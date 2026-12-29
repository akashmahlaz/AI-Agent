// One settings section inside another page: Connections shows the model
// providers and GitHub, the admin console the plan and usage.
import type { ReactNode } from 'react'
import s from './settings.module.css'
import { ActiveContext, cx, StoreProvider } from './store'

export function EmbeddedSection({ children }: { children: ReactNode }) {
  return (
    <div className={cx(s.root, s.embed)}>
      <StoreProvider>
        <ActiveContext.Provider value>{children}</ActiveContext.Provider>
      </StoreProvider>
    </div>
  )
}
