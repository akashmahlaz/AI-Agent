import type { ReactNode } from 'react'
import { cx } from './cx'

/**
 * The design's small label (`.tag`), optionally toned and with a dot.
 *
 *   <Tag tone="ok" dot>Active</Tag>   <Tag tone="warn">Expires tomorrow</Tag>   <Tag>Viewer</Tag>
 */
export function Tag({ tone, dot, className, children }: { tone?: 'ok' | 'warn' | 'red' | 'blue'; dot?: boolean; className?: string; children: ReactNode }) {
  return (
    <span className={cx('tag', tone, className)}>
      {dot && <i />}
      {children}
    </span>
  )
}

/**
 * An applied filter with a remove button (`.fchip`), as in the audit log.
 *
 *   <FilterChip label="Person" value="Meera Iyer" onRemove={() => clear('person')} />
 */
export function FilterChip({ label, value, onRemove }: { label: string; value: ReactNode; onRemove: () => void }) {
  return (
    <span className="fchip">
      {label}: <b>{value}</b>
      <button type="button" aria-label={`Remove ${label} filter`} onClick={onRemove}>
        <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <path d="M4 4l8 8M12 4l-8 8" />
        </svg>
      </button>
    </span>
  )
}

/**
 * A sealed secret: never readable again, only its last characters show.
 *
 *   <SealedValue tail="9f2c" />  →  ••••••••9f2c  (read as "Sealed key ending in 9f2c")
 */
export function SealedValue({ tail, what = 'key' }: { tail: string; what?: string }) {
  return (
    <span className="sealed" aria-label={`Sealed ${what} ending in ${tail}`}>
      ••••••••{tail}
    </span>
  )
}
