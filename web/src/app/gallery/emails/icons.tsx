// The email list's icons, drawn as in the design: 16-unit strokes in currentColor.
import type { ReactNode } from 'react'

function I({ s = 15, w = 1.6, children }: { s?: number; w?: number; children: ReactNode }) {
  return (
    <svg width={s} height={s} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  )
}

const ICONS = {
  invite: <I><circle cx="6" cy="5.5" r="2.4" /><path d="M1.8 13.2c.5-2.4 2.2-3.7 4.2-3.7s3.7 1.3 4.2 3.7M12 5v4M10 7h4" /></I>,
  verify: <I><rect x="2" y="3.5" width="12" height="9" rx="2" /><path d="M2.5 4.5L8 8.5l5.5-4" /></I>,
  review: <I><circle cx="4" cy="3.5" r="1.6" /><circle cx="4" cy="12.5" r="1.6" /><circle cx="12" cy="12.5" r="1.6" /><path d="M4 5v6M12 11V7.5c0-2-1-3-3-3H7" /></I>,
  ask: <I><path d="M2.5 3.5h11v7.5H8l-3 2.5V11H2.5z" /><path d="M6.5 6.2a1.5 1.5 0 112 1.4c-.4.2-.5.5-.5.9" /><path d="M8 9.6v.1" /></I>,
  week: <I><path d="M3 13V8M6.3 13V4.5M9.7 13V7M13 13V3" /></I>,
  budget: <I><circle cx="8" cy="8" r="5.5" /><path d="M8 8V2.5M8 8l3.8 3.8" /></I>,
  receipt: <I><path d="M4 2h8v12l-2-1.2L8 14l-2-1.2L4 14z" /><path d="M6 5.5h4M6 8h4" /></I>,
  device: <I><rect x="2" y="3" width="12" height="8" rx="1.5" /><path d="M5.5 13.5h5M8 11v2.5" /></I>,
  bye: <I><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 9h5.8l.6-9" /></I>,
}
export type IconName = keyof typeof ICONS
export const MailIcon = ({ name }: { name: IconName }) => ICONS[name]

export const SearchIcon = () => (
  <svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.6} aria-hidden="true">
    <circle cx="7" cy="7" r="4.5" />
    <path d="M10.5 10.5L14 14" />
  </svg>
)
export const MoonIcon = () => (
  <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} aria-hidden="true">
    <path d="M13.5 9.5A5.5 5.5 0 016.5 2.5a5.5 5.5 0 107 7z" />
  </svg>
)
export const BackIcon = () => (
  <svg width={14} height={14} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.8} aria-hidden="true">
    <path d="M10 3.5L5.5 8l4.5 4.5" />
  </svg>
)
