// Icons the compliance page repeats (design: compliance.html).

/** The snowflake of a legal hold. */
export const Snow = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
    <path d="M8 1.5v13M2.4 4.8l11.2 6.4M2.4 11.2l11.2-6.4M6.4 2.6L8 4l1.6-1.4M6.4 13.4L8 12l1.6 1.4" />
  </svg>
)

export const Tick = ({ size = 16, sw = 1.8 }: { size?: number; sw?: number }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={sw} aria-hidden>
    <path d="M3.5 8.5l3 3 6-7" />
  </svg>
)

export const Warn = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
    <path d="M8 2l6.5 11.5h-13z" />
    <path d="M8 6.5v3M8 11.6v.1" />
  </svg>
)
