// The small icons the API tokens page repeats (design: tokens.html).
import type { ReactNode } from 'react'
import type { UseIcon } from './tokens.data'

export const Check = ({ size = 14 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <path d="M3.5 8.5l3 3 6-7" />
  </svg>
)

export const Lock = ({ size = 14, sw = 1.6 }: { size?: number; sw?: number }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={sw} aria-hidden>
    <rect x="3" y="7" width="10" height="7" rx="2" />
    <path d="M5.5 7V5a2.5 2.5 0 015 0v2" />
  </svg>
)

export const Plus = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
    <path d="M8 3v10M3 8h10" />
  </svg>
)

const USE_PATHS: Record<UseIcon, ReactNode> = {
  gh: (
    <>
      <circle cx="4.5" cy="4" r="1.7" />
      <circle cx="4.5" cy="12" r="1.7" />
      <circle cx="11.5" cy="6" r="1.7" />
      <path d="M4.5 5.7v4.6M11.5 7.7c0 2.3-3 2.1-6.2 3" />
    </>
  ),
  auto: <path d="M9 1.8L3.5 9H8l-1 5.2L12.5 7H8z" />,
  term: (
    <>
      <rect x="1.8" y="2.8" width="12.4" height="10.4" rx="2" />
      <path d="M4.5 6.5l2 1.6-2 1.6M8 10h3.5" />
    </>
  ),
  cal: (
    <>
      <rect x="2.5" y="3" width="11" height="10.5" rx="2" />
      <path d="M2.5 6.5h11M5.5 1.8v2.4M10.5 1.8v2.4" />
    </>
  ),
}

export const UseIconSvg = ({ icon }: { icon: UseIcon }) => (
  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
    {USE_PATHS[icon]}
  </svg>
)
