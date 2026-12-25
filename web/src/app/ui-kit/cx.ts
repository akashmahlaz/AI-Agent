/** Joins class names, skipping empty ones: cx('btn', on && 'pri'). */
export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

/** True when the person asked the system for less motion. */
export const reducedMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
