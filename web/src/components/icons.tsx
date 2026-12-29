// The main window's icons, drawn exactly as in the approved design: thin
// 16-unit strokes in currentColor. Inline SVG keeps them crisp and tiny.
import type { ReactNode } from 'react'

function I({ s = 16, w = 1.6, children, className }: { s?: number; w?: number; children: ReactNode; className?: string }) {
  return (
    <svg className={className} width={s} height={s} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={w} aria-hidden="true">
      {children}
    </svg>
  )
}
type P = { s?: number; className?: string }

export const Plus = (p: P) => <I {...p}><path d="M8 3v10M3 8h10" /></I>
export const SearchIc = (p: P) => <I {...p}><circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5L14 14" /></I>
export const Close = (p: P) => <I {...p}><path d="M4 4l8 8M12 4l-8 8" /></I>
export const Menu = (p: P) => <I s={18} {...p}><path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h7" /></I>
export const Moon = (p: P) => <I w={1.5} {...p}><path d="M13.5 9.5A5.5 5.5 0 016.5 2.5a5.5 5.5 0 107 7z" /></I>
export const Gear = (p: P) => <I w={1.5} {...p}><circle cx="8" cy="8" r="2" /><path d="M6.9 1.8h2.2l.35 1.75 1.2.7 1.7-.58 1.1 1.9-1.35 1.18v1.4l1.35 1.18-1.1 1.9-1.7-.58-1.2.7-.35 1.75H6.9l-.35-1.75-1.2-.7-1.7.58-1.1-1.9L3.9 8.7V7.3L2.55 6.12l1.1-1.9 1.7.58 1.2-.7z" /></I>
export const Sun = (p: P) => <I w={1.5} {...p}><circle cx="8" cy="8" r="2.8" /><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1" /></I>
export const Screen = (p: P) => <I w={1.5} {...p}><rect x="2" y="3" width="12" height="8.5" rx="1.5" /><path d="M6 14h4" /></I>
export const UpDown = (p: P) => <I s={14} w={1.6} {...p}><path d="M5 6.5L8 3.5l3 3M5 9.5l3 3 3-3" /></I>
export const Pulse = (p: P) => <I w={1.5} {...p}><path d="M1.5 8h3l2-5 3 10 2-5h3" /></I>
export const SignOut = (p: P) => <I w={1.5} {...p}><path d="M6.5 2.5h-3v11h3M10 5l3 3-3 3M13 8H6" /></I>
export const Trash = (p: P) => <I s={14} w={1.5} {...p}><path d="M2.5 4.5h11M6.5 4.5V3h3v1.5M4 4.5l.7 9h6.6l.7-9" /></I>
export const ChevR = (p: P) => <I s={12} w={1.8} {...p}><path d="M6 3.5L10.5 8 6 12.5" /></I>
export const ChevL = (p: P) => <I s={12} w={1.8} {...p}><path d="M10 3.5L5.5 8 10 12.5" /></I>
export const ChevD = (p: P) => <I s={10} w={2} className={'dn ' + (p.className ?? '')}><path d="M4 6l4 4 4-4" /></I>
export const Doc = (p: P) => <I s={15} w={1.5} {...p}><path d="M3 2.5h6l4 4v7H3z" /><path d="M9 2.5v4h4" /></I>
/** Thinking: a small dot, so the rail reads as a line of thought. */
export const Spark = (p: P) => <I s={15} {...p}><circle cx="8" cy="8" r="2.4" fill="currentColor" stroke="none" /></I>
export const Term = (p: P) => <I s={15} w={1.5} {...p}><path d="M2.5 4l3.5 4-3.5 4M8 12h5.5" /></I>
export const Pencil = (p: P) => <I s={15} w={1.5} {...p}><path d="M11 2.5l2.5 2.5L6 12.5H3.5V10z" /></I>
export const Folder = (p: P) => <I s={15} w={1.5} {...p}><path d="M2 4h4l1.5 1.5H14v7H2z" /></I>
export const Globe = (p: P) => <I s={15} w={1.5} {...p}><circle cx="8" cy="8" r="5.5" /><path d="M2.5 8h11M8 2.5c-2 2.8-2 8.2 0 11M8 2.5c2 2.8 2 8.2 0 11" /></I>
export const Wrench = (p: P) => <I s={15} w={1.5} {...p}><path d="M10.5 2.5a3 3 0 00-2.9 3.8L2.8 11.1a1.2 1.2 0 001.7 1.7l4.8-4.8a3 3 0 003.8-2.9l-1.6 1.6-1.9-.4-.4-1.9z" /></I>
export const Alert = (p: P) => <I s={15} w={1.5} {...p}><circle cx="8" cy="8" r="5.8" /><path d="M8 5v3.6M8 10.8v.2" /></I>
export const Check = (p: P) => <I s={14} w={2} {...p}><path d="M3.5 8.5l3 3 6-7" /></I>
export const Copy = (p: P) => <I s={15} w={1.5} {...p}><rect x="5.5" y="5.5" width="8" height="8" rx="1.8" /><path d="M10.5 5.5V4a1.5 1.5 0 00-1.5-1.5H4A1.5 1.5 0 002.5 4v5A1.5 1.5 0 004 10.5h1.5" /></I>
export const Retry = (p: P) => <I s={15} w={1.5} {...p}><path d="M2.8 8a5.2 5.2 0 109.4-3" /><path d="M12.7 2.2V5h-2.8" /></I>
export const Fold = (p: P) => <I w={1.5} {...p}><path d="M4.5 2.5L8 5.5l3.5-3M4.5 13.5L8 10.5l3.5 3M2.5 8h11" /></I>
export const Out = (p: P) => <I s={14} w={1.5} {...p}><path d="M9.5 2.5h4v4M13.5 2.5L7.5 8.5M12 9.5v4H2.5V4h4" /></I>
export const Attach = (p: P) => <I w={1.5} {...p}><path d="M13 7.5l-5.2 5.2a3.2 3.2 0 01-4.5-4.5L8.8 2.7a2.1 2.1 0 013 3L6.3 11.2a1 1 0 01-1.5-1.5L9.7 4.9" /></I>
export const Send = (p: P) => <I w={2} {...p}><path d="M8 13V3M3.5 7.5L8 3l4.5 4.5" /></I>
export const Stop = ({ s = 12 }: P) => (
  <svg width={s} height={s} viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2" width="12" height="12" rx="2.5" fill="currentColor" /></svg>
)
export const Branch = (p: P) => <I s={13} {...p}><circle cx="4.5" cy="3.5" r="1.6" /><circle cx="4.5" cy="12.5" r="1.6" /><circle cx="11.5" cy="5.5" r="1.6" /><path d="M4.5 5v6M11.5 7c0 3-7 2-7 4" /></I>
export const Merged = (p: P) => (
  <I s={14} {...p}><circle cx="4" cy="3.5" r="1.6" /><circle cx="4" cy="12.5" r="1.6" /><circle cx="12" cy="8" r="1.6" /><path d="M4 5v6M4 5.5c0 2.5 2 2.5 6.4 2.5" /></I>
)
export const People = (p: P) => (
  <I s={14} w={1.5} {...p}><circle cx="5.5" cy="6" r="2.2" /><circle cx="11" cy="6.5" r="1.8" /><path d="M1.8 13c.5-2.2 2-3.2 3.7-3.2S8.7 10.8 9.2 13M9.6 9.8c1.9-.4 3.9.4 4.6 3.2" /></I>
)
export const Bubble = (p: P) => <I s={14} w={1.5} {...p}><path d="M2.5 3.5h11v7.5H7l-3 2.5V11H2.5z" /></I>
export const PrIcon = (p: P) => (
  <I s={14} {...p}><circle cx="4" cy="3.5" r="1.6" /><circle cx="4" cy="12.5" r="1.6" /><circle cx="12" cy="12.5" r="1.6" /><path d="M4 5v6M12 11V7.5c0-2-1-3-3-3H7" /><path d="M8.5 3L7 4.5 8.5 6" /></I>
)
export const GitHub = ({ s = 14 }: P) => (
  <svg width={s} height={s} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
    <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38v-1.34c-2.23.48-2.7-1.07-2.7-1.07-.36-.92-.89-1.17-.89-1.17-.73-.5.06-.49.06-.49.8.06 1.23.83 1.23.83.71 1.22 1.87.87 2.33.66.07-.52.28-.87.5-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 014 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48v2.2c0 .21.15.46.55.38A8 8 0 0016 8c0-4.42-3.58-8-8-8z" />
  </svg>
)
// Design mode.
export const Palette = (p: P) => <I w={1.5} {...p}><path d="M8 2a6 6 0 100 12c.9 0 1.3-.6 1.3-1.2 0-.8-.7-1.1-.7-1.8 0-.6.5-1 1.1-1H11a3 3 0 003-3C14 4.4 11.3 2 8 2z" /><circle cx="5" cy="7" r=".9" /><circle cx="7.5" cy="4.8" r=".9" /><circle cx="10.6" cy="5.6" r=".9" /></I>
export const Cursor = (p: P) => <I w={1.5} {...p}><path d="M3.5 2.5l8.5 5-3.8.9-1.6 3.6z" /></I>
export const Hand = (p: P) => <I w={1.5} {...p}><path d="M5.5 8V3.8a1 1 0 012 0V7.5M7.5 7V2.8a1 1 0 012 0V7.5M9.5 7.2V3.8a1 1 0 012 0v5.4c0 2.6-1.8 4.3-4.1 4.3-1.6 0-2.6-.7-3.5-2L2.7 9.2a1 1 0 011.6-1.2L5.5 9.5" /></I>
export const Layers = (p: P) => <I w={1.5} {...p}><path d="M8 2.5l5.5 3-5.5 3-5.5-3zM2.5 8.3L8 11.3l5.5-3M2.5 11L8 14l5.5-3" /></I>
export const Sliders = (p: P) => <I w={1.5} {...p}><path d="M3 4.5h10M3 11.5h10" /><circle cx="6" cy="4.5" r="1.6" /><circle cx="10.5" cy="11.5" r="1.6" /></I>
export const Clock = (p: P) => <I w={1.5} {...p}><circle cx="8" cy="8" r="5.5" /><path d="M8 5v3l2 1.5" /></I>
export const Publish = (p: P) => <I {...p}><path d="M8 10.5v-8M4.5 6L8 2.5 11.5 6M3 10v3.5h10V10" /></I>
export const Download = (p: P) => <I w={1.5} {...p}><path d="M8 2.5v8M4.5 7L8 10.5 11.5 7M3 13.5h10" /></I>
export const Link = (p: P) => <I w={1.5} {...p}><path d="M6.8 9.2a2.6 2.6 0 003.7 0l2-2a2.6 2.6 0 00-3.7-3.7l-.8.8M9.2 6.8a2.6 2.6 0 00-3.7 0l-2 2a2.6 2.6 0 003.7 3.7l.8-.8" /></I>
export const Star = (p: P) => <I w={1.5} {...p}><path d="M8 2.3l1.7 3.6 3.9.5-2.9 2.7.8 3.9L8 11.1 4.5 13l.8-3.9-2.9-2.7 3.9-.5z" /></I>
export const Text = (p: P) => <I w={1.6} {...p}><path d="M3.5 4V3h9v1M8 3v10M6 13h4" /></I>
export const Square = (p: P) => <I w={1.5} {...p}><rect x="3" y="3" width="10" height="10" rx="2" /></I>
export const Note = (p: P) => <I w={1.5} {...p}><path d="M3 3h10v6.5L9.5 13H3z" /><path d="M9.5 13V9.5H13" /></I>
export const Grid = (p: P) => <I w={1.4} {...p}><path d="M2.5 6h11M2.5 10h11M6 2.5v11M10 2.5v11" /></I>
export const PanelLeft = (p: P) => <I s={15} w={1.5} {...p}><rect x="2" y="2.5" width="12" height="11" rx="2" /><path d="M6 2.5v11" /></I>
