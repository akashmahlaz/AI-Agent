// The Roles page's icons, drawn as in the design.
import type { CSSProperties, ReactNode } from 'react'
import type { AreaId } from './roles.data'

const AREA_PATHS: Record<AreaId, ReactNode> = {
  tasks: <path d="M3 4.5h10M3 8h10M3 11.5h6" />,
  repos: <path d="M4 2.5h8v11l-4-2.5-4 2.5z" />,
  prs: (
    <>
      <circle cx="4.5" cy="4" r="1.7" />
      <circle cx="4.5" cy="12" r="1.7" />
      <circle cx="11.5" cy="12" r="1.7" />
      <path d="M4.5 5.7v4.6M11.5 10.3V7a2 2 0 00-2-2H7" />
    </>
  ),
  members: (
    <>
      <circle cx="6" cy="6" r="2.2" />
      <path d="M2 13c.5-2.2 2-3.2 4-3.2s3.5 1 4 3.2M11 4v4M9 6h4" />
    </>
  ),
  billing: (
    <>
      <rect x="1.8" y="3.5" width="12.4" height="9" rx="2" />
      <path d="M1.8 6.5h12.4" />
    </>
  ),
  policies: <path d="M8 1.8l5 2v4c0 3.2-2.2 5.4-5 6.4-2.8-1-5-3.2-5-6.4v-4z" />,
  audit: (
    <>
      <path d="M4 2.5h6l2.5 2.5v8.5H4z" />
      <path d="M6 7h4.5M6 9.5h4.5" />
    </>
  ),
}

export const AreaIcon = ({ id }: { id: AreaId }) => (
  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
    {AREA_PATHS[id]}
  </svg>
)

export const People = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
    <circle cx="5.5" cy="6" r="2.2" />
    <circle cx="11" cy="6.5" r="1.8" />
    <path d="M1.8 13c.5-2.2 2-3.2 3.7-3.2S8.7 10.8 9.2 13M9.6 9.8c1.9-.4 3.9.4 4.6 3.2" />
  </svg>
)

export const Plus = () => (
  <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
    <path d="M8 3v10M3 8h10" />
  </svg>
)

export const Lock = () => (
  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
    <rect x="3" y="7" width="10" height="7" rx="2" />
    <path d="M5.5 7V5a2.5 2.5 0 015 0v2" />
  </svg>
)

export const Warn = ({ style }: { style?: CSSProperties }) => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" style={style} aria-hidden>
    <path d="M8 2l6.5 11.5h-13z" />
    <path d="M8 6.5v3M8 11.6v.1" />
  </svg>
)

export const X = () => (
  <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <path d="M4 4l8 8M12 4l-8 8" />
  </svg>
)

export const Check = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <path d="M3.5 8.5l3 3 6-7" />
  </svg>
)

export const Dash = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <path d="M4.5 8h7" />
  </svg>
)
