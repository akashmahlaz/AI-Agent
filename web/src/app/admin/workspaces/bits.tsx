// Small pieces the enterprise page repeats: icons, the workspace square and
// rule text with highlighted values.
import type { ReactNode } from 'react'
import { cx } from '@/app/ui-kit/cx'
import type { Rich, Workspace } from './workspaces.data'

export const Svg = ({ size = 16, sw = 1.6, className, style, children }: { size?: number; sw?: number; className?: string; style?: React.CSSProperties; children: ReactNode }) => (
  <svg className={className} style={style} width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={sw} aria-hidden>
    {children}
  </svg>
)

export const ArrowRight = ({ size = 14 }: { size?: number }) => (
  <Svg size={size}>
    <path d="M3 8h10M9.5 4.5L13 8l-3.5 3.5" />
  </Svg>
)

export const Warn = ({ size = 16, style }: { size?: number; style?: React.CSSProperties }) => (
  <Svg size={size} style={style}>
    <path d="M8 2l6.5 11.5h-13z" />
    <path d="M8 6.5v3M8 11.6v.1" />
  </Svg>
)

export const Lock = ({ size = 12, className, sw = 1.7 }: { size?: number; className?: string; sw?: number }) => (
  <Svg size={size} sw={sw} className={className}>
    <rect x="3" y="7" width="10" height="7" rx="2" />
    <path d="M5.5 7V5a2.5 2.5 0 015 0v2" />
  </Svg>
)

export const Book = ({ size = 13, full = true }: { size?: number; full?: boolean }) => (
  <Svg size={size}>
    <path d="M4 2.5h7.5v11H4a1.5 1.5 0 01-1.5-1.5V4A1.5 1.5 0 014 2.5z" />
    {full && <path d="M2.5 11.5A1.5 1.5 0 014 10h7.5" />}
  </Svg>
)

/** A workspace's coloured square with its letter. */
export const Square = ({ w, style }: { w: Pick<Workspace, 'q' | 'ab'>; style?: React.CSSProperties }) => (
  <span className={cx('wsq', w.q)} style={style} aria-hidden>
    {w.ab}
  </span>
)

/** Rule text, with its values in chips (<em>). */
export const RichText = ({ r }: { r: Rich }) => (
  <>
    {r.map((x, i) =>
      typeof x === 'string' ? (
        x
      ) : (
        <em key={i} className={x.mono ? 'mono' : undefined}>
          {x.em}
        </em>
      ),
    )}
  </>
)
