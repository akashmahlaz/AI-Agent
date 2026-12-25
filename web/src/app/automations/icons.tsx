import type { ReactNode } from 'react'
import type { AgentSet, IconId } from './automations.data'

// The source glyphs (GitHub, comment, CI, Slack, Linear, Jira, clock) and
// the agent marks as the Automations design draws them.

const P = { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, 'aria-hidden': true } as const

export const SRC_ICON: Record<IconId, ReactNode> = {
  gh: (
    <svg {...P}>
      <circle cx="4.5" cy="3.5" r="1.6" />
      <circle cx="4.5" cy="12.5" r="1.6" />
      <circle cx="11.5" cy="5.5" r="1.6" />
      <path d="M4.5 5.1v5.8M11.5 7.1c0 2.6-2.4 3-7 3.8" />
    </svg>
  ),
  cm: (
    <svg {...P} strokeLinejoin="round">
      <path d="M2.5 3.5h11v7.5H7l-3 2.5V11H2.5z" />
      <path d="M5.5 7.2h5" />
    </svg>
  ),
  ci: (
    <svg {...P} strokeWidth={1.6}>
      <circle cx="8" cy="8" r="5.8" />
      <path d="M6 6l4 4M10 6l-4 4" />
    </svg>
  ),
  sl: (
    <svg {...P} strokeLinecap="round">
      <path d="M6 2.5l-1.5 11M11.5 2.5L10 13.5M2.8 6h11M2.2 10.2h11" />
    </svg>
  ),
  li: (
    <svg {...P} strokeLinecap="round">
      <path d="M2.5 9.5l4 4M2.3 6.4l7.3 7.3M3.8 3.8l8.4 8.4M6.6 2.4l7 7" />
    </svg>
  ),
  ji: (
    <svg {...P} strokeLinejoin="round">
      <path d="M2.5 4.5h11v2a1.5 1.5 0 000 3v2h-11v-2a1.5 1.5 0 000-3z" />
      <path d="M9.5 4.8v.9M9.5 7.5v1M9.5 10.3v.9" />
    </svg>
  ),
  cl: (
    <svg {...P}>
      <circle cx="8" cy="8" r="5.8" />
      <path d="M8 4.8V8l2.2 1.6" />
    </svg>
  ),
}

const AG: Record<string, [string, string]> = { P: ['Planner', 'p1'], C: ['Coder', 'p2'], T: ['Tester', 'p3'], R: ['Reviewer', 'p4'] }

/** The overlapped agent marks for an agent set; `lit` lights the first n (the dry run). */
export function Ags({ set, lit }: { set: AgentSet; lit?: number }) {
  return (
    <span className="ags">
      {set.split('').map((k, i) => (
        <span key={k} className={'ag ' + AG[k]![1] + (lit != null && i < lit ? ' lit' : '')} title={AG[k]![0]}>
          {k}
        </span>
      ))}
    </span>
  )
}

export const Check = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <path d="M3.5 8.5l3 3 6-7" />
  </svg>
)
