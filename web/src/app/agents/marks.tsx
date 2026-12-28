/** Text with `code` spans, as the preview shows AGENTS.md. */
export function Inline({ text }: { text: string }) {
  const parts = text.split(/`([^`]+)`/)
  return (
    <>
      {parts.map((p, i) => (i % 2 ? <code key={i}>{p}</code> : p))}
    </>
  )
}
