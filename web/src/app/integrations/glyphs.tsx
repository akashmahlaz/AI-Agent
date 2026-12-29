import type { ReactNode } from 'react'
import type { Glyph as GlyphId } from './integrations.data'

// The tools' marks as the design draws them: drawn shapes, never logos.

const PATHS: Record<GlyphId, { sw?: number; cap?: boolean; join?: boolean; body: ReactNode }> = {
  gh: { body: <><circle cx="4.5" cy="3.5" r="1.6" /><circle cx="4.5" cy="12.5" r="1.6" /><circle cx="11.5" cy="5.5" r="1.6" /><path d="M4.5 5.1v5.8M11.5 7.1c0 2.6-2.4 3-7 3.8" /></> },
  gl2: { body: <><circle cx="4" cy="3.5" r="1.6" /><circle cx="4" cy="12.5" r="1.6" /><circle cx="12" cy="12.5" r="1.6" /><path d="M4 5.1v5.8M12 10.9V6.5a2 2 0 00-2-2H7.5M9 3l-1.5 1.5L9 6" /></> },
  sl: { cap: true, body: <path d="M6 2.5l-1.5 11M11.5 2.5L10 13.5M2.8 6h11M2.2 10.2h11" /> },
  tm: { join: true, body: <><path d="M1.8 3h8v5.5H5.5L3.2 10.4V8.5H1.8z" /><path d="M10.8 5.5h3.4v5h-1.3v1.8l-2.2-1.8H7.2V9.6" /></> },
  li: { cap: true, body: <path d="M2.5 9.5l4 4M2.3 6.4l7.3 7.3M3.8 3.8l8.4 8.4M6.6 2.4l7 7" /> },
  ji: { join: true, body: <><path d="M2.5 4.5h11v2a1.5 1.5 0 000 3v2h-11v-2a1.5 1.5 0 000-3z" /><path d="M9.5 4.8v.9M9.5 7.5v1M9.5 10.3v.9" /></> },
  se: { body: <><circle cx="8" cy="8" r="5" /><circle cx="8" cy="8" r="1.6" /><path d="M8 1.5V3.5M8 12.5v2M1.5 8h2M12.5 8h2" /></> },
  dd: { join: true, body: <><rect x="2" y="2.5" width="12" height="11" rx="2" /><path d="M4.5 10.5l2.2-2.6 2 1.6 2.8-3.6" /></> },
  pd: { join: true, body: <><path d="M4 11.5V7.2a4 4 0 018 0v4.3l1 1H3z" /><path d="M6.6 14h2.8" /></> },
  ok2: { sw: 2.6, body: <circle cx="8" cy="8" r="4.6" /> },
  gw: { body: <><rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1.2" /><rect x="9" y="2.5" width="4.5" height="4.5" rx="1.2" /><rect x="2.5" y="9" width="4.5" height="4.5" rx="1.2" /><circle cx="11.25" cy="11.25" r="2.25" /></> },
  en: { join: true, body: <><path d="M8 1.8l6 6.2-6 6.2L2 8z" /><path d="M8 5.2L10.8 8 8 10.8 5.2 8z" /></> },
  ve: { join: true, body: <path d="M8 3l6 10H2z" /> },
  ne: { join: true, body: <><path d="M8 2l6 6-6 6-6-6z" /><path d="M5 8h6M8 5v6" /></> },
  aw: { cap: true, join: true, body: <><path d="M4.8 10.5a2.6 2.6 0 01.3-5.2 3.4 3.4 0 016.5.8 2.2 2.2 0 01-.2 4.4z" /><path d="M5 13h6" /></> },
  wh: { cap: true, body: <><path d="M6.8 9.2a2.6 2.6 0 003.7 0l2.1-2.1a2.6 2.6 0 00-3.7-3.7L8 4.3" /><path d="M9.2 6.8a2.6 2.6 0 00-3.7 0L3.4 8.9a2.6 2.6 0 003.7 3.7l.9-.9" /></> },
}

export function GlyphIcon({ id, size = 18 }: { id: GlyphId; size?: number }) {
  const g = PATHS[id] ?? PATHS.wh
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={g.sw ?? 1.5}
      strokeLinecap={g.cap ? 'round' : undefined}
      strokeLinejoin={g.join ? 'round' : undefined}
      aria-hidden
    >
      {g.body}
    </svg>
  )
}

/** The glyph in its coloured tile (.gl). */
export const Gl = ({ id, size }: { id: GlyphId; size?: number }) => (
  <span className={'gl ' + id}>
    <GlyphIcon id={id} size={size} />
  </span>
)

export const CHECK = (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <path d="M3.5 8.5l3 3 6-7" />
  </svg>
)
export const CROSS13 = (
  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <path d="M4 4l8 8M12 4l-8 8" />
  </svg>
)
