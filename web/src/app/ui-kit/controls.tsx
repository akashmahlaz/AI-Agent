import type { ChangeEvent, ReactNode } from 'react'
import { cx } from './cx'

/**
 * The segmented control (`.seg`): one pressed button out of a few.
 *
 *   <Seg label="Range" options={[['7d', '7 days'], ['30d', '30 days']]} value={range} onChange={setRange} />
 */
export function Seg<K extends string>({
  options,
  value,
  onChange,
  label,
  className,
}: {
  options: readonly (readonly [K, ReactNode])[]
  value: K
  onChange: (k: K) => void
  label?: string
  className?: string
}) {
  return (
    <div className={cx('seg', className)} role={label ? 'group' : undefined} aria-label={label}>
      {options.map(([k, l]) => (
        <button key={k} type="button" aria-pressed={k === value} onClick={() => onChange(k)}>
          {l}
        </button>
      ))}
    </div>
  )
}

/**
 * The design's switch (`input.sw`), a real checkbox with role="switch".
 *
 *   <Switch checked={on} onChange={setOn} label="Require a human approval" />
 */
export function Switch({
  checked,
  onChange,
  label,
  disabled,
  id,
}: {
  checked: boolean
  onChange: (on: boolean, e: ChangeEvent<HTMLInputElement>) => void
  label: string
  disabled?: boolean
  id?: string
}) {
  return (
    <input
      id={id}
      className="sw"
      type="checkbox"
      role="switch"
      aria-label={label}
      checked={checked}
      disabled={disabled}
      onChange={(e) => onChange(e.target.checked, e)}
    />
  )
}
