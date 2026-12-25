// The members page's small line icons, exactly as the design draws them.
import type { CSSProperties, ReactNode } from 'react'

function Svg({ s = 14, w = 1.6, children, className, stroke = 'currentColor' }: { s?: number; w?: number; children: ReactNode; className?: string; stroke?: string }) {
  return (
    <svg className={className} width={s} height={s} viewBox="0 0 16 16" fill="none" stroke={stroke} strokeWidth={w} aria-hidden>
      {children}
    </svg>
  )
}

export const Plus = ({ s = 14, w = 1.7 }: { s?: number; w?: number }) => (
  <Svg s={s} w={w}>
    <path d="M8 3v10M3 8h10" />
  </Svg>
)
export const SearchIcon = ({ s = 15 }: { s?: number }) => (
  <Svg s={s}>
    <circle cx="7" cy="7" r="4.5" />
    <path d="M10.5 10.5L14 14" />
  </Svg>
)
export const Download = () => (
  <Svg>
    <path d="M8 2.5v8M4.5 7L8 10.5 11.5 7M3 13.5h10" />
  </Svg>
)
export const SortArrow = () => (
  <Svg s={10} w={2}>
    <path d="M4 10l4-4 4 4" />
  </Svg>
)
export const X = ({ s = 10, w = 2 }: { s?: number; w?: number }) => (
  <Svg s={s} w={w}>
    <path d="M4 4l8 8M12 4l-8 8" />
  </Svg>
)
export const More = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
    <circle cx="3.5" cy="8" r="1.2" />
    <circle cx="8" cy="8" r="1.2" />
    <circle cx="12.5" cy="8" r="1.2" />
  </svg>
)
export const Okta = () => (
  <Svg s={13}>
    <circle cx="8" cy="8" r="5.5" />
    <circle cx="8" cy="8" r="2" />
  </Svg>
)
export const GitHub = () => (
  <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
    <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38v-1.34c-2.23.48-2.7-1.07-2.7-1.07-.36-.92-.89-1.17-.89-1.17-.73-.5.06-.49.06-.49.8.06 1.23.83 1.23.83.71 1.22 1.87.87 2.33.66.07-.52.28-.87.5-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 014 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48v2.2c0 .21.15.46.55.38A8 8 0 0016 8c0-4.42-3.58-8-8-8z" />
  </svg>
)
export const Shield = () => (
  <Svg w={1.5}>
    <path d="M8 1.8l5 2v4c0 3.2-2.2 5.4-5 6.4-2.8-1-5-3.2-5-6.4v-4z" />
  </Svg>
)
export const Folder = ({ s = 14 }: { s?: number }) => (
  <Svg s={s} w={1.5}>
    <path d="M2 4.5h4l1.5 1.5H14v6.5a1 1 0 01-1 1H3a1 1 0 01-1-1z" />
  </Svg>
)
export const Person1 = () => (
  <Svg s={15} w={1.5}>
    <circle cx="8" cy="5.5" r="2.5" />
    <path d="M3 13.5c.6-2.6 2.6-4 5-4s4.4 1.4 5 4" />
  </Svg>
)
export const Pause = () => (
  <Svg w={1.5}>
    <circle cx="8" cy="8" r="5.5" />
    <path d="M6.5 6v4M9.5 6v4" />
  </Svg>
)
export const Trash = () => (
  <Svg w={1.5}>
    <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 9h5.8l.6-9" />
  </Svg>
)
export const Chevron = ({ up }: { up?: boolean }) => (
  <Svg s={15}>
    <path d={up ? 'M4 10l4-4 4 4' : 'M4 6l4 4 4-4'} />
  </Svg>
)
export const Check = ({ stroke = 'currentColor' }: { stroke?: string }) => (
  <Svg w={1.8} stroke={stroke}>
    <path d="M3.5 8.5l3 3 6-7" />
  </Svg>
)
export const Lock = () => (
  <Svg w={1.5}>
    <rect x="3" y="7" width="10" height="7" rx="2" />
    <path d="M5.5 7V5a2.5 2.5 0 015 0v2" />
  </Svg>
)
export const LinkIcon = () => (
  <Svg w={1.5}>
    <path d="M6.5 9.5l3-3M7 4.5l1.2-1.2a2.8 2.8 0 014 4L11 8.5M9 11.5l-1.2 1.2a2.8 2.8 0 01-4-4L5 7.5" />
  </Svg>
)
export const Warn = ({ s = 15, style }: { s?: number; style?: CSSProperties }) => (
  <svg width={s} height={s} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" style={style} aria-hidden>
    <path d="M8 2l6.5 11.5h-13z" />
    <path d="M8 6.5v3M8 11.6v.1" />
  </svg>
)
export const Info = () => (
  <Svg s={13}>
    <circle cx="8" cy="8" r="6" />
    <path d="M8 7.2V11M8 5v.1" />
  </Svg>
)
export const Arrow = ({ className }: { className?: string }) => (
  <Svg s={18} w={1.5} className={className}>
    <path d="M3 8h10M9.5 4.5L13 8l-3.5 3.5" />
  </Svg>
)
