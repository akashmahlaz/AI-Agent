/** The small green check used across the home page. */
export function Check({ size }: { size?: number }) {
  return (
    <svg className="ok" width={size} height={size} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8">
      <path d="M2.5 6.2 5 8.5l4.5-5" />
    </svg>
  )
}
