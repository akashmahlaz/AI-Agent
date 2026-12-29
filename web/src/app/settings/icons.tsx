// The settings icons, drawn exactly as in the design.
import type { ReactNode, SVGProps } from 'react'

type P = SVGProps<SVGSVGElement> & { s?: number; w?: number }
export const Svg = ({ s = 15, w = 1.5, children, ...r }: P & { children: ReactNode }) => (
  <svg width={s} height={s} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={w} aria-hidden {...r}>
    {children}
  </svg>
)

export const GH_PATH =
  'M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38v-1.34c-2.23.48-2.7-1.07-2.7-1.07-.36-.92-.89-1.17-.89-1.17-.73-.5.06-.49.06-.49.8.06 1.23.83 1.23.83.71 1.22 1.87.87 2.33.66.07-.52.28-.87.5-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 014 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48v2.2c0 .21.15.46.55.38A8 8 0 0016 8c0-4.42-3.58-8-8-8z'

export const GitHub = ({ s = 15, ...r }: P) => (
  <svg width={s} height={s} viewBox="0 0 16 16" fill="currentColor" aria-hidden {...r}>
    <path d={GH_PATH} />
  </svg>
)
export const Menu = (p: P) => <Svg s={18} w={1.6} {...p}><path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h7" /></Svg>
export const Back = (p: P) => <Svg s={16} w={1.7} {...p}><path d="M10 3.5L5.5 8l4.5 4.5" /></Svg>
export const Person = (p: P) => <Svg {...p}><circle cx="8" cy="5.5" r="2.8" /><path d="M2.5 14c.7-3 2.9-4.5 5.5-4.5s4.8 1.5 5.5 4.5" /></Svg>
export const Bell = (p: P) => <Svg {...p}><path d="M4 11V7a4 4 0 018 0v4l1.5 1.5h-11zM6.5 14h3" /></Svg>
export const Team = (p: P) => <Svg {...p}><circle cx="5.5" cy="6" r="2.2" /><circle cx="11" cy="6.5" r="1.8" /><path d="M1.8 13c.5-2.2 2-3.2 3.7-3.2S8.7 10.8 9.2 13M9.6 9.8c1.9-.4 3.9.4 4.6 3.2" /></Svg>
export const Route = (p: P) => <Svg {...p}><circle cx="3.5" cy="4" r="1.8" /><circle cx="3.5" cy="12" r="1.8" /><circle cx="12.5" cy="8" r="1.8" /><path d="M5.3 4.3c3 .3 3.2 3.4 5.4 3.6M5.3 11.7c3-.3 3.2-3.4 5.4-3.6" /></Svg>
export const Key = (p: P) => <Svg {...p}><circle cx="5" cy="11" r="2.8" /><path d="M7 9l6-6M11 5l1.6 1.6M9.5 6.5l1.4 1.4" /></Svg>
export const Card = (p: P) => <Svg {...p}><rect x="1.8" y="3.5" width="12.4" height="9" rx="2" /><path d="M1.8 6.5h12.4M4.5 10h2.5" /></Svg>
export const Bars = (p: P) => <Svg {...p}><path d="M2.5 13.5h11M4.5 11V8M8 11V4.5M11.5 11V6.5" /></Svg>
export const Warn = (p: P) => <Svg w={1.6} {...p}><path d="M8 2l6.5 11.5h-13z" /><path d="M8 6.5v3M8 11.6v.1" /></Svg>
export const Shield = (p: P) => <Svg {...p}><path d="M8 1.8l5 2v4c0 3.2-2.2 5.4-5 6.4-2.8-1-5-3.2-5-6.4v-4z" /></Svg>
export const Doc = (p: P) => <Svg {...p}><path d="M3.5 2h6l3 3v9h-9z" /><path d="M9.5 2v3h3M5.5 8.5h5M5.5 11h3.5" /></Svg>
export const Spark = (p: P) => <Svg {...p}><path d="M8 1.8l1.6 4.6 4.6 1.6-4.6 1.6L8 14.2l-1.6-4.6L1.8 8l4.6-1.6z" /></Svg>
export const Check = (p: P) => <Svg s={14} w={2} {...p}><path d="M3.5 8.5l3 3 6-7" /></Svg>
export const Plus = (p: P) => <Svg s={12} w={1.8} {...p}><path d="M8 3v10M3 8h10" /></Svg>
export const Pulse = (p: P) => <Svg s={14} w={1.6} {...p}><path d="M2 8h3l2-4.5 2.5 9L11.5 8H14" /></Svg>
export const Repo = (p: P) => <Svg {...p}><path d="M3.5 2.5h8a1 1 0 011 1v10h-8a1 1 0 01-1-1zM3.5 11.5h9" /></Svg>
export const Mail = (p: P) => <Svg s={14} w={1.6} stroke="#fff" {...p}><path d="M2.5 4.5h11v7h-11zM2.5 4.5L8 9l5.5-4.5" /></Svg>
export const Trash = (p: P) => <Svg s={16} w={1.6} {...p}><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 9h5.6l.7-9" /></Svg>
export const Passkey = (p: P) => <Svg s={16} {...p}><circle cx="6" cy="5" r="2.6" /><path d="M1.8 13.5c.5-2.6 2.2-4 4.2-4 1 0 1.9.3 2.6.9M11.5 8.5a1.8 1.8 0 110 3.6 1.8 1.8 0 010-3.6zM11.5 12v2.5M11.5 13.5h1.2" /></Svg>
export const DEVICE_PATHS = {
  mac: <path d="M2.5 4h11v7h-11zM1 12.5h14" />,
  phone: (
    <>
      <rect x="4.5" y="1.8" width="7" height="12.4" rx="1.8" />
      <path d="M7.2 12h1.6" />
    </>
  ),
  win: (
    <>
      <rect x="2" y="3" width="12" height="8" rx="1.2" />
      <path d="M5.5 13.5h5" />
    </>
  ),
}
export const Device = ({ kind, ...p }: P & { kind: keyof typeof DEVICE_PATHS }) => <Svg s={16} {...p}>{DEVICE_PATHS[kind]}</Svg>
