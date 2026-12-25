// The palette's 14px icons, as the design draws them.
import type { ReactNode } from 'react'
import { MergedIc, Svg } from '@/app/board/team-base'

export type IconKey =
  | 'task' | 'run' | 'ready' | 'need' | 'merged' | 'repo' | 'set' | 'shield' | 'cmd' | 'plus'
  | 'ws' | 'moon' | 'inbox' | 'board' | 'chart' | 'pr' | 'stop' | 'share' | 'user' | 'back'

const s14 = (w: number, children: ReactNode) => (
  <Svg s={14} w={w}>
    {children}
  </Svg>
)

export const I: Record<IconKey, ReactNode> = {
  task: s14(1.5, <><path d="M3 2.5h6l4 4v7H3z" /><path d="M9 2.5v4h4" /></>),
  run: <span className="spin" style={{ width: 12, height: 12 }} />,
  ready: <span className="dotg" style={{ width: 7, height: 7 }} />,
  need: <span style={{ width: 7, height: 7, borderRadius: '50%', background: '#ff7a59', display: 'block' }} />,
  merged: <MergedIc />,
  repo: s14(1.5, <><path d="M3.5 2.5h8a1 1 0 011 1v9.5h-8a1 1 0 01-1-1z" /><path d="M3.5 12a1 1 0 011-1h8" /></>),
  set: s14(1.5, <><circle cx="8" cy="8" r="2.2" /><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" /></>),
  shield: s14(1.5, <path d="M8 1.8l5 2v4c0 3-2.2 5.2-5 6.4-2.8-1.2-5-3.4-5-6.4v-4z" />),
  cmd: s14(1.6, <path d="M5 4l4 4-4 4M9.5 12H13" />),
  plus: s14(1.8, <path d="M8 3v10M3 8h10" />),
  ws: s14(1.6, <path d="M5 6l3-3 3 3M5 10l3 3 3-3" />),
  moon: s14(1.5, <path d="M13.5 9.5A5.5 5.5 0 016.5 2.5a5.5 5.5 0 107 7z" />),
  inbox: s14(1.5, <><path d="M2 9.5l1.8-5.2c.2-.5.6-.8 1.1-.8h6.2c.5 0 .9.3 1.1.8L14 9.5v3a1 1 0 01-1 1H3a1 1 0 01-1-1z" /><path d="M2 9.5h3.5l1 1.5h3l1-1.5H14" /></>),
  board: s14(1.5, <><rect x="2" y="2.5" width="3.4" height="11" rx="1" /><rect x="6.3" y="2.5" width="3.4" height="7" rx="1" /><rect x="10.6" y="2.5" width="3.4" height="9" rx="1" /></>),
  chart: s14(1.5, <path d="M2.5 13.5h11M4.5 11V8M8 11V4.5M11.5 11V6.5" />),
  pr: s14(1.6, <><circle cx="4" cy="3.5" r="1.6" /><circle cx="4" cy="12.5" r="1.6" /><circle cx="12" cy="12.5" r="1.6" /><path d="M4 5v6M12 11V7.5c0-2-1-3-3-3H7" /><path d="M8.5 3L7 4.5 8.5 6" /></>),
  stop: (
    <Svg s={14} fill>
      <rect x="4" y="4" width="8" height="8" rx="1.5" />
    </Svg>
  ),
  share: s14(1.5, <path d="M8 2v8M5 5l3-3 3 3M3 9v4h10V9" />),
  user: s14(1.6, <><circle cx="8" cy="5.5" r="2.6" /><path d="M3 13.5c.7-2.6 2.6-3.8 5-3.8s4.3 1.2 5 3.8" /></>),
  back: (
    <Svg s={12} w={1.8}>
      <path d="M10 3.5L5.5 8l4.5 4.5" />
    </Svg>
  ),
}

export const MagIc = () => (
  <Svg s={17} className="kmag">
    <circle cx="7" cy="7" r="4.5" />
    <path d="M10.5 10.5L14 14" />
  </Svg>
)
