/** The agent's face: a drop of royal-blue ink with two eyes. Its moods are
 * plain CSS classes (see `.ink-face` in styles.css), so it costs no JS. */
export function InkFace({ size = 40, className = '' }: { size?: number; className?: string }) {
  return (
    <svg
      className={`ink-face ${className}`}
      width={size}
      height={size}
      viewBox="0 0 40 40"
      aria-hidden="true"
    >
      <path className="ink-face-drop" d="M20 2.5C20 2.5 6.5 16.6 6.5 25.2a13.5 13.5 0 0 0 27 0C33.5 16.6 20 2.5 20 2.5Z" />
      <path className="ink-face-shine" d="M12.6 22.4c.6-3 2.4-5.9 4.4-8.3" />
      <ellipse className="ink-face-eye" cx="15.6" cy="26" rx="2.1" ry="2.7" />
      <ellipse className="ink-face-eye" cx="24.4" cy="26" rx="2.1" ry="2.7" />
      <text className="ink-face-z" x="31" y="10">z</text>
    </svg>
  )
}
