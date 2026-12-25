import { cx } from '@/app/ui-kit/cx'
import { PROVS, type ProvId } from './providers.data'

/** A provider's square mark: its letter, or a server for the company endpoint. */
export function Glyph({ p, sm, className }: { p: ProvId; sm?: boolean; className?: string }) {
  return (
    <span className={cx('pg', p, sm && 'sm', className)} aria-hidden>
      {p === 'kh' ? (
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7">
          <rect x="2" y="2.5" width="12" height="4.5" rx="1.4" />
          <rect x="2" y="9" width="12" height="4.5" rx="1.4" />
        </svg>
      ) : (
        PROVS[p].g
      )}
    </span>
  )
}

export const CHECK = (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <path d="M3.5 8.5l3 3 6-7" />
  </svg>
)

export const LOCK = (
  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
    <rect x="3" y="7" width="10" height="7" rx="2" />
    <path d="M5.5 7V5a2.5 2.5 0 015 0v2" />
  </svg>
)
