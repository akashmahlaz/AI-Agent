// The single sign-on page's icons, drawn as in the design.
import type { CSSProperties, ReactNode } from 'react'
import type { ProvId } from './sso.data'

const Svg = ({ s, w = 1.6, children, stroke = 'currentColor', style }: { s: number; w?: number; children: ReactNode; stroke?: string; style?: CSSProperties }) => (
  <svg width={s} height={s} viewBox="0 0 16 16" fill="none" stroke={stroke} strokeWidth={w} style={style} aria-hidden="true">
    {children}
  </svg>
)

/** The small tick in steps, log lines and resolvers (11px), or bigger. */
export const Ok = ({ s = 11 }: { s?: number }) => (
  <Svg s={s} w={2.4}>
    <path d="M3.5 8.5l3 3 6-7" />
  </Svg>
)
export const No = () => (
  <Svg s={10} w={2.4}>
    <path d="M4 4l8 8M12 4l-8 8" />
  </Svg>
)
export const Again = () => (
  <Svg s={10} w={2.2}>
    <path d="M13 8a5 5 0 11-1.5-3.6M13 3v3h-3" />
  </Svg>
)
export const Clock = () => (
  <Svg s={15}>
    <circle cx="8" cy="8" r="5.5" />
    <path d="M8 5v3.2l2 1.3" />
  </Svg>
)
export const Plus = () => (
  <Svg s={14}>
    <path d="M8 3v10M3 8h10" />
  </Svg>
)
export const Arrow = ({ s = 16 }: { s?: number }) => (
  <Svg s={s} w={1.5}>
    <path d="M3 8h10M9.5 4.5L13 8l-3.5 3.5" />
  </Svg>
)
export const Warn = ({ s = 16, style }: { s?: number; style?: CSSProperties }) => (
  <Svg s={s} style={style}>
    <path d="M8 2l6.5 11.5h-13z" />
    <path d="M8 6.5v3M8 11.6v.1" />
  </Svg>
)
export const Person = () => (
  <Svg s={18} w={1.5}>
    <circle cx="8" cy="5.5" r="2.5" />
    <path d="M3 13.5c.6-2.6 2.6-4 5-4s4.4 1.4 5 4" />
  </Svg>
)
export const Padlock = () => (
  <Svg s={17} w={1.5}>
    <rect x="2.5" y="6.5" width="11" height="7.5" rx="2" />
    <path d="M5 6.5V4.8a3 3 0 016 0v1.7M8 9.5v1.5" />
  </Svg>
)
export const Tick = () => (
  <Svg s={14} w={2} stroke="var(--add)">
    <path d="M3.5 8.5l3 3 6-7" />
  </Svg>
)

/** Simple drawn marks for the identity providers (plain labels, not real logos). */
export function ProvLogo({ id }: { id: ProvId }) {
  if (id === 'okta')
    return (
      <Svg s={18} w={2}>
        <circle cx="8" cy="8" r="5" />
      </Svg>
    )
  if (id === 'google')
    return (
      <Svg s={18} w={1.8}>
        <path d="M13 8.2H8.2M13 8a5 5 0 11-1.6-3.7" />
      </Svg>
    )
  if (id === 'entra')
    return (
      <Svg s={18}>
        <path d="M8 2l5.5 9.5h-11z" />
        <path d="M8 6.5l2.6 5" />
      </Svg>
    )
  return (
    <Svg s={18} w={1.5}>
      <rect x="3" y="7" width="10" height="7" rx="2" />
      <path d="M5.5 7V5a2.5 2.5 0 015 0v2" />
    </Svg>
  )
}

/** Turns `**bold**` in a step into the design's <b>. */
export function Rich({ text }: { text: string }) {
  return <>{text.split('**').map((part, i) => (i % 2 ? <b key={i}>{part}</b> : part))}</>
}
