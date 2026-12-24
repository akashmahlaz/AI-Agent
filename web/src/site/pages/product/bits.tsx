/** Small pieces shared by the product page's mock-ups. */

export type Role = 'plan' | 'code' | 'test' | 'rev'

export function WhoTag({ k, l }: { k: Role; l: string }) {
  return <span className={`who-tag t-${k}`}>{l}</span>
}

export function Ck() {
  return (
    <svg className="ck" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M3.5 8.5l3 3 6-7" />
    </svg>
  )
}

export function Xx() {
  return (
    <svg className="x" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M4 4l8 8M12 4l-8 8" />
    </svg>
  )
}

export function Lock({ size = 14, width = 1.6 }: { size?: number; width?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={width} aria-hidden="true">
      <rect x="3" y="7" width="10" height="7" rx="1.5" />
      <path d="M5.5 7V5a2.5 2.5 0 015 0v2" />
    </svg>
  )
}

/** "+118 −22" in the page's add and delete colours. */
export function Delta({ add, del }: { add?: number; del?: number }) {
  return (
    <>
      {add !== undefined && <span className="a">+{add}</span>}
      {add !== undefined && del !== undefined && ' '}
      {del !== undefined && <span className="d">−{del}</span>}
    </>
  )
}
