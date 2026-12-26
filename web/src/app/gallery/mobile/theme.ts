import { useSyncExternalStore } from 'react'
import { savePref } from '@/lib/prefs'

// The app's light or dark mode (the `dark` class on <html>, kept in
// localStorage "lc-theme"), readable as state so a control can show it.
const subscribe = (cb: () => void) => {
  const mo = new MutationObserver(cb)
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
  return () => mo.disconnect()
}
const isDark = () => document.documentElement.classList.contains('dark')

export const useDark = () => useSyncExternalStore(subscribe, isDark, () => false)

export function setTheme(dark: boolean) {
  document.documentElement.classList.toggle('dark', dark)
  try {
    savePref('lc-theme', dark ? 'dark' : 'light')
  } catch {
    /* private mode: the choice lasts for this page only */
  }
}
