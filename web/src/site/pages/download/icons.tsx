import type { Platform } from './download.data'

export function Check({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="#178a4c" strokeWidth="2" aria-hidden="true">
      <path d="M3.5 8.5l3 3 6-7" />
    </svg>
  )
}

/** The Mac, iPhone and Android outlines used by the waitlist and the requirements. */
export function DeviceIcon({ p, size }: { p: Platform; size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      {p === 'Mac' ? (
        <>
          <rect x="3.5" y="4.5" width="17" height="11" rx="1.5" />
          <path d="M1.5 19h21" />
        </>
      ) : (
        <>
          <rect x="6.5" y="2.5" width="11" height="19" rx="2.5" />
          {p === 'iPhone' ? <path d="M10.5 5h3" /> : <circle cx="12" cy="18.5" r=".8" fill="currentColor" />}
        </>
      )}
    </svg>
  )
}
