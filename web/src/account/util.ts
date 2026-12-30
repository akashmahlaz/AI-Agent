/** Same rule as the designs: something@domain.tld with at least two letters after the dot. */
export const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)

/** Passwords that are long enough but easy to guess. */
export const easyPassword = (v: string) =>
  /^(.)\1+$/.test(v) ||
  /^(password|qwerty|letmein|welcome|123456|abcdef)/i.test(v) ||
  '1234567890123'.includes(v) ||
  '12345678901234567890'.includes(v)

/** A safe in-app path from ?next=, or undefined. */
export const safeNext = (next?: string) => (next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\') ? next : undefined)

export const reducedMotion = () => typeof window !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
