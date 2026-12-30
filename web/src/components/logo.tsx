/** The product mark: the code heart, five rounded lines of code that make a heart. The dark line follows the text colour. */
export function Logo({ size = 22, className = '' }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="16.9 13.75 66.2 66.2" aria-hidden="true" className={className} style={{ flex: 'none' }}>
      <rect x="21.2" y="23.1" width="23.5" height="8.5" rx="4.25" fill="#ff5c8a" />
      <rect x="55.3" y="23.1" width="23.5" height="8.5" rx="4.25" fill="#ff5c8a" />
      <rect x="16.9" y="36.1" width="66.2" height="8.5" rx="4.25" fill="#ff8a5c" />
      <rect x="23.4" y="49.1" width="53.2" height="8.5" rx="4.25" fill="currentColor" />
      <rect x="37.5" y="62.1" width="25" height="8.5" rx="4.25" fill="#ff5c8a" />
    </svg>
  )
}

export function GitHubMark({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      <path
        fill="currentColor"
        d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38v-1.33c-2.23.48-2.7-1.07-2.7-1.07-.36-.92-.89-1.17-.89-1.17-.73-.5.06-.49.06-.49.8.06 1.23.83 1.23.83.72 1.22 1.87.87 2.33.66.07-.52.28-.87.5-1.07-1.78-.2-3.65-.89-3.65-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48v2.2c0 .21.15.46.55.38A8 8 0 0 0 16 8c0-4.42-3.58-8-8-8Z"
      />
    </svg>
  )
}
