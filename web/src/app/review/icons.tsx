// The review screen's icons, drawn exactly as in the design.
import type { SVGProps } from 'react'

type P = SVGProps<SVGSVGElement> & { s?: number }
const line = (s: number, w: number, rest: SVGProps<SVGSVGElement>) => ({
  width: s,
  height: s,
  viewBox: '0 0 16 16',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: w,
  'aria-hidden': true,
  ...rest,
})

export const Menu = ({ s = 18, ...r }: P) => (
  <svg {...line(s, 1.6, r)}><path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h7" /></svg>
)
export const Back = ({ s = 16, ...r }: P) => (
  <svg {...line(s, 1.7, r)}><path d="M10 3.5L5.5 8l4.5 4.5" /></svg>
)
export const ListIc = ({ s = 14, ...r }: P) => (
  <svg {...line(s, 1.6, r)}><path d="M2.5 4h11M2.5 8h11M2.5 12h7" /></svg>
)
/** Pull request, with or without the arrow. */
export const PullIc = ({ s = 14, arrow = true, ...r }: P & { arrow?: boolean }) => (
  <svg {...line(s, 1.6, r)}>
    <circle cx="4" cy="3.5" r="1.6" />
    <circle cx="4" cy="12.5" r="1.6" />
    <circle cx="12" cy="12.5" r="1.6" />
    <path d="M4 5v6M12 11V7.5c0-2-1-3-3-3H7" />
    {arrow && <path d="M8.5 3L7 4.5 8.5 6" />}
  </svg>
)
export const SummaryIc = ({ s = 14, ...r }: P) => (
  <svg {...line(s, 1.5, r)}><path d="M3 3.5h10M3 8h10M3 12.5h6" /></svg>
)
export const Check = ({ s = 14, w = 1.7, ...r }: P & { w?: number }) => (
  <svg {...line(s, w, r)}><path d="M3.5 8.5l3 3 6-7" /></svg>
)
export const FileIc = ({ s = 14, ...r }: P) => (
  <svg {...line(s, 1.5, r)}><path d="M3 2.5h6l4 4v7H3z" /><path d="M9 2.5v4h4" /></svg>
)
export const Folder = ({ s = 12, ...r }: P) => (
  <svg {...line(s, 1.5, r)}><path d="M2 4.5h4l1.5 1.5H14v6.5H2z" /></svg>
)
export const Chevron = ({ s = 12, ...r }: P) => (
  <svg {...line(s, 1.8, r)}><path d="M6 3.5L10.5 8 6 12.5" /></svg>
)
export const PlusIc = ({ s = 11, ...r }: P) => (
  <svg {...line(s, 2.4, r)}><path d="M8 3v10M3 8h10" /></svg>
)
export const Branch = ({ s = 13, ...r }: P) => (
  <svg {...line(s, 1.6, r)}>
    <circle cx="4.5" cy="3.5" r="1.6" />
    <circle cx="4.5" cy="12.5" r="1.6" />
    <circle cx="11.5" cy="5.5" r="1.6" />
    <path d="M4.5 5v6M11.5 7c0 3-7 2-7 4" />
  </svg>
)
export const Down = ({ s = 10, ...r }: P) => (
  <svg {...line(s, 2, r)}><path d="M4 6l4 4 4-4" /></svg>
)
export const Warn = ({ s = 15, ...r }: P) => (
  <svg {...line(s, 1.7, r)}><path d="M8 2l6.5 11.5h-13z" /><path d="M8 6.5v3M8 11.6v.1" /></svg>
)
export const Cross = ({ s = 15, ...r }: P) => (
  <svg {...line(s, 2, r)}><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" /></svg>
)
export const Copy = ({ s = 14, ...r }: P) => (
  <svg {...line(s, 1.5, r)}><rect x="5" y="5" width="8.5" height="8.5" rx="2" /><path d="M3 10.5V4a1.5 1.5 0 011.5-1.5H11" /></svg>
)
export const GitHub = ({ s = 13, ...r }: P) => (
  <svg width={s} height={s} viewBox="0 0 16 16" fill="currentColor" aria-hidden {...r}>
    <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38v-1.34c-2.23.48-2.7-1.07-2.7-1.07-.36-.92-.89-1.17-.89-1.17-.73-.5.06-.49.06-.49.8.06 1.23.83 1.23.83.71 1.22 1.87.87 2.33.66.07-.52.28-.87.5-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 014 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48v2.2c0 .21.15.46.55.38A8 8 0 0016 8c0-4.42-3.58-8-8-8z" />
  </svg>
)
