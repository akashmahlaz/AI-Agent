import { useEffect, useState } from 'react'
import { savePref } from './prefs'

export type Theme = 'light' | 'dark' | 'system'

const readTheme = (): Theme => {
  try {
    const t = localStorage.getItem('lc-theme')
    return t === 'dark' || t === 'system' ? t : 'light'
  } catch {
    return 'light'
  }
}

/** Light, dark or the system's choice, kept in localStorage "lc-theme". The
 * account menu and Settings both change it and follow each other. */
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(readTheme)
  useEffect(() => {
    const follow = () => setTheme(readTheme())
    addEventListener('lc-theme', follow)
    return () => removeEventListener('lc-theme', follow)
  }, [])
  useEffect(() => {
    if (theme !== 'system') return
    const mq = matchMedia('(prefers-color-scheme: dark)')
    const apply = () => document.documentElement.classList.toggle('dark', mq.matches)
    apply()
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [theme])
  const choose = (t: Theme) => {
    savePref('lc-theme', t)
    setTheme(t)
    document.documentElement.classList.toggle('dark', t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches))
    dispatchEvent(new Event('lc-theme'))
  }
  return [theme, choose] as const
}
