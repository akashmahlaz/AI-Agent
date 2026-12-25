import { cx } from './cx'

const TONES = ['', 'g2', 'g3', 'g4', 'g5', 'g6'] as const

/** The design's stable avatar colour for a name (one of six gradients). */
export const avatarTone = (name: string) => TONES[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % TONES.length]!

/** Up to two initials: "Meera Iyer" → "MI", "Akashdeep" → "A". */
export const initials = (name: string) =>
  name
    .split(' ')
    .filter(Boolean)
    .map((w) => w[0])
    .slice(0, 2)
    .join('')

/**
 * A round avatar with the person's initials (`.av`), coloured by name.
 *
 *   <Avatar name="Meera Iyer" />   <Avatar name={m.n} size="sm" />
 */
export function Avatar({ name, size, className, label }: { name: string; size?: 'sm' | 'lg'; className?: string; label?: boolean }) {
  return (
    <span className={cx('av', avatarTone(name), size, className)} aria-hidden={label ? undefined : true} aria-label={label ? name : undefined} title={label ? name : undefined}>
      {initials(name)}
    </span>
  )
}

/**
 * Overlapping avatars (`.stack`); past `max`, the rest show as "+N".
 *
 *   <AvatarStack names={['Meera Iyer', 'Wei Chen', 'Aisha Bello']} size="sm" />
 */
export function AvatarStack({ names, max = names.length, size, className }: { names: string[]; max?: number; size?: 'sm' | 'lg'; className?: string }) {
  const shown = names.slice(0, max)
  const more = names.length - shown.length
  return (
    <span className={cx('stack', className)} aria-label={names.join(', ')} role="img">
      {shown.map((n) => (
        <Avatar key={n} name={n} size={size} />
      ))}
      {more > 0 && (
        <span className={cx('av', size)} style={{ background: 'var(--chip)', color: 'var(--soft)' }} aria-hidden>
          +{more}
        </span>
      )}
    </span>
  )
}
