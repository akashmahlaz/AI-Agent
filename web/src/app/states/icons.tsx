// The states' icons, drawn as in the design: 16-unit strokes in currentColor,
// each with the design's own size and stroke width.
import type { CSSProperties } from 'react'

type Def = { w: number; s: number; d: React.ReactNode }
const sv = (d: React.ReactNode, w = 1.6, s = 16): Def => ({ w, s, d })

const DEFS = {
  plus: sv(<><path d="M8 3v10M3 8h10" /></>),
  x: sv(<><path d="M4 4l8 8M12 4l-8 8" /></>),
  check: sv(<><path d="M3.5 8.5l3 3 6-7" /></>, 2, 15),
  search: sv(<><circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5L14 14" /></>, 1.6, 15),
  chev: sv(<><path d="M4.5 6.5L8 10l3.5-3.5" /></>, 1.6, 14),
  chevr: sv(<><path d="M6 3.5L10.5 8 6 12.5" /></>, 1.8, 12),
  chevl: sv(<><path d="M10 3.5L5.5 8l4.5 4.5" /></>, 1.8, 12),
  inbox: sv(<><path d="M2.5 9.5l1.6-5.2A1 1 0 015.1 3.5h5.8a1 1 0 011 .8l1.6 5.2v3a1 1 0 01-1 1h-9a1 1 0 01-1-1z" /><path d="M2.5 9.5h3l1 1.5h3l1-1.5h3" /></>, 1.5),
  board: sv(<><rect x="2.5" y="2.5" width="11" height="11" rx="2" /><path d="M6.2 2.5v11M9.8 2.5v11" /></>, 1.5),
  bolt: sv(<><path d="M8.8 1.8L3.5 9h4l-.8 5.2L12.5 7h-4z" /></>, 1.5),
  chart: sv(<><path d="M2.5 13.5h11M4.5 11V8M8 11V4.5M11.5 11V6.5" /></>, 1.5),
  moon: sv(<><path d="M13.5 9.5A5.5 5.5 0 016.5 2.5a5.5 5.5 0 107 7z" /></>, 1.5),
  gear: sv(<><circle cx="8" cy="8" r="2.2" /><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" /></>, 1.5),
  menu: sv(<><path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h7" /></>, 1.6, 18),
  file: sv(<><path d="M3 2.5h6l4 4v7H3z" /><path d="M9 2.5v4h4" /></>, 1.5, 15),
  edit: sv(<><path d="M11 2.5l2.5 2.5L6 12.5H3.5V10z" /></>, 1.5, 15),
  term: sv(<><path d="M2.5 4l3.5 4-3.5 4M8 12h5.5" /></>, 1.5, 15),
  alert: sv(<><path d="M8 2.2l6.2 11H1.8z" /><path d="M8 6.5v3M8 11.6v.1" /></>, 1.6, 17),
  clock: sv(<><circle cx="8" cy="8" r="5.8" /><path d="M8 4.8V8l2.2 1.4" /></>, 1.6, 16),
  shield: sv(<><path d="M8 1.8l5 1.9v4c0 3.2-2.2 5.4-5 6.5-2.8-1.1-5-3.3-5-6.5v-4z" /><path d="M5.8 8l1.6 1.6 2.9-3.1" /></>, 1.5, 15),
  refresh: sv(<><path d="M13 4.5V2.2M13 4.5h-2.3" /><path d="M13 4.5A5.5 5.5 0 102.5 8" /></>, 1.6, 14),
  branch: sv(<><circle cx="4.5" cy="3.5" r="1.6" /><circle cx="4.5" cy="12.5" r="1.6" /><circle cx="11.5" cy="5.5" r="1.6" /><path d="M4.5 5v6M11.5 7c0 2.5-2 3-5.5 3.6" /></>, 1.5, 14),
  merge: sv(<><circle cx="4" cy="3.5" r="1.6" /><circle cx="4" cy="12.5" r="1.6" /><circle cx="12" cy="8" r="1.6" /><path d="M4 5v6M4 5.5c0 2.5 2 2.5 6.4 2.5" /></>, 1.6, 14),
  pr: sv(<><circle cx="4" cy="3.5" r="1.6" /><circle cx="4" cy="12.5" r="1.6" /><circle cx="12" cy="12.5" r="1.6" /><path d="M4 5v6M12 11V7.5c0-2-1-3-3-3H7" /><path d="M8.5 3L7 4.5 8.5 6" /></>, 1.6, 14),
  unlink: sv(<><path d="M6.5 9.5l-1.7 1.7a2.1 2.1 0 01-3-3L3.5 6.5M9.5 6.5l1.7-1.7a2.1 2.1 0 013 3L12.5 9.5M2 2l12 12" /></>, 1.6, 17),
  link: sv(<><path d="M6.8 9.2l2.4-2.4M5.6 7.2L4.3 8.5a2.4 2.4 0 003.4 3.4l1.3-1.3M10.4 8.8l1.3-1.3a2.4 2.4 0 00-3.4-3.4L7 5.4" /></>, 1.6, 17),
  key: sv(<><circle cx="5.5" cy="10.5" r="3" /><path d="M7.7 8.3L13.5 2.5M11.5 4.5l1.6 1.6M9.8 6.2l1.2 1.2" /></>, 1.6, 16),
  lock: sv(<><rect x="3" y="7" width="10" height="7" rx="1.6" /><path d="M5.5 7V5a2.5 2.5 0 015 0v2" /></>, 1.6, 14),
  eye: sv(<><path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z" /><circle cx="8" cy="8" r="2" /></>, 1.5, 16),
  cloud: sv(<><path d="M4.5 12.5a3 3 0 01-.4-6 4 4 0 017.7-.9 3.2 3.2 0 01.2 6.9z" /></>, 1.5, 20),
  laptop: sv(<><rect x="3" y="3.5" width="10" height="7" rx="1" /><path d="M1.5 12.5h13" /></>, 1.5, 20),
  wifioff: sv(<><path d="M2 2l12 12M5.2 8.6a4 4 0 015.6 0M2.8 6.1a7.3 7.3 0 012.6-1.6M13.2 6.1a7.3 7.3 0 00-4.4-2M8 11.6v.1" /></>, 1.6, 16),
  wifi: sv(<><path d="M5.2 8.6a4 4 0 015.6 0M2.8 6.1a7.4 7.4 0 0110.4 0M8 11.6v.1" /></>, 1.6, 16),
  play: sv(<><path d="M5 3.5v9l7-4.5z" /></>, 1.5, 14),
  team: sv(<><circle cx="6" cy="6" r="2.2" /><circle cx="11.2" cy="6.6" r="1.7" /><path d="M2.2 13c.5-2.2 2-3.4 3.8-3.4S9.3 10.8 9.8 13M10.2 9.7c1.6 0 2.9.9 3.4 3" /></>, 1.4, 14),
  clip: sv(<><path d="M13 7.5l-5 5a3.2 3.2 0 01-4.5-4.5l5.4-5.4a2.1 2.1 0 013 3L6.6 11a1 1 0 01-1.5-1.5L10 4.6" /></>, 1.4, 15),
  up: sv(<><path d="M8 13V3.5M3.8 7.5L8 3.3l4.2 4.2" /></>, 1.8, 16),
}
export type IconName = keyof typeof DEFS | 'gh'

/** One icon. `size` overrides the design size (the composer draws some smaller). */
export function Icon({ n, className, style, size }: { n: IconName; className?: string; style?: CSSProperties; size?: number }) {
  if (n === 'gh')
    return (
      <svg width={size ?? 14} height={size ?? 14} viewBox="0 0 16 16" fill="currentColor" className={className} style={style} aria-hidden="true">
        <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38v-1.34c-2.23.48-2.7-1.07-2.7-1.07-.36-.92-.89-1.17-.89-1.17-.73-.5.06-.49.06-.49.8.06 1.23.83 1.23.83.71 1.22 1.87.87 2.33.66.07-.52.28-.87.5-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 014 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48v2.2c0 .21.15.46.55.38A8 8 0 0016 8c0-4.42-3.58-8-8-8z" />
      </svg>
    )
  const { w, s, d } = DEFS[n]
  return (
    <svg width={size ?? s} height={size ?? s} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" className={className} style={style} aria-hidden="true">
      {d}
    </svg>
  )
}
