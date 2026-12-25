import type { ReactNode } from 'react'
import { cx } from '@/app/ui-kit/cx'
import s from './states.module.css'

/** Gives the states the design's colours and type (light and dark). */
export function StatesRoot({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx(s.root, className)}>{children}</div>
}
